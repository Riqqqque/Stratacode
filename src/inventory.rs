//! Codex owns MCP configuration, credentials and skill resolution. Keep passive
//! configuration reads separate from discovery, which can start configured tools.
use super::*;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Mutex,
};

const INVALID: &str = "Codex returned an unexpected inventory format. Check the CLI version.";
const LIMIT: usize = 500;

pub fn list(kind: &str) -> Result<Value> {
    static SKILLS: Mutex<()> = Mutex::new(());
    static MCP: Mutex<()> = Mutex::new(());
    let (method, lock) = match kind {
        "skills" => ("skills/list", &SKILLS),
        "mcp" => ("config/read", &MCP),
        "status" => ("mcpServerStatus/list", &MCP),
        _ => return Err("Choose skills or MCP servers.".into()),
    };
    let _guard = lock
        .try_lock()
        .map_err(|_| "Already loading. Try again shortly.")?;
    let exe = native_cli().ok_or("Native Codex CLI unavailable.")?;
    let dir = tempfile::tempdir().map_err(|_| "Cannot create a temporary provider workspace.")?;
    let mut server = command(&exe, dir.path());
    server.arg("app-server");
    run(
        server,
        &|| false,
        Duration::from_secs(if method == "mcpServerStatus/list" {
            60
        } else {
            20
        }),
        move |mut tx, rx| {
            let live = method == "mcpServerStatus/list";
            let mut lines =
                BufReader::new(rx.take(if live { 4 * MAX_RESPONSE } else { MAX_RESPONSE })).lines();
            if live {
                let configured = read(&mut tx, &mut lines, "config/read")?;
                discover(&mut tx, &mut lines, configured)
            } else {
                read(&mut tx, &mut lines, method)
            }
        },
    )
}

fn read<R: Read>(out: &mut impl Write, lines: &mut Lines<R>, method: &str) -> Result<Value> {
    initialize(out, lines)?;
    let skills = method == "skills/list";
    let params = if skills {
        json!({"cwds": [], "forceReload": true})
    } else {
        json!({"includeLayers":false,"excludeOrigins":true})
    };
    let result = request(out, lines, 2, method, params)?;
    let mut items = Vec::new();
    let mut partial = false;
    if skills {
        let entry = &result["data"][0];
        partial = !entry["errors"].as_array().ok_or(INVALID)?.is_empty();
        let rows = entry["skills"].as_array().ok_or(INVALID)?;
        partial |= rows.len() > LIMIT;
        for row in rows.iter().take(LIMIT) {
            let Some(name) = row["name"].as_str().filter(|s| valid_name(s)) else {
                partial = true;
                continue;
            };
            let scope = row["scope"].as_str().ok_or(INVALID)?;
            let scope = match scope {
                "user" | "repo" | "admin" | "system" => scope,
                _ => "other",
            };
            let enabled = row["enabled"].as_bool().ok_or(INVALID)?;
            let text = row["interface"]["shortDescription"]
                .as_str()
                .or(row["shortDescription"].as_str())
                .or(row["description"].as_str())
                .unwrap_or_default();
            let description = public_description(text);
            items.push(
                json!({"name":name,"scope":scope,"description":description,"enabled":enabled}),
            );
        }
    } else {
        let config = result["config"].as_object().ok_or(INVALID)?;
        if let Some(value) = config.get("mcp_servers") {
            let servers = value.as_object().ok_or(INVALID)?;
            partial = servers.len() > LIMIT;
            for (name, server) in servers.iter().take(LIMIT) {
                if !valid_name(name) {
                    partial = true;
                    continue;
                }
                let fields = server.as_object().ok_or(INVALID)?;
                let enabled = match fields.get("enabled") {
                    Some(value) => value.as_bool().ok_or(INVALID)?,
                    None => true,
                };
                items.push(json!({"name":name,"enabled":enabled,"tools":null,"auth":null}));
            }
        }
    }
    Ok(json!({"items":items,"partial":partial}))
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || "-_.: ".contains(c))
}

fn public_description(text: &str) -> String {
    let short: String = text.chars().take(360).collect();
    let lower = short.to_ascii_lowercase();
    if short.contains(['/', '\\', '@', '=', '$', '\x60'])
        || [
            "bearer ",
            "secret",
            "password",
            "sk-",
            "api_key",
            "token:",
            "authorization:",
        ]
        .iter()
        .any(|word| lower.contains(word))
    {
        return String::new();
    }
    short.split_whitespace().collect::<Vec<_>>().join(" ")
}

// Only send fixed categories to the webview. Server diagnostics may contain private URLs or credentials.
fn discovery_issue(error: &Value) -> Option<&'static str> {
    if error.is_null() {
        return None;
    }
    let text = error
        .as_str()
        .or_else(|| error["message"].as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    for (key, words) in [
        (
            "auth",
            &["unauthorized", "authentication", "401", "403", "oauth"][..],
        ),
        ("timeout", &["timeout", "timed out"]),
        (
            "missing",
            &[
                "program not found",
                "cannot find the file",
                "os error 2",
                "no such file",
            ],
        ),
        (
            "offline",
            &[
                "connection refused",
                "connection closed",
                "failed to connect",
                "dns",
                "connect error",
            ],
        ),
        ("handshake", &["initialize", "handshake", "handshaking"]),
    ] {
        if words.iter().any(|word| text.contains(word)) {
            return Some(key);
        }
    }
    Some("other")
}

fn discover<R: Read>(out: &mut impl Write, lines: &mut Lines<R>, config: Value) -> Result<Value> {
    let mut servers = BTreeMap::new();
    let mut partial = config["partial"] == true;
    for entry in config["items"].as_array().ok_or(INVALID)? {
        let name = entry["name"].as_str().ok_or(INVALID)?;
        let enabled = entry["enabled"] == true;
        let runtime = if enabled { "unknown" } else { "disabled" };
        servers.insert(
            name.to_owned(),
            json!({
                "name": name, "configured":true, "enabled":enabled,
                "runtime":runtime, "auth":"unknown", "tools":[], "toolsError":false
            }),
        );
    }

    let mut cursor = Value::Null;
    let mut cursors = BTreeSet::new();
    let mut remaining = 4096;
    for page in 0..LIMIT {
        let response = request(
            out,
            lines,
            3 + page as u64,
            "mcpServerStatus/list",
            json!({"detail":"toolsAndAuthOnly","limit":50,"cursor":cursor}),
        )?;
        for row in response["data"].as_array().ok_or(INVALID)? {
            let Some(name) = row["name"].as_str().filter(|s| valid_name(s)) else {
                partial = true;
                continue;
            };
            let configured = servers.get(name);
            if configured.is_none() && servers.len() >= LIMIT {
                partial = true;
                continue;
            }
            if configured.is_some_and(|v| v["enabled"] == false) {
                continue;
            }
            let auth = row["authStatus"]
                .as_str()
                .filter(|v| matches!(*v, "unsupported" | "notLoggedIn" | "bearerToken" | "oAuth"))
                .unwrap_or("unknown");
            let error = !row["toolsError"].is_null();
            let runtime = match row["runtimeStatus"].as_str() {
                Some(
                    v @ ("notStarted"
                    | "starting"
                    | "connected"
                    | "authenticationRequired"
                    | "failed"
                    | "cancelled"
                    | "disabled"),
                ) => v,
                _ if auth == "notLoggedIn" => "authenticationRequired",
                _ if error => "failed",
                // A cached catalog need not imply a running session.
                _ => "unknown",
            };
            let mut tools = Vec::new();
            for (key, tool) in row["tools"].as_object().ok_or(INVALID)? {
                if remaining == 0 {
                    partial = true;
                    break;
                }
                let tool_name = tool["name"].as_str().unwrap_or(key);
                if !valid_name(tool_name) {
                    partial = true;
                    continue;
                }
                let description =
                    public_description(tool["description"].as_str().unwrap_or_default());
                tools.push(json!({"name":tool_name,"description":description,
                    "readOnlyAccess":super::bridge::bridge_eligible(row,tool)}));
                remaining -= 1;
            }
            let managed = configured.is_some_and(|v| v["configured"] == true);
            servers.insert(
                name.to_owned(),
                json!({
                    "name":name,"configured":managed,"enabled":runtime != "disabled",
                    "runtime":runtime,"auth":auth,"tools":tools,"toolsError":error,"reported":true,"issue":discovery_issue(&row["toolsError"])
                }),
            );
        }
        match &response["nextCursor"] {
            Value::Null => break,
            Value::String(s) if !s.is_empty() && s.len() <= 4096 && cursors.insert(s.clone()) => {
                cursor = Value::String(s.clone());
            }
            _ => return Err(INVALID.into()),
        }
        if page + 1 == LIMIT {
            partial = true;
        }
    }
    Ok(json!({"items":servers.into_values().collect::<Vec<_>>(),"partial":partial}))
}

fn set_skill<R: Read>(
    out: &mut impl Write,
    lines: &mut Lines<R>,
    name: &str,
    enabled: bool,
) -> Result<()> {
    initialize(out, lines)?;
    let result = request(
        out,
        lines,
        2,
        "skills/list",
        json!({"cwds":[],"forceReload":true}),
    )?;
    let rows = result["data"][0]["skills"].as_array().ok_or(INVALID)?;
    let mut matches = rows.iter().filter(|s| s["name"] == name);
    let skill = matches
        .next()
        .ok_or("Skill no longer available. Refresh and try again.")?;
    if matches.next().is_some() {
        return Err("Multiple skills share this name. Select the specific skill in Codex.".into());
    }
    if skill["enabled"].as_bool().ok_or(INVALID)? == enabled {
        return Ok(());
    }
    let path = skill["path"]
        .as_str()
        .filter(|s| Path::new(s).is_absolute())
        .ok_or(INVALID)?;
    let result = request(
        out,
        lines,
        3,
        "skills/config/write",
        json!({"path":path,"enabled":enabled}),
    )?;
    if result["effectiveEnabled"] != enabled {
        return Err("Codex policy prevented this skill change. Refresh the list.".into());
    }
    Ok(())
}

fn mcp_args(action: &str, name: &str, value: &str) -> Result<Vec<String>> {
    if !valid_name(name) || name.starts_with('-') || name.trim() != name {
        return Err("Invalid MCP name.".into());
    }
    if matches!(action, "add_url" | "add_stdio")
        && !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        return Err("Use letters, numbers, underscores and hyphens for the server name.".into());
    }
    let mut args = vec!["mcp".to_owned(), "add".to_owned(), name.to_owned()];
    match action {
        "remove" | "login" if value.is_empty() => args[1] = action.to_owned(),
        "add_url" => {
            if value.len() > 2048
                || value.contains(['@', '?', '#', '\\'])
                || !value.starts_with("https://")
                || !value.parse::<ureq::http::Uri>().is_ok_and(|url| {
                    url.scheme_str() == Some("https") && url.host().is_some_and(|s| !s.is_empty())
                })
            {
                return Err(
                    "Enter an HTTPS MCP URL without credentials, query or fragment.".into(),
                );
            }
            args.extend(["--url".to_owned(), value.to_owned()]);
        }
        "add_stdio" => {
            let message = "Enter a JSON array containing the executable and its arguments.";
            if value.len() > 8192 {
                return Err(message.into());
            }
            let command: Vec<String> =
                serde_json::from_str(value).map_err(|_| message.to_owned())?;
            let executable = command.first().ok_or(message)?;
            if command.len() > 64
                || executable.trim().is_empty()
                || executable.trim() != executable
                || executable.starts_with('-')
                || command.iter().any(|v| v.chars().any(char::is_control))
            {
                return Err(message.into());
            }
            args.push("--".to_owned());
            args.extend(command);
        }
        _ => return Err("Unsupported MCP action.".into()),
    }
    Ok(args)
}

pub fn manage(action: &str, name: &str, value: &str) -> Result<Value> {
    static MUTATION: Mutex<()> = Mutex::new(());
    let _guard = MUTATION
        .try_lock()
        .map_err(|_| "A settings change is already in progress.")?;
    if !valid_name(name) {
        return Err("Select a valid name.".into());
    }
    let exe = native_cli().ok_or("Native Codex CLI unavailable.")?;
    let dir = tempfile::tempdir().map_err(|_| "Cannot create a temporary provider workspace.")?;
    let mut cmd = command(&exe, dir.path());
    if matches!(action, "enable_skill" | "disable_skill") && value.is_empty() {
        let enabled = action == "enable_skill";
        let name = name.to_owned();
        cmd.arg("app-server");
        run(
            cmd,
            &|| false,
            Duration::from_secs(30),
            move |mut tx, rx| {
                let mut lines = BufReader::new(rx.take(MAX_RESPONSE)).lines();
                set_skill(&mut tx, &mut lines, &name, enabled)
            },
        )?;
    } else {
        let args = mcp_args(action, name, value)?;
        if action != "login" {
            let config = list("mcp")?;
            let exists = config["items"]
                .as_array()
                .ok_or(INVALID)?
                .iter()
                .any(|s| s["name"] == name);
            if action == "remove" && !exists {
                return Err("Server is no longer configured. Refresh and try again.".into());
            }
            if action != "remove" && (exists || config["partial"] == true) {
                return Err(
                    "Cannot confirm that this name is unused. Refresh or choose a new name.".into(),
                );
            }
        }
        // Direct argv only. Codex handles browser login and credential storage.
        let mut child = cmd
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Cannot start the native Codex CLI.")?;
        let started = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => break,
                Ok(Some(_)) => {
                    return Err(
                        "Codex could not complete the change. Refresh to check its status.".into(),
                    );
                }
                Ok(None) if started.elapsed() < TIMEOUT => {
                    thread::sleep(Duration::from_millis(100))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(
                        "Codex did not confirm the change. Refresh before trying again.".into(),
                    );
                }
            }
        }
    }
    Ok(json!({"ok":true}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(input: &[u8]) -> Lines<&[u8]> {
        BufReader::new(input.take(MAX_RESPONSE)).lines()
    }

    #[test]
    fn status_merges_pages_without_forwarding_transport_data() {
        let first = json!({"id":3,"result":{"data":[
            {"name":"docs","authStatus":"oAuth","httpUrl":"private","runtimeStatus":"connected",
               "tools":{"fetch":{"name":"fetch","description":"Find a page","inputSchema":"private"}}}
        ],"nextCursor":"next"}});
        let second = json!({"id":4,"result":{"data":[
            {"name":"plugin","tools":{},"toolsError":"private","authStatus":"notLoggedIn"},
            {"name":"cache","tools":{"read":{"description":"file://private"}},"authStatus":"unknown"}
        ]}});
        let input = format!("{first}\n{second}");
        let config = json!({"partial":false,"items":[{"name":"docs","enabled":true},{"name":"local","enabled":false}]});
        let mut requests = Vec::new();
        let result = discover(&mut requests, &mut lines(input.as_bytes()), config).unwrap();
        assert!(
            String::from_utf8(requests)
                .unwrap()
                .contains(r#""cursor":"next""#)
        );
        assert!(!result.to_string().contains("private"));
        let rows = &result["items"];
        assert_eq!(rows[0]["runtime"], "unknown");
        assert_eq!(rows[1]["tools"][0]["description"], "Find a page");
        assert_eq!(rows[1]["tools"][0]["readOnlyAccess"], false);
        assert_eq!(rows[1]["reported"], true);
        assert_eq!(rows[1]["configured"], true);
        assert_eq!(rows[2]["runtime"], "disabled");
        assert_eq!(rows[3]["runtime"], "authenticationRequired");
        assert_eq!(rows[3]["configured"], false);
        assert_eq!(rows[3]["toolsError"], true);
        assert_eq!(rows[3]["issue"], "other");
        assert_eq!(
            discovery_issue(&json!({"message":"request timed out at private"})),
            Some("timeout")
        );
        let repeated = format!(
            "{first}\n{}",
            first.to_string().replace(r#""id":3"#, r#""id":4"#)
        );
        assert!(
            discover(
                &mut Vec::new(),
                &mut lines(repeated.as_bytes()),
                json!({"items":[]})
            )
            .is_err()
        );
    }

    #[test]
    fn cli_actions_only_accept_typed_arguments() {
        let url = "https://example.org/mcp";
        assert_eq!(
            mcp_args("add_url", "docs", url).unwrap(),
            ["mcp", "add", "docs", "--url", url]
        );
        assert_eq!(
            mcp_args("add_stdio", "local", r#"["node","file name","--test"]"#).unwrap(),
            ["mcp", "add", "local", "--", "node", "file name", "--test"]
        );
        assert_eq!(
            mcp_args("login", "docs", "").unwrap(),
            ["mcp", "login", "docs"]
        );
        assert_eq!(
            mcp_args("remove", "docs", "").unwrap(),
            ["mcp", "remove", "docs"]
        );
        assert!(mcp_args("login", "--help", "").is_err());
        assert!(mcp_args("add_url", "a b", url).is_err());
        for invalid in [
            "http://example.org",
            "https://name@example.org",
            "https://example.org/?key=value",
            "https:///no-host",
            "https://example.org#fragment",
        ] {
            assert!(mcp_args("add_url", "docs", invalid).is_err());
        }
        for invalid in ["[]", r#"["--url"]"#, r#"["node","a\nb"]"#, "node"] {
            assert!(mcp_args("add_stdio", "local", invalid).is_err());
        }
    }

    #[test]
    fn toggles_unique_skill_by_resolved_path_and_checks_effective_result() {
        let path = std::env::temp_dir().join("example-skill").join("SKILL.md");
        let row = json!({"name":"example","path":path,"enabled":false});
        let simulate = |rows: Value, effective: bool| {
            let input = format!(
                "{}\n{}\n{}",
                json!({"id":1,"result":{}}),
                json!({"id":2,"result":{"data":[{"skills":rows}]}}),
                json!({"id":3,"result":{"effectiveEnabled":effective}})
            );
            let mut out = Vec::new();
            let result = set_skill(&mut out, &mut lines(input.as_bytes()), "example", true);
            (result, String::from_utf8(out).unwrap())
        };
        let (ok, requests) = simulate(json!([row]), true);
        ok.unwrap();
        let write: Value = serde_json::from_str(requests.lines().last().unwrap()).unwrap();
        assert_eq!(write["method"], "skills/config/write");
        assert_eq!(write["params"], json!({"enabled":true,"path":path}));
        let (duplicate, requests) = simulate(json!([row, row]), true);
        assert!(duplicate.is_err());
        assert!(!requests.contains("skills/config/write"));
        assert!(simulate(json!([row]), false).0.is_err());
    }

    fn simulate(method: &str, result: Value) -> Result<Value> {
        let input = format!(
            "{}\n{}",
            json!({"id":1,"result":{}}),
            json!({"id":2,"result":result})
        );
        let mut requests = Vec::new();
        let value = read(
            &mut requests,
            &mut BufReader::new(input.as_bytes().take(MAX_RESPONSE)).lines(),
            method,
        );
        let methods = String::from_utf8(requests)
            .unwrap()
            .lines()
            .map(|line| {
                serde_json::from_str::<Value>(line).unwrap()["method"]
                    .as_str()
                    .unwrap()
                    .to_owned()
            })
            .collect::<Vec<_>>();
        assert_eq!(methods, ["initialize", "initialized", method]);
        value
    }

    #[test]
    fn inventory_projects_only_public_skill_fields() {
        let result = simulate(
            "skills/list",
            json!({"data":[{
                "cwd":"private","errors":[{"message":"private"}],"skills":[{
                    "name":"writing","enabled":false,"scope":"user","description":"private",
                    "interface":{"shortDescription":"Draft text"},"path":"private"
                }]
            }]}),
        )
        .unwrap();
        assert_eq!(
            result,
            json!({"partial":true,"items":[{
                "name":"writing","description":"Draft text","enabled":false,"scope":"user"
            }]})
        );
        assert!(simulate("skills/list", json!({"data":[]})).is_err());
    }

    #[test]
    fn inventory_never_returns_mcp_configuration_or_claims_connectivity() {
        let result = simulate(
            "config/read",
            json!({"config":{"mcp_servers":{
                "docs":{"url":"private","headers":{"key":"private"}},
                "local":{"command":"private","enabled":false}
            }}}),
        )
        .unwrap();
        assert_eq!(
            result,
            json!({"partial":false,"items":[
                {"name":"docs","enabled":true,"auth":null,"tools":null},
                {"name":"local","enabled":false,"auth":null,"tools":null}
            ]})
        );
        assert!(simulate("config/read", json!({"config":{"mcp_servers":[]}})).is_err());
        assert!(list("turn/start").is_err());
    }
}
