//! No provider falls back to a different account, endpoint, or model.
use serde_json::{Value, json};
use std::{
    env,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{ChildStdin, ChildStdout, Command, Stdio},
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, String>;
const TIMEOUT: Duration = Duration::from_secs(180);
const MAX_RESPONSE: u64 = 4 * 1024 * 1024;

#[derive(Debug)]
pub struct Reply {
    pub activity: Vec<String>,
    pub text: String,
    pub input: u64,
    pub cached: Option<u64>,
    pub output: u64,
}

fn known_effort(effort: &str) -> bool {
    matches!(
        effort,
        "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
    )
}

#[derive(serde::Serialize)]
struct ModelEfforts {
    options: Vec<String>,
    default: String,
}

fn model_efforts(item: &Value) -> ModelEfforts {
    let mut options = Vec::new();
    if let Some(entries) = item["supportedReasoningEfforts"].as_array() {
        for entry in entries {
            if let Some(level) = entry["reasoningEffort"].as_str()
                && known_effort(level)
                && !options.iter().any(|existing| existing == level)
            {
                options.push(level.to_owned());
            }
        }
    }
    let default = item["defaultReasoningEffort"]
        .as_str()
        .filter(|level| options.iter().any(|existing| existing == *level))
        .unwrap_or_default()
        .to_owned();
    ModelEfforts { options, default }
}

pub fn catalog() -> Vec<Value> {
    let codex = native_cli().is_some();
    let manual = |id: &str, name: &str, detail: &str| {
        json!({
            "id":id,"name":name,"available":true,"manual":true,"model":"manual","cloud":false,"detail":detail
        })
    };
    vec![
        json!({"id":"codex","name":"ChatGPT · Codex","available":codex,"manual":false,"cloud":true,
            "detail":if codex {"Personal subscription only. Sign in through Codex. Quota and model access checked at dispatch."} else {"Requires the native Codex CLI on PATH and ChatGPT sign-in."}}),
        json!({"id":"openrouter","name":"OpenRouter","available":true,"manual":false,"cloud":true,"paid":true,
            "detail":"Paid API credits. Connect a dedicated capped key in Providers. Calls are serialized."}),
        json!({"id":"llamacpp","name":"llama.cpp","available":true,"manual":false,"cloud":false,
            "detail":"Use a trusted local llama-server on port 8080. Enter its model alias."}),
        json!({"id":"ollama","name":"Ollama","available":true,"manual":false,"cloud":false,
            "detail":"Use a local model on port 11434. Start Ollama with OLLAMA_NO_CLOUD=1."}),
        manual(
            "antigravity",
            "Google Antigravity",
            "Manual exchange. Turn off automatic credit use and check /usage before sending.",
        ),
        manual(
            "claude",
            "Claude Code",
            "Manual exchange. Check your subscription and disable extra usage in Claude.",
        ),
        manual(
            "opencode",
            "OpenCode",
            "Manual handoff. Check the connected provider and turn off balance overages for Go.",
        ),
        manual(
            "grok",
            "Grok Build",
            "Manual handoff. Check /usage, model billing and any extra credits in Grok.",
        ),
        manual(
            "musecode",
            "Muse Code",
            "Manual handoff. Check your active plan in Muse. A configured API key can take priority.",
        ),
        manual(
            "devin",
            "Devin",
            "Manual exchange. Check your quota and disable on-demand usage before sending.",
        ),
    ]
}

pub(crate) fn account_role(value: &str) -> Option<(&str, &str)> {
    let (id, model) = value.strip_prefix("acp:")?.split_once(':')?;
    (matches!(id, "antigravity" | "musecode" | "opencode" | "grok")
        && model.len() <= 100
        && model.starts_with(|c: char| c.is_ascii_alphanumeric())
        && !model.contains("..")
        && model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-/".contains(&b)))
    .then_some((id, model))
}

pub fn generate(
    provider: &str,
    model: &str,
    effort: &str,
    prompt: &str,
    cancel: &dyn Fn() -> bool,
) -> Result<Reply> {
    generate_in(provider, model, effort, prompt, cancel, None)
}

// Keep the environment prefix stable within one coding revision. Each call
// still has independent ephemeral history and its own quota check. No files,
// tools or previous assistant messages are shared with the reviewer.
type EmptyWorkspace = std::sync::OnceLock<Result<tempfile::TempDir>>;
#[path = "bridge.rs"]
pub mod bridge;
#[cfg(test)]
#[path = "connection_tests.rs"]
mod connection_tests;
#[path = "inventory.rs"]
pub mod inventory;
#[path = "isolated.rs"]
mod isolated;
fn workspace_dir(slot: &EmptyWorkspace) -> Result<&Path> {
    let dir = slot
        .get_or_init(|| {
            tempfile::tempdir()
                .map_err(|_| "Cannot create a temporary provider workspace.".to_owned())
        })
        .as_ref()
        .map_err(Clone::clone)?;
    let path = dir.path();
    if !std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.is_symlink())
        || !std::fs::read_dir(path).is_ok_and(|mut entries| entries.next().is_none())
    {
        return Err("Provider workspace changed. Restart this run.".into());
    }
    Ok(path)
}
pub fn coding_session() -> impl Fn(&str, &str, &str, &str, &dyn Fn() -> bool) -> Result<Reply> + Sync
{
    let slot = EmptyWorkspace::new();
    move |provider, model, effort, prompt, cancel| {
        generate_in(provider, model, effort, prompt, cancel, Some(&slot))
    }
}
fn generate_in(
    provider: &str,
    model: &str,
    effort: &str,
    prompt: &str,
    cancel: &dyn Fn() -> bool,
    slot: Option<&EmptyWorkspace>,
) -> Result<Reply> {
    if cancel() {
        return Err("Cancelled".into());
    }
    if !known_effort(effort) || (provider != "codex" && matches!(effort, "none" | "minimal")) {
        return Err("Unknown reasoning effort for this provider.".into());
    }
    if model.is_empty()
        || model.len() > 160
        || !model.starts_with(|c: char| c.is_ascii_alphanumeric())
        || !model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.:/".contains(c))
        || model.contains("..")
        || prompt.trim().is_empty()
        || prompt.len() > 512 * 1024
    {
        return Err("Invalid model name or prompt size.".into());
    }
    match provider {
        #[cfg(feature = "desktop")]
        "acp" => {
            let (id, name) = account_role(model).ok_or("Invalid linked CLI model.")?;
            let text = crate::accounts::generate(id, name, prompt, cancel)?;
            Ok(Reply {
                text,
                input: 0,
                cached: None,
                output: 0,
                activity: vec![
                    "Linked CLI · external usage, model effort and cost managed by the provider"
                        .into(),
                ],
            })
        }
        "codex" => codex_turn(model, effort, prompt, cancel, &[], slot),
        "ollama" | "llamacpp" => local(provider, model, effort, prompt, cancel),
        "antigravity" | "claude" | "devin" | "opencode" | "grok" | "musecode" => {
            Err("This provider requires manual exchange.".into())
        }
        _ => Err("Unknown provider.".into()),
    }
}

fn local_json(
    request: std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error>,
) -> Result<Value> {
    let mut response = request.map_err(|_| "Local server unavailable or request rejected. Check its port, model and local-only settings.")?;
    if response.status().as_u16() != 200 {
        return Err("Unexpected local HTTP status.".into());
    }
    response
        .body_mut()
        .with_config()
        .limit(MAX_RESPONSE)
        .read_json()
        .map_err(|_| "Local server response was invalid or too large.".to_owned())
}

fn local(
    provider: &str,
    model: &str,
    effort: &str,
    prompt: &str,
    cancel: &dyn Fn() -> bool,
) -> Result<Reply> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(3)))
        .timeout_global(Some(TIMEOUT))
        .build()
        .into();
    let messages = json!([{"role":"user","content":prompt}]);
    let value = if provider == "ollama" {
        if model.to_ascii_lowercase().contains("cloud") {
            return Err("Cloud model aliases are blocked.".into());
        }
        let status = local_json(agent.get("http://127.0.0.1:11434/api/status").call())?;
        if status["cloud"]["disabled"] != true {
            return Err(
                "Ollama must report cloud disabled. Start it with OLLAMA_NO_CLOUD=1.".into(),
            );
        }
        let info = local_json(
            agent
                .post("http://127.0.0.1:11434/api/show")
                .send_json(json!({"model":model})),
        )?;
        let body = ollama_body(&info, model, messages, effort)?;
        if cancel() {
            return Err("Cancelled".into());
        }
        local_json(
            agent
                .post("http://127.0.0.1:11434/api/chat")
                .send_json(body),
        )?
    } else {
        local_json(
            agent
                .post("http://127.0.0.1:8080/v1/chat/completions?autoload=false")
                .send_json(
                    json!({"model":model,"messages":messages,"stream":false,"max_tokens":8192}),
                ),
        )?
    };
    if cancel() {
        return Err("Cancelled".into());
    }
    local_reply(provider, &value)
}

fn ollama_body(info: &Value, model: &str, messages: Value, effort: &str) -> Result<Value> {
    if !info["remote_model"].is_null()
        || !info["remote_host"].is_null()
        || !info["model_info"].is_object()
    {
        return Err("Cannot verify the selected Ollama model is local.".into());
    }
    let mut body =
        json!({"model":model,"messages":messages,"stream":false,"options":{"num_predict":8192}});
    if info["thinking"]["values"]
        .as_array()
        .is_some_and(|values| values.iter().any(|v| v == effort))
    {
        body["think"] = json!(effort);
    }
    Ok(body)
}

fn local_reply(provider: &str, value: &Value) -> Result<Reply> {
    let (text, input, output) =
        if provider == "ollama" && value["done"] == true && value["done_reason"] != "length" {
            (
                &value["message"]["content"],
                &value["prompt_eval_count"],
                &value["eval_count"],
            )
        } else if provider == "llamacpp" && value["choices"][0]["finish_reason"] == "stop" {
            (
                &value["choices"][0]["message"]["content"],
                &value["usage"]["prompt_tokens"],
                &value["usage"]["completion_tokens"],
            )
        } else {
            return Err("Local generation failed or was truncated.".into());
        };
    reply(text, input, output)
}

fn reply(text: &Value, input: &Value, output: &Value) -> Result<Reply> {
    let content = text
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or("Missing model reply.")?;
    let count = |v: &Value| {
        v.as_u64()
            .filter(|n| *n < 100_000_000)
            .ok_or("Missing or invalid usage counters.")
    };
    Ok(Reply {
        activity: vec![],
        text: content.to_string(),
        input: count(input)?,
        cached: None,
        output: count(output)?,
    })
}

// Do not launch shell shims or search the project directory for an executable.
pub(crate) fn native_cli() -> Option<PathBuf> {
    #[cfg(windows)]
    if let Some(path) = packaged_cli() {
        return Some(path);
    }
    env::split_paths(&env::var_os("PATH")?)
        .filter(|p| p.is_absolute())
        .map(|p| p.join(if cfg!(windows) { "codex.exe" } else { "codex" }))
        .find(|p| p.is_file())
}

#[cfg(windows)]
pub(crate) fn packaged_cli() -> Option<PathBuf> {
    use windows_sys::Win32::Storage::Packaging::Appx::{
        GetPackagePathByFullName, GetPackagesByPackageFamily,
    };
    let family = windows_sys::core::w!("OpenAI.Codex_2p2nqsd0c76g0");
    let mut names = [std::ptr::null_mut(); 16];
    let mut buffer = [0u16; 4096];
    let mut count = names.len() as u32;
    let mut capacity = buffer.len() as u32;
    // The package API writes pointers into buffer. Read them only on success
    // and before the backing storage goes out of scope.
    unsafe {
        if GetPackagesByPackageFamily(
            family,
            &mut count,
            names.as_mut_ptr(),
            &mut capacity,
            buffer.as_mut_ptr(),
        ) != 0
        {
            return None;
        }
        for &name in names.iter().take(count as usize) {
            let mut path = [0u16; 4096];
            let mut len = path.len() as u32;
            if !name.is_null()
                && GetPackagePathByFullName(name, &mut len, path.as_mut_ptr()) == 0
                && len > 1
            {
                let exe = PathBuf::from(String::from_utf16(&path[..len as usize - 1]).ok()?)
                    .join(r"app\resources\codex.exe");
                if exe.is_file() {
                    return Some(exe);
                }
            }
        }
    }
    None
}

/// Read plan metadata without starting a turn or exposing the account identity.
pub fn plan_usage() -> Result<Value> {
    let exe = native_cli().ok_or("Native Codex CLI unavailable.")?;
    let dir = tempfile::tempdir().map_err(|_| "Cannot create a temporary provider workspace.")?;
    metadata(&exe, dir.path(), None, &|| false)
}

fn metadata(
    exe: &Path,
    dir: &Path,
    target: Option<(String, String)>,
    cancel: &dyn Fn() -> bool,
) -> Result<Value> {
    let mut server = command(exe, dir);
    server.arg("app-server");
    // Enforcing login can sign out a mismatched account. A passive usage read
    // must only inspect the current login and refuse non-ChatGPT accounts.
    if target.is_some() {
        server.args(["--forced-login-method", "chatgpt"]);
    }
    server.args(["-c", "model_provider=\"openai\""]);
    run(
        server,
        cancel,
        Duration::from_secs(30),
        move |mut tx, rx| {
            let mut lines = BufReader::new(rx.take(MAX_RESPONSE)).lines();
            read_metadata(&mut tx, &mut lines, target.as_ref())
        },
    )
}

pub fn screen_turn(prompt: &str, png: &[u8], cancel: &dyn Fn() -> bool) -> Result<Reply> {
    codex_turn("gpt-6.3-astra", "medium", prompt, cancel, &[png], None)
}
pub fn connected_turn(
    model: &str,
    effort: &str,
    prompt: &str,
    photos: &[Vec<u8>],
    cancel: &dyn Fn() -> bool,
) -> Result<Reply> {
    if cancel() || prompt.trim().is_empty() || prompt.len() > 512 * 1024 || !known_effort(effort) {
        return Err("Invalid or cancelled Codex turn.".into());
    }
    let exe = native_cli().ok_or("Native Codex CLI unavailable.")?;
    let dir = tempfile::tempdir().map_err(|_| "Cannot create a temporary Codex workspace.")?;
    let mut inputs = vec![json!({"type":"text","text":prompt})];
    for (i, photo) in photos.iter().enumerate() {
        let path = dir.path().join(format!("attachment-{i}.png"));
        std::fs::write(&path, photo).map_err(|_| "Cannot prepare the image.")?;
        inputs.push(json!({"type":"localImage","path":path}));
    }
    let mut server = command(&exe, dir.path());
    server.args([
        "app-server",
        "-c",
        r#"model_provider="openai""#,
        "-c",
        "features.hooks=false",
        "-c",
        "features.shell_tool=false",
        "-c",
        "features.multi_agent_v2=false",
    ]);
    #[cfg(test)]
    connection_tests::attach_fixture(&mut server);
    let target = (model.to_owned(), effort.to_owned());
    run(server, cancel, TIMEOUT, move |mut tx, rx| {
        let mut lines = BufReader::new(rx.take(32 * 1024 * 1024)).lines();
        read_metadata(&mut tx, &mut lines, Some(&target))?;
        isolated::dispatch(&mut tx, &mut lines, &target.0, &target.1, &inputs, true)
    })
}
pub fn photo_turn(model: &str, effort: &str, prompt: &str, photos: &[Vec<u8>]) -> Result<Reply> {
    if photos.is_empty() {
        return generate("codex", model, effort, prompt, &|| false);
    }
    if !known_effort(effort) {
        return Err("Unknown reasoning effort.".into());
    }
    let frames: Vec<_> = photos.iter().map(Vec::as_slice).collect();
    codex_turn(model, effort, prompt, &|| false, &frames, None)
}
fn codex_turn(
    model: &str,
    effort: &str,
    prompt: &str,
    cancel: &dyn Fn() -> bool,
    images: &[&[u8]],
    slot: Option<&EmptyWorkspace>,
) -> Result<Reply> {
    let exe = native_cli().ok_or("Native Codex CLI unavailable.")?;
    let private = EmptyWorkspace::new();
    let dir = workspace_dir(if images.is_empty() {
        slot.unwrap_or(&private)
    } else {
        &private
    })?;
    if slot.is_some() && images.is_empty() {
        return isolated::coding_turn(&exe, dir, model, effort, prompt, cancel);
    }
    metadata(&exe, dir, Some((model.into(), effort.into())), cancel)?;

    // Use exec here because it supports ignoring user configuration for the turn.
    let mut exec = command(&exe, dir);
    exec.args([
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--no-read-memories",
        "--no-subagents",
        "--web-search",
        "disabled",
        "--model",
        model,
        "--effort",
        effort,
        "--json",
        "-c",
        "forced_login_method=\"chatgpt\"",
        "-c",
        "model_provider=\"openai\"",
        "-c",
        "features.shell_tool=false",
        "-c",
        "features.hooks=false",
        "-c",
        "features.apps=false",
        "-c",
        "features.plugins=false",
        "-c",
        "features.multi_agent_v2=false",
    ]);
    for (i, png) in images.iter().enumerate() {
        let path = dir.join(format!("photo-{i}.png"));
        std::fs::write(&path, png).map_err(|_| "Cannot prepare the image.")?;
        exec.arg("--image").arg(path);
    }
    exec.arg("-");
    let input = prompt.to_owned();
    run(exec, cancel, TIMEOUT, move |mut tx, rx| {
        tx.write_all(input.as_bytes())
            .map_err(|_| "Codex did not accept the prompt.")?;
        drop(tx);
        parse_exec(BufReader::new(rx.take(MAX_RESPONSE)).lines())
    })
}

fn command(exe: &Path, dir: &Path) -> Command {
    let mut cmd = Command::new(exe);
    cmd.current_dir(dir).env_clear();
    #[cfg(test)]
    connection_tests::test_home(&mut cmd);
    for name in [
        "PATH",
        "HOME",
        "SYSTEMROOT",
        "WINDIR",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "TMP",
        "TEMP",
        "HOMEDRIVE",
        "HOMEPATH",
        "PROGRAMDATA",
        "PROGRAMFILES",
        "COMSPEC",
    ] {
        if let Some(value) = env::var_os(name) {
            cmd.env(name, value);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000 | 0x00004000); // CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS
    }
    cmd
}

// Keep both directions off the controlling thread so even a stalled pipe can time out.
fn run<T: Send + 'static>(
    mut cmd: Command,
    cancel: &dyn Fn() -> bool,
    limit: Duration,
    operation: impl FnOnce(ChildStdin, ChildStdout) -> Result<T> + Send + 'static,
) -> Result<T> {
    if cancel() {
        return Err("Cancelled".into());
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Cannot start the native Codex CLI.")?;
    let stdin = child.stdin.take().expect("piped input");
    let stdout = child.stdout.take().expect("piped output");
    let (tx, rx) = mpsc::sync_channel(1);
    let start = Instant::now();
    let worker = thread::Builder::new().spawn(move || {
        let _ = tx.send(operation(stdin, stdout));
    });
    let result = loop {
        if cancel() {
            break Err("Cancelled".into());
        }
        if start.elapsed() > limit {
            break Err("Codex timed out.".into());
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(value) => break value,
            Err(RecvTimeoutError::Disconnected) => break Err("Codex reader stopped.".into()),
            Err(RecvTimeoutError::Timeout) => continue,
        }
    };
    let _ = child.kill();
    let _ = child.wait();
    if let Ok(handle) = worker
        && handle.is_finished()
    {
        let _ = handle.join();
    }
    result
}

type Lines<R> = std::io::Lines<BufReader<std::io::Take<R>>>;

fn send(out: &mut impl Write, value: Value) -> Result<()> {
    writeln!(out, "{value}")
        .and_then(|_| out.flush())
        .map_err(|_| "Codex control channel closed.".to_string())
}

fn request<R: Read>(
    out: &mut impl Write,
    lines: &mut Lines<R>,
    id: u64,
    method: &str,
    params: Value,
) -> Result<Value> {
    let mut message = json!({"method":method,"id":id});
    if !params.is_null() {
        message["params"] = params;
    }
    send(out, message)?;
    for line in lines {
        let value = event(line)?;
        if value["id"] == id && value["result"].is_object() {
            return Ok(value["result"].clone());
        }
        if value.get("id").is_some() {
            break;
        }
    }
    Err(format!(
        "Codex {method} failed. Check sign-in and native CLI version."
    ))
}

fn initialize<R: Read>(out: &mut impl Write, lines: &mut Lines<R>) -> Result<()> {
    request(
        out,
        lines,
        1,
        "initialize",
        json!({"clientInfo":{"name":"stratacode","version":env!("CARGO_PKG_VERSION")},
            "capabilities":{"experimentalApi":true}}),
    )?;
    send(out, json!({"method":"initialized","params":{}}))
}

pub(crate) fn unlisted_model(model: &str, effort: &str) -> String {
    format!("Codex did not list {model} with {effort} effort for this account.")
}

fn read_metadata<R: Read>(
    out: &mut impl Write,
    lines: &mut Lines<R>,
    target: Option<&(String, String)>,
) -> Result<Value> {
    initialize(out, lines)?;
    let auth = request(out, lines, 2, "account/read", json!({"refreshToken":false}))?;
    let account = &auth["account"];
    if account["type"] != "chatgpt"
        || !matches!(
            account["planType"].as_str(),
            Some("plus" | "pro" | "prolite" | "promax" | "go")
        )
    {
        return Err("Sign in through Codex with a personal ChatGPT subscription. API keys and metered workspaces are blocked.".into());
    }
    let quotas = request(out, lines, 3, "account/rateLimits/read", Value::Null)?;
    let plan = &account["planType"];
    let eligibility = check_quota(&quotas, plan);
    if target.is_some() {
        eligibility.clone()?;
    }
    let mut efforts = std::collections::BTreeMap::new();
    let mut cursor = Value::Null;
    for page in 0..8 {
        let models = request(
            out,
            lines,
            4 + page,
            "model/list",
            json!({"modelProvider":"openai","limit":100,"cursor":cursor}),
        );
        let models = match models {
            Ok(value) => value,
            Err(_) if target.is_none() => break,
            Err(error) => return Err(error),
        };
        let Some(items) = models["data"].as_array() else {
            break;
        };
        for item in items.iter().filter(|m| m["hidden"] != true) {
            let Some(id) = item["model"].as_str() else {
                continue;
            };
            if !id.starts_with(|c: char| c.is_ascii_alphanumeric())
                || id.len() > 128
                || id.contains("..")
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            {
                continue;
            }
            // Use the first visible entry for a slug in both the picker and dispatch.
            if let Some((model, effort)) = target {
                if id != model.as_str() {
                    continue;
                }
                if model_efforts(item).options.contains(effort) {
                    return Ok(Value::Null);
                }
                return Err(unlisted_model(model, effort));
            }
            efforts
                .entry(id.to_owned())
                .or_insert_with(|| model_efforts(item));
        }
        cursor = models["nextCursor"].clone();
        if !cursor.is_string() {
            break;
        }
    }
    if let Some((model, effort)) = target {
        return Err(unlisted_model(model, effort));
    }
    let ids: Vec<_> = efforts.keys().collect();
    let limits = &quotas["rateLimits"];
    let mut windows = Vec::new();
    if limits["limitId"] == "codex" && &limits["planType"] == plan {
        for window in [&limits["primary"], &limits["secondary"]] {
            if let Some(used) = window["usedPercent"].as_u64() {
                let minutes = window["windowDurationMins"].as_u64().unwrap_or_default();
                let reset = window["resetsAt"].as_u64();
                windows.push(json!({"minutes":minutes,"used":used,"reset":reset}));
            }
        }
    }
    Ok(json!({
        "plan":plan,
        "eligible":eligibility.is_ok(),
        "reason":eligibility.err().unwrap_or_default(),
        "windows":windows,
        "models":ids,
        "efforts":efforts
    }))
}

fn check_quota(quotas: &Value, plan: &Value) -> Result<()> {
    let q = &quotas["rateLimits"];
    let credits = &q["credits"];
    let known_zero = credits["balance"].is_null()
        || credits["balance"].as_str().is_some_and(|s| {
            !s.is_empty()
                && s.split('.').count() <= 2
                && s.contains('0')
                && s.bytes().all(|b| b == b'0' || b == b'.')
        });
    if q["limitId"] != "codex" || &q["planType"] != plan {
        return Err("Codex quota could not be matched to the signed-in plan.".into());
    }
    if quotas["ordinaryUsageAllowed"] != true {
        return Err(
            "Codex has not confirmed permission to use included subscription quota.".into(),
        );
    }
    if credits["hasCredits"] != false
        || credits["unlimited"] != false
        || !known_zero
        || !q["individualLimit"].is_null()
    {
        return Err(
            "Codex could not confirm a personal plan with no paid credits or metered limits."
                .into(),
        );
    }
    if !q["rateLimitReachedType"].is_null()
        || q["spendControlReached"] == true
        || q["primary"]["usedPercent"].as_u64().is_none_or(|n| n >= 95)
        || (!q["secondary"].is_null()
            && q["secondary"]["usedPercent"]
                .as_u64()
                .is_none_or(|n| n >= 95))
    {
        return Err(
            "Codex stopped. Require valid usage below 95% in each window and no active limits."
                .into(),
        );
    }
    Ok(())
}

fn event(line: std::io::Result<String>) -> Result<Value> {
    let line = line.map_err(|_| "Provider stream closed.")?;
    serde_json::from_str(&line).map_err(|_| "Invalid provider event.".into())
}

fn parse_exec(lines: impl Iterator<Item = std::io::Result<String>>) -> Result<Reply> {
    let mut text = Value::Null;
    for line in lines {
        let data = event(line)?;
        #[cfg(test)]
        compare::observe(&data);
        match data["type"].as_str() {
            Some("item.completed") if data["item"]["type"] == "agent_message" => {
                text = data["item"]["text"].clone()
            }
            Some("turn.completed") => {
                let mut result = reply(
                    &text,
                    &data["usage"]["input_tokens"],
                    &data["usage"]["output_tokens"],
                )?;
                result.cached = data["usage"]["cached_input_tokens"]
                    .as_u64()
                    .filter(|&v| v <= result.input);
                return Ok(result);
            }
            Some("turn.failed" | "error") => break,
            Some("item.started" | "item.completed")
                if !matches!(
                    data["item"]["type"].as_str(),
                    Some("reasoning" | "agent_message" | "todo_list")
                ) =>
            {
                return Err("Codex attempted a tool action. Stopped.".into());
            }
            _ => {}
        }
    }
    Err("Codex failed to complete a text turn. Check subscription quota, model access and native CLI version.".into())
}

#[cfg(test)]
#[path = "compare.rs"]
pub(crate) mod compare;
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coding_workspace_is_stable_empty_and_scoped() {
        let slot = EmptyWorkspace::new();
        let other = EmptyWorkspace::new();
        let path = workspace_dir(&slot).unwrap().to_owned();
        thread::scope(|s| {
            for _ in 0..12 {
                s.spawn(|| assert_eq!(workspace_dir(&slot).unwrap(), path));
            }
        });
        assert_ne!(workspace_dir(&other).unwrap(), path);
        std::fs::write(path.join("unexpected"), "test").unwrap();
        assert!(workspace_dir(&slot).is_err());
        drop(slot);
        assert!(!path.exists());
    }

    fn quota() -> Value {
        json!({"ordinaryUsageAllowed":true,"rateLimits":{
            "limitId":"codex","planType":"plus","primary":{"usedPercent":50},"secondary":{"usedPercent":94},
            "credits":{"hasCredits":false,"unlimited":false}
        }})
    }

    #[test]
    fn quota_fails_closed() {
        let plan = json!("plus");
        assert!(check_quota(&quota(), &plan).is_ok());
        let mut balance = quota();
        balance["rateLimits"]["credits"]["balance"] = json!("0.00");
        assert!(check_quota(&balance, &plan).is_ok());
        balance["rateLimits"]["credits"]["balance"] = json!("0.01");
        assert!(check_quota(&balance, &plan).is_err());
        for (field, value) in [
            ("/ordinaryUsageAllowed", Value::Null),
            ("/ordinaryUsageAllowed", json!(false)),
            ("/rateLimits/limitId", json!("other")),
            ("/rateLimits/planType", json!("business")),
            ("/rateLimits/primary/usedPercent", json!(95)),
            ("/rateLimits/secondary/usedPercent", json!(100)),
            ("/rateLimits/credits", Value::Null),
            ("/rateLimits/credits/hasCredits", json!(true)),
            ("/rateLimits/credits/unlimited", json!(true)),
            ("/rateLimits/primary", Value::Null),
        ] {
            let mut invalid = quota();
            *invalid.pointer_mut(field).unwrap() = value;
            assert!(check_quota(&invalid, &plan).is_err(), "{field}");
        }
    }

    #[test]
    fn metadata_handshake_checks_identity_and_paginates_models_without_prompt() {
        let transcript = |account: Value| {
            [
            json!({"id":1,"result":{}}), json!({"method":"account/updated"}),
            json!({"id":2,"result":{"account":account}}), json!({"id":3,"result":quota()}),
            json!({"id":4,"result":{"data":[],"nextCursor":"p2"}}),
            json!({"id":5,"result":{"data":[{"model":"sol","supportedReasoningEfforts":[{"reasoningEffort":"high"}]}]}}),
        ].map(|v|v.to_string()).join("\n")
        };
        let simulate = |account: Value, effort: &str| {
            let mut requests = Vec::new();
            let responses = transcript(account);
            let mut lines = BufReader::new(responses.as_bytes().take(MAX_RESPONSE)).lines();
            let target = ("sol".into(), effort.into());
            let result = read_metadata(&mut requests, &mut lines, Some(&target));
            (result, String::from_utf8(requests).unwrap())
        };
        let account = json!({"type":"chatgpt","planType":"plus"});
        let (result, requests) = simulate(account.clone(), "high");
        result.unwrap();
        assert!(requests.contains("\"cursor\":\"p2\""));
        assert!(!requests.contains("turn/start"));
        assert!(simulate(account, "low").0.is_err());
        for a in [
            json!({"type":"apiKey"}),
            json!({"type":"chatgpt","planType":"business"}),
            Value::Null,
        ] {
            let (result, requests) = simulate(a, "high");
            assert!(result.is_err());
            assert!(!requests.contains("rateLimits"));
        }
    }

    #[test]
    fn plan_usage_displays_quota_without_identity_or_turns() {
        let mut limits = quota();
        limits["rateLimits"]["primary"]["resetsAt"] = json!(1_900_000_000);
        limits["rateLimits"]["primary"]["windowDurationMins"] = json!(300);
        limits["accountId"] = json!("private");
        let read = |limits: &Value| {
            let responses = [
                json!({"id":1,"result":{}}),
                json!({"id":2,"result":{"account":{"type":"chatgpt","planType":"plus","email":"private","workspaceName":"private"}}}),
                json!({"id":3,"result":limits}),
                json!({"id":4,"result":{"data":[{"model":"sol","supportedReasoningEfforts":[{"reasoningEffort":"low"},{"reasoningEffort":"medium"}],"defaultReasoningEffort":"medium"},{"model":"secret","hidden":true}],"nextCursor":"page2"}}),
                json!({"id":5,"result":{"data":[{"model":"astra","supportedReasoningEfforts":[{"reasoningEffort":"high"}],"defaultReasoningEffort":"high"},{"model":"sol"},{"model":"invalid id"}]}}),
            ].map(|v|v.to_string()).join("\n");
            let mut requests = Vec::new();
            let mut lines = BufReader::new(responses.as_bytes().take(MAX_RESPONSE)).lines();
            let snapshot = read_metadata(&mut requests, &mut lines, None).unwrap();
            let messages = String::from_utf8(requests).unwrap();
            let methods = messages
                .lines()
                .map(|s| serde_json::from_str::<Value>(s).unwrap()["method"].clone())
                .collect::<Vec<_>>();
            assert_eq!(
                methods,
                [
                    "initialize",
                    "initialized",
                    "account/read",
                    "account/rateLimits/read",
                    "model/list",
                    "model/list"
                ]
            );
            assert!(!snapshot.to_string().contains("private"));
            snapshot
        };
        assert_eq!(
            read(&limits),
            json!({
                "plan":"plus","eligible":true,"reason":"","models":["astra","sol"],
                "efforts":{"astra":{"options":["high"],"default":"high"},"sol":{"options":["low","medium"],"default":"medium"}},
                "windows":[{"used":50,"minutes":300,"reset":1_900_000_000},{"used":94,"minutes":0,"reset":null}]
            })
        );
        limits["ordinaryUsageAllowed"] = Value::Null;
        let blocked = read(&limits);
        assert_eq!(blocked["eligible"], false);
        assert_eq!(blocked["windows"][0]["used"], 50);
        assert!(blocked["reason"].as_str().unwrap().contains("included"));
        limits["rateLimits"]["planType"] = json!("pro");
        assert_eq!(read(&limits)["windows"], json!([]));
    }

    #[test]
    fn picker_and_preflight_agree_on_model_specific_efforts() {
        let responses = [
            json!({"id":1,"result":{}}),
            json!({"id":2,"result":{"account":{"type":"chatgpt","planType":"plus"}}}),
            json!({"id":3,"result":quota()}),
            json!({"id":4,"result":{"data":[
                {"model":"one","defaultReasoningEffort":"medium","supportedReasoningEfforts":[
                    {"reasoningEffort":"high"},{"reasoningEffort":"high"},{"reasoningEffort":"max"},
                    {"reasoningEffort":"unexpected"},{"reasoningEffort":11}]},
                {"model":"two","defaultReasoningEffort":"medium","supportedReasoningEfforts":[{"reasoningEffort":"medium"}]},
                {"model":"one","supportedReasoningEfforts":[{"reasoningEffort":"medium"}]},
                {"model":"no-options","defaultReasoningEffort":"low"},
                {"model":"hidden","hidden":true,"supportedReasoningEfforts":[{"reasoningEffort":"high"}]}
            ]}}),
        ].map(|v|v.to_string()).join("\n");
        let simulate = |target: Option<(String, String)>| {
            let mut lines = BufReader::new(responses.as_bytes().take(MAX_RESPONSE)).lines();
            read_metadata(&mut Vec::new(), &mut lines, target.as_ref())
        };
        let available = simulate(None).unwrap();
        assert_eq!(
            available["efforts"],
            json!({
                "one":{"options":["high","max"],"default":""},
                "two":{"options":["medium"],"default":"medium"},
                "no-options":{"options":[],"default":""}
            })
        );
        for model in ["one", "two", "no-options", "hidden", "absent"] {
            for level in ["low", "medium", "high", "max", "unexpected"] {
                let offered = available["efforts"][model]["options"]
                    .as_array()
                    .is_some_and(|options| options.iter().any(|value| value == level));
                assert_eq!(
                    simulate(Some((model.to_owned(), level.to_owned()))).is_ok(),
                    offered
                );
            }
        }
        assert!(!known_effort("unexpected"));
    }

    #[test]
    fn accepts_completed_text_only_and_redacts_control_errors() {
        let lines = [
            json!({"type":"thread.started"}),
            json!({"type":"item.completed","item":{"type":"agent_message","text":"answer"}}),
            json!({"type":"turn.completed","usage":{"input_tokens":12,"output_tokens":8}}),
        ];
        let response = parse_exec(lines.iter().map(|v| Ok(v.to_string()))).unwrap();
        assert_eq!(response.cached, None);
        for (cached, want) in [(0, Some(0)), (8, Some(8)), (12, Some(12)), (13, None)] {
            let mut updated = lines.clone();
            updated[2]["usage"]["cached_input_tokens"] = json!(cached);
            assert_eq!(
                parse_exec(updated.iter().map(|v| Ok(v.to_string())))
                    .unwrap()
                    .cached,
                want
            );
        }
        assert_eq!(
            (response.text.as_str(), response.input, response.output),
            ("answer", 12, 8)
        );
        for bad in [
            json!({"type":"item.started","item":{"type":"command_execution"}}),
            json!({"type":"error","message":"private"}),
            json!({"type":"turn.failed"}),
        ] {
            let result = parse_exec(
                std::iter::once(&bad)
                    .chain(lines.iter())
                    .map(|v| Ok(v.to_string())),
            );
            assert!(!result.unwrap_err().contains("private"));
        }
        assert!(parse_exec(lines[..2].iter().map(|v| Ok(v.to_string()))).is_err());
    }

    #[test]
    fn blocks_manual_remote_aliases_cancelled_and_invalid_input_before_dispatch() {
        for provider in ["claude", "devin", "antigravity", "unknown"] {
            assert!(generate(provider, "manual", "low", "query", &|| false).is_err());
        }
        for model in ["--flag", "x:cloud", "name-CLOUD", "../path"] {
            assert!(generate("ollama", model, "low", "query", &|| false).is_err());
        }
        assert_eq!(
            generate("codex", "test", "high", "query", &|| true).unwrap_err(),
            "Cancelled"
        );
        let info = json!({"model_info":{},"remote_host":"blocked"});
        assert!(ollama_body(&info, "model", json!([]), "high").is_err());
        let local = json!({"model_info":{},"thinking":{"values":["high"]}});
        assert_eq!(
            ollama_body(&local, "model", json!([]), "high").unwrap()["think"],
            "high"
        );
        assert!(
            ollama_body(&local, "model", json!([]), "medium")
                .unwrap()
                .get("think")
                .is_none()
        );
    }

    #[test]
    fn rejects_redirects_and_invalid_local_responses_without_leaking_bodies() {
        let response = |status: u16, body: &str| {
            Ok(ureq::http::Response::builder()
                .status(status)
                .body(ureq::Body::builder().data(body.to_owned()))
                .unwrap())
        };
        assert_eq!(
            local_json(response(200, r#"{"ok":true}"#)).unwrap()["ok"],
            true
        );
        assert!(local_json(response(307, "{}")).is_err());
        assert!(
            !local_json(response(200, "sensitive"))
                .unwrap_err()
                .contains("sensitive")
        );
    }

    #[test]
    fn local_parsers_require_complete_results_and_usage() {
        let mut ollama =
            json!({"done":true,"message":{"content":"OK"},"prompt_eval_count":2,"eval_count":1});
        assert_eq!(local_reply("ollama", &ollama).unwrap().input, 2);
        ollama["done_reason"] = json!("length");
        assert!(local_reply("ollama", &ollama).is_err());
        let mut llama = json!({"choices":[{"finish_reason":"stop","message":{"content":"OK"}}],
            "usage":{"prompt_tokens":6,"completion_tokens":3}});
        assert_eq!(local_reply("llamacpp", &llama).unwrap().output, 3);
        llama["usage"] = Value::Null;
        assert!(local_reply("llamacpp", &llama).is_err());
    }
}
