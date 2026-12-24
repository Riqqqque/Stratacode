//! One ACP v1 turn per process. Only text crosses the client boundary. The
//! provider still runs its own native code under the signed-in Windows user.
use anyhow::{Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    io::{BufRead, Read, Write},
    path::Path,
};

pub(crate) fn args(id: &str) -> Option<&'static [&'static str]> {
    match id {
        "antigravity" => Some(&[
            "acp",
            "--sandbox",
            "--disable-telemetry",
            "--include-default-customizations=false",
        ]),
        "musecode" => Some(&[
            "acp",
            "--provider",
            "meta",
            "--contributor-mode",
            "off",
            "--no-session-log",
            "--disable-write",
            "--disable-shell",
            "--disable-request-user-input",
        ]),
        "opencode" => Some(&["acp"]),
        "grok" => Some(&["agent", "stdio"]),
        _ => None,
    }
}

const MAX_REPLY: usize = 512 * 1024;
const MAX_STREAM: u64 = 8 * 1024 * 1024;

struct Client<R, W> {
    reader: R,
    writer: W,
    reply: String,
}

impl<R: BufRead, W: Write> Client<R, W> {
    fn send(&mut self, value: Value) -> Result<()> {
        writeln!(self.writer, "{value}")?;
        self.writer.flush()?;
        Ok(())
    }
    fn rpc(&mut self, id: u8, method: &str, params: Value) -> Result<Value> {
        self.send(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))?;
        let mut buf = Vec::new();
        loop {
            buf.clear();
            let n = self
                .reader
                .by_ref()
                .take(2 * 1024 * 1024)
                .read_until(b'\n', &mut buf)?;
            ensure!(
                n > 0 && buf.last() == Some(&b'\n'),
                "The CLI did not complete an ACP reply. Check sign-in and CLI support."
            );
            let frame: Value = serde_json::from_slice(&buf).map_err(|_| {
                anyhow::anyhow!("Unexpected CLI output. Check sign-in and ACP support.")
            })?;
            ensure!(frame["jsonrpc"] == "2.0", "Invalid ACP version.");
            if let Some(event) = frame["method"].as_str() {
                if let Some(req) = frame.get("id") {
                    if event == "session/request_permission" {
                        self.send(json!({"jsonrpc":"2.0","id":req,"result":{"outcome":{"outcome":"cancelled"}}}))?;
                    } else {
                        self.send(json!({"jsonrpc":"2.0","id":req,"error":{"code":-32601,"message":"Unsupported client request"}}))?;
                    }
                    bail!("Stopped a CLI request for access. This route accepts text only.");
                }
                if event == "session/update" && frame["params"]["sessionId"] == params["sessionId"]
                {
                    let update = &frame["params"]["update"];
                    match update["sessionUpdate"].as_str() {
                        Some("tool_call" | "tool_call_update") => {
                            bail!("A CLI attempted a tool call on a text-only turn.")
                        }
                        Some("agent_message_chunk") if method == "session/prompt" => {
                            let content = &update["content"];
                            ensure!(
                                content["type"] == "text",
                                "Unsupported ACP response content."
                            );
                            let chunk = content["text"]
                                .as_str()
                                .ok_or_else(|| anyhow::anyhow!("Invalid ACP text."))?;
                            ensure!(
                                self.reply.len() + chunk.len() <= MAX_REPLY,
                                "CLI reply too large."
                            );
                            self.reply.push_str(chunk);
                        }
                        _ => {}
                    }
                }
                continue;
            }
            ensure!(frame["id"] == id, "Unexpected ACP response ID.");
            // Never include vendor error text, auth URLs or source excerpts.
            ensure!(
                frame.get("error").is_none() && frame["result"].is_object(),
                "CLI rejected {method}. Check sign-in, model and account access in Providers."
            );
            return Ok(frame["result"].clone());
        }
    }
    fn turn(mut self, dir: &Path, provider: &str, prompt: &str, model: &str) -> Result<String> {
        let init = self.rpc(
            1,
            "initialize",
            json!({"protocolVersion":1,"clientCapabilities":{},
          "clientInfo":{"name":"stratacode","version":env!("CARGO_PKG_VERSION")}}),
        )?;
        ensure!(
            init["protocolVersion"] == 1,
            "Unsupported ACP protocol version."
        );
        if provider == "antigravity" {
            self.rpc(2, "authenticate", json!({"methodId":"oauth-personal"}))?;
        }
        let session = self.rpc(3, "session/new", json!({"cwd":dir,"mcpServers":[]}))?;
        let sid = session["sessionId"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 1024)
            .ok_or_else(|| anyhow::anyhow!("Missing ACP session ID."))?;
        if provider == "musecode" {
            self.set(sid, "mode", "denyUnmatched")?;
        }
        if !model.is_empty() {
            let option = session["configOptions"].as_array().and_then(|v| {
                v.iter()
                    .find(|o| o["category"] == "model" || o["id"] == "model")
            });
            if let Some(option) = option {
                if option["currentValue"] != model {
                    let id = option["id"]
                        .as_str()
                        .ok_or_else(|| anyhow::anyhow!("Missing model selection ID."))?;
                    self.set(sid, id, model)?;
                }
            } else if session["models"]["availableModels"]
                .as_array()
                .is_some_and(|v| v.iter().any(|m| m["modelId"] == model))
            {
                self.rpc(
                    6,
                    "session/set_model",
                    json!({"sessionId":sid,"modelId":model}),
                )?;
            } else if provider != "musecode" {
                bail!(
                    "This CLI did not offer the selected model. Choose a supported model or the account default."
                );
            }
            // Muse also accepts the exact model on its acp command line.
        }
        let result = self.rpc(
            7,
            "session/prompt",
            json!({"sessionId":sid,"prompt":[{"type":"text","text":prompt}]}),
        )?;
        ensure!(
            result["stopReason"] == "end_turn" && !self.reply.trim().is_empty(),
            "The CLI left the turn incomplete."
        );
        Ok(self.reply)
    }
    fn set(&mut self, sid: &str, key: &str, value: &str) -> Result<()> {
        let result = self.rpc(
            if key == "mode" { 4 } else { 5 },
            "session/set_config_option",
            json!({"sessionId":sid,"configId":key,"value":value}),
        )?;
        ensure!(
            result["configOptions"].as_array().is_some_and(|a| a
                .iter()
                .any(|o| o["id"] == key && o["currentValue"] == value)),
            "CLI did not confirm the requested {key} selection."
        );
        Ok(())
    }
}

#[cfg(not(windows))]
pub(crate) fn ask(_: &Path, _: &[&str], _: &str, _: &str, _: &dyn Fn() -> bool) -> Result<String> {
    bail!("Native account sessions require Windows.")
}

#[cfg(windows)]
pub(crate) fn ask(
    exe: &Path,
    argv: &[&str],
    prompt: &str,
    model: &str,
    cancelled: &dyn Fn() -> bool,
) -> Result<String> {
    use std::{
        io::BufReader,
        os::windows::process::CommandExt,
        process::{Command, Stdio},
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::System::Threading::{BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW};
    ensure!(!cancelled(), "Cancelled.");
    ensure!(
        exe.is_absolute() && !prompt.trim().is_empty() && prompt.len() <= MAX_REPLY,
        "Invalid CLI request."
    );
    let model = if model == "default" { "" } else { model };
    ensure!(
        model.len() <= 256 && !model.starts_with('-') && !model.contains(char::is_control),
        "Invalid model ID."
    );
    let provider = ["antigravity", "musecode", "opencode", "grok"]
        .into_iter()
        .find(|id| args(id) == Some(argv))
        .ok_or_else(|| anyhow::anyhow!("Unsupported CLI arguments."))?;
    let dir = tempfile::Builder::new().prefix("strata-acp-").tempdir()?;
    let mut cmd = Command::new(exe);
    cmd.env_clear()
        .envs(crate::accounts::environment())
        .current_dir(dir.path())
        .creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(test)]
    let echo = provider == "musecode" && std::env::var("STRATACODE_ACP_ECHO").as_deref() == Ok("1");
    #[cfg(not(test))]
    let echo = false;
    if echo {
        cmd.args(argv.iter().map(|s| if *s == "meta" { "echo" } else { *s }));
        for key in [
            "USERPROFILE",
            "HOME",
            "LOCALAPPDATA",
            "APPDATA",
            "TEMP",
            "TMP",
        ] {
            cmd.env(key, dir.path());
        }
    } else {
        cmd.args(argv);
    }
    if provider == "musecode" && !model.is_empty() {
        cmd.args(["--model", model]);
    }
    if provider == "opencode" {
        let rules: Vec<_> = [
            "tool.use",
            "plugin.use",
            "mcp.use",
            "skill.use",
            "websearch.use",
        ]
        .iter()
        .map(|action| json!({"action":action,"resource":"*","effect":"deny"}))
        .collect();
        std::fs::write(
            dir.path().join("opencode.json"),
            json!({"policies":rules}).to_string(),
        )?;
    }
    let mut child = cmd
        .spawn()
        .map_err(|_| anyhow::anyhow!("Could not start the installed CLI."))?;
    let job = match crate::checks::bounded_job(&child) {
        Ok(job) => job,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    };
    let result = thread::scope(|scope| {
        let (tx, rx) = mpsc::sync_channel(1);
        let client = Client {
            reader: BufReader::new(child.stdout.take().unwrap().take(MAX_STREAM)),
            writer: child.stdin.take().unwrap(),
            reply: String::new(),
        };
        let cwd = dir.path();
        let deadline = Instant::now() + Duration::from_secs(180);
        // Both directions may block in an unresponsive vendor process. Closing
        // the job releases the pipes before the scoped thread is joined.
        let worker = thread::Builder::new().spawn_scoped(scope, move || {
            let _ = tx.send(client.turn(cwd, provider, prompt, model));
        });
        let result = if worker.is_err() {
            Err(anyhow::anyhow!("Cannot start the ACP reader."))
        } else {
            loop {
                if cancelled() {
                    break Err(anyhow::anyhow!("Cancelled."));
                }
                if Instant::now() >= deadline {
                    break Err(anyhow::anyhow!(
                        "CLI timed out. Check sign-in and account access."
                    ));
                }
                match rx.recv_timeout(Duration::from_millis(100)) {
                    Ok(answer) => break answer,
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        break Err(anyhow::anyhow!("CLI reader stopped."));
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
            }
        };
        drop(job);
        result
    });
    let _ = child.wait();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    fn turn(frames: Vec<Value>, model: &str, output: &mut Vec<u8>) -> Result<String> {
        let mut input = Vec::new();
        for value in frames {
            writeln!(input, "{value}")?;
        }
        Client {
            reader: &input[..],
            writer: output,
            reply: String::new(),
        }
        .turn(Path::new("synthetic"), "opencode", "hello", model)
    }
    fn start() -> Vec<Value> {
        vec![
            json!({"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}),
            json!({"jsonrpc":"2.0","id":3,"result":{"sessionId":"a","configOptions":[{"id":"model","category":"model","currentValue":"first"}]}}),
        ]
    }
    fn chunk(id: &str, kind: &str, text: &str) -> Value {
        json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":id,"update":{"sessionUpdate":kind,"content":{"type":"text","text":text}}}})
    }
    #[test]
    fn only_returns_completed_selected_session_text() {
        let mut frames = start();
        frames.extend([
          json!({"jsonrpc":"2.0","id":5,"result":{"configOptions":[{"id":"model","currentValue":"chosen"}]}}),
          chunk("a","agent_thought_chunk","private"),chunk("b","agent_message_chunk","other"),
          chunk("a","agent_message_chunk","ab"),chunk("a","agent_message_chunk","cd"),
          json!({"jsonrpc":"2.0","id":7,"result":{"stopReason":"end_turn"}})]);
        let mut out = Vec::new();
        assert_eq!(turn(frames.clone(), "chosen", &mut out).unwrap(), "abcd");
        let sent = String::from_utf8(out).unwrap();
        assert!(
            sent.contains("session/set_config_option")
                && sent.contains("chosen")
                && sent.contains("\"clientCapabilities\":{}")
        );
        frames.last_mut().unwrap()["result"]["stopReason"] = json!("max_tokens");
        assert!(turn(frames, "chosen", &mut Vec::new()).is_err());
    }
    #[test]
    fn fail_closed_on_permission_model_tool_and_provider_errors() {
        let mut frames = start();
        let mut output = Vec::new();
        frames.push(json!({"jsonrpc":"2.0","id":9,"method":"session/request_permission","params":{"sessionId":"a"}}));
        assert!(turn(frames, "", &mut output).is_err());
        assert!(String::from_utf8(output).unwrap().contains("cancelled"));
        for frame in [
            json!({"jsonrpc":"2.0","id":5,"result":{"configOptions":[{"id":"model","currentValue":"wrong"}]}}),
            json!({"jsonrpc":"2.0","id":5,"error":{"code":-32000,"message":"private"}}),
            chunk("a", "tool_call", "blocked"),
        ] {
            let mut frames = start();
            frames.push(frame);
            let mut out = Vec::new();
            let error = turn(frames, "wanted", &mut out).unwrap_err();
            assert!(!error.to_string().contains("private"));
            assert!(!String::from_utf8(out).unwrap().contains("session/prompt"));
        }
        assert!(args("unknown").is_none());
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "requires the installed Muse CLI and explicit offline echo opt-in"]
    fn native_muse_echo() -> Result<()> {
        if std::env::var("STRATACODE_ACP_ECHO").as_deref() != Ok("1") {
            return Ok(());
        }
        let exe = std::path::PathBuf::from(std::env::var_os("USERPROFILE").unwrap())
            .join(".local/share/Stratacode/bin/muse.exe");
        let answer = ask(
            &exe,
            args("musecode").unwrap(),
            "Stratacode echo check",
            "default",
            &|| false,
        )?;
        ensure!(
            answer == "echo: Stratacode echo check",
            "Unexpected echo response."
        );
        Ok(())
    }
}
