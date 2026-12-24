use super::*;

pub(super) fn observe(data: &Value) {
    if std::env::var_os("STRATACODE_COMPARE").is_none() {
        return;
    }
    match data["type"].as_str() {
        Some("thread.started") => {
            if let Some(id) = data["thread_id"].as_str() {
                MEASURED.lock().unwrap().push(id.to_owned());
            }
        }
        Some("turn.completed") => {
            let usage = &data["usage"];
            println!(
                "turn input={} cached={} output={}",
                usage["input_tokens"], usage["cached_input_tokens"], usage["output_tokens"]
            );
        }
        _ => {}
    }
}

// Only the opt-in comparison gets a tool-using, writable CLI session.
// Production providers continue to reject all tool events.
pub(crate) fn standalone(dir: &Path, prompt: &str) -> Result<()> {
    let exe = native_cli().ok_or("Missing Codex CLI")?;
    let model = "gpt-6.2-sol";
    metadata(&exe, dir, Some((model.into(), "high".into())), &|| false)?;
    let cli = PathBuf::from(
        env::var_os("STRATACODE_BENCH_CLI").ok_or("Select the standalone Codex CLI")?,
    );
    if !cli.is_absolute() || !cli.is_file() {
        return Err("Invalid standalone CLI".into());
    }
    let mut exec = command(&cli, dir);
    exec.args([
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--skip-git-repo-check",
        "--sandbox",
        "workspace-write",
        "-c",
        r#"windows.sandbox="unelevated""#,
        "-c",
        "features.memories=false",
        "-c",
        "features.multi_agent=false",
        "-c",
        r#"web_search="disabled""#,
        "--model",
        model,
        "-c",
        r#"model_reasoning_effort="high""#,
        "--json",
        "-c",
        r#"forced_login_method="chatgpt""#,
        "-c",
        r#"model_provider="openai""#,
        "-c",
        "features.hooks=false",
        "-c",
        "features.apps=false",
        "-c",
        "features.plugins=false",
        "-c",
        "features.multi_agent_v2=false",
        "-",
    ]);
    let input = prompt.to_string();
    run(
        exec,
        &|| false,
        Duration::from_secs(300),
        move |mut tx, rx| {
            tx.write_all(input.as_bytes())
                .map_err(|_| "Cannot send fixture")?;
            drop(tx);
            let mut actions = 0;
            let mut changes = 0;
            let mut failures = 0;
            for line in BufReader::new(rx.take(MAX_RESPONSE)).lines() {
                let data = event(line)?;
                observe(&data);
                match data["type"].as_str() {
                    Some("item.completed") => match data["item"]["type"].as_str() {
                        Some("command_execution") => {
                            actions += 1;
                            if data["item"]["exit_code"] != 0 {
                                failures += 1
                            }
                        }
                        Some("file_change") => changes += 1,
                        _ => {}
                    },
                    Some("turn.completed") => {
                        println!(
                            "standalone commands={actions} nonzero={failures} edits={changes}"
                        );
                        return Ok(());
                    }
                    Some("turn.failed" | "error") => {
                        return Err("Standalone CLI failed. Check CLI version, workspace sandbox and model access.".into());
                    }
                    _ => {}
                }
            }
            Err("No completed CLI turn".into())
        },
    )
}

// Keep only transient IDs of the synthetic turns. Never enumerate user threads.
static MEASURED: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

pub(crate) fn report_estimates() -> Result<()> {
    let ids = std::mem::take(&mut *MEASURED.lock().unwrap());
    println!("thread_count={}", ids.len());
    if ids.is_empty() {
        return Ok(());
    }
    let exe = native_cli().ok_or("missing CLI")?;
    let dir = tempfile::tempdir().map_err(|_| "temporary folder")?;
    let mut server = command(&exe, dir.path());
    server.arg("app-server");
    run(
        server,
        &|| false,
        Duration::from_secs(20),
        move |mut tx, rx| {
            let mut lines = BufReader::new(rx.take(MAX_RESPONSE)).lines();
            request(
                &mut tx,
                &mut lines,
                1,
                "initialize",
                json!({"clientInfo":{"name":"stratacode","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}}),
            )?;
            send(&mut tx, json!({"method":"initialized","params":{}}))?;
            for (i, id) in ids.iter().enumerate() {
                let snapshot = request(
                    &mut tx,
                    &mut lines,
                    i as u64 + 2,
                    "account/usage/read",
                    json!({"threadId":id}),
                )?;
                let t = &snapshot["threadUsage"];
                if t["threadId"] == *id {
                    println!(
                        "estimate_credit_micros={} groups={}",
                        t["estimatedUsageCreditsMicros"],
                        t["groups"].as_array().map_or(0, Vec::len)
                    );
                } else {
                    println!("estimate=unavailable")
                }
            }
            Ok(())
        },
    )
}
