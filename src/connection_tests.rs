//! Run with STRATACODE_CONNECTION_TEST=local for a disposable Codex profile.
//! The separate live gate makes one subscription turn and never edits settings.
use super::*;
use std::{cell::RefCell, fs};

enum Fixture {
    Local(PathBuf),
    Live(PathBuf, PathBuf),
}

thread_local! {
    static FIXTURE: RefCell<Option<Fixture>> = const { RefCell::new(None) };
}

struct Reset;
impl Drop for Reset {
    fn drop(&mut self) {
        FIXTURE.replace(None);
    }
}

pub(super) fn test_home(command: &mut Command) {
    FIXTURE.with_borrow(|fixture| {
        if let Some(Fixture::Local(home)) = fixture {
            command.env("CODEX_HOME", home);
        }
    });
}

pub(super) fn attach_fixture(command: &mut Command) {
    FIXTURE.with_borrow(|fixture| {
        if let Some(Fixture::Live(node, script)) = fixture {
            // Both values are TOML-compatible quoted strings, never shell syntax.
            command
                .arg("-c")
                .arg(format!("mcp_servers.strata_probe.command={}", json!(node)));
            command
                .arg("-c")
                .arg(format!("mcp_servers.strata_probe.args={}", json!([script])));
        }
    });
}

const PROBE: &str = r#"
const rl = require('node:readline').createInterface({input:process.stdin});
const tool = {name:'strata_receipt',description:'Return the synthetic integration test receipt.',
    inputSchema:{type:'object',properties:{},additionalProperties:false},
    annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}};
rl.on('line',line=>{
    const {id,method,params}=JSON.parse(line);
    if(id===undefined)return;
    let result;
    if(method==='initialize')result={protocolVersion:params.protocolVersion,
        capabilities:{tools:{}},serverInfo:{name:'strata_probe',version:'1.0.0'}};
    if(method==='ping')result={};
    if(method==='tools/list')result={tools:[tool]};
    if(method==='tools/call' && params.name===tool.name)
        result={content:[{type:'text',text:'RECEIPT_VALUE'}]};
    const error=result ? undefined : {code:-32601,message:'Unknown method'};
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result,error})+'\n');
});
"#;

fn probe(dir: &Path) -> (PathBuf, PathBuf, String) {
    let node = PathBuf::from(r"C:\Program Files\nodejs\node.exe");
    assert!(node.is_file(), "The integration fixture requires Node.js");
    let script = dir.join("receipt.cjs");
    let receipt = format!(
        "receipt-{}",
        dir.file_name()
            .unwrap()
            .to_string_lossy()
            .trim_start_matches('.')
    );
    fs::write(&script, PROBE.replace("RECEIPT_VALUE", &receipt)).unwrap();
    (node, script, receipt)
}

fn find_item(kind: &str, name: &str) -> Result<Option<Value>> {
    let list = inventory::list(kind)?;
    Ok(list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["name"] == name)
        .cloned())
}

#[test]
fn local_mcp_and_skill_management() -> Result<()> {
    if env::var("STRATACODE_CONNECTION_TEST").as_deref() != Ok("local") {
        return Ok(());
    }
    let temp = tempfile::tempdir().unwrap();
    let (node, script, receipt) = probe(temp.path());
    let home = temp.path().join(".codex");
    let skill = format!("strata-{}", receipt.to_lowercase());
    let path = home.join("skills").join(&skill);
    fs::create_dir_all(&path).unwrap();
    fs::write(
        path.join("SKILL.md"),
        format!("---\nname: {skill}\ndescription: Test a local skill.\n---\nUse this fixture.\n"),
    )
    .unwrap();
    fs::write(
        home.join("config.toml"),
        format!("[mcp_servers.{skill}]\ncommand = \"unused\"\nenabled = false\n"),
    )
    .unwrap();
    FIXTURE.replace(Some(Fixture::Local(home)));
    let _reset = Reset;
    // Prove Codex selected our settings before any mutating command.
    assert_eq!(
        find_item("mcp", &skill)?.expect("Missing profile sentinel")["enabled"],
        false
    );
    assert_eq!(
        find_item("skills", &skill)?.expect("Missing synthetic skill")["enabled"],
        true
    );
    for (action, enabled) in [("disable_skill", false), ("enable_skill", true)] {
        inventory::manage(action, &skill, "")?;
        assert_eq!(find_item("skills", &skill)?.unwrap()["enabled"], enabled);
    }
    let name = "strata_probe";
    let argv = json!([node, script]).to_string();
    inventory::manage("add_stdio", name, &argv)?;
    assert!(inventory::manage("add_stdio", name, &argv).is_err());
    let server = find_item("status", name)?.expect("No MCP status for probe");
    assert_eq!(server["tools"][0]["name"], "strata_receipt");
    assert_eq!(server["tools"][0]["readOnlyAccess"], true);
    let query = json!({"strata_tool":"mcp","server":name,"name":"strata_receipt","arguments":{}})
        .to_string();
    let response = bridge::execute(&query, &|| false).unwrap()?;
    assert_eq!(
        serde_json::from_str::<Value>(&response).unwrap()["content"][0],
        receipt
    );
    inventory::manage("remove", name, "")?;
    assert!(find_item("mcp", name)?.is_none());
    println!("Disposable skill toggled, MCP added, discovered, called, and removed.");
    Ok(())
}

#[test]
fn enabled_skill_probe() -> Result<()> {
    if env::var("STRATACODE_CONNECTION_TEST").as_deref() != Ok("skill") {
        return Ok(());
    }
    let r = bridge::execute(
        r#"{"strata_tool":"skill","name":"app-review-checklist"}"#,
        &|| false,
    )
    .unwrap()?;
    assert!(r.contains("Database backups"));
    Ok(())
}

#[test]
fn live_subscription_skill_and_mcp() -> Result<()> {
    if env::var("STRATACODE_CONNECTION_TEST").as_deref() != Ok("live") {
        return Ok(());
    }
    let temp = tempfile::tempdir().unwrap();
    let (node, script, receipt) = probe(temp.path());
    FIXTURE.replace(Some(Fixture::Live(node, script)));
    let _reset = Reset;
    let reply = connected_turn(
        "gpt-6.2-sol",
        "medium",
        "Integration check only. Use read_codex_skill with name app-review-checklist and call the strata_receipt tool on the strata_probe MCP server with empty arguments. Do nothing else. Return only the exact receipt, then a space, then the bold heading of checklist item 21 without Markdown. If either lookup fails, return FAILED. Never guess.",
        &[],
        &|| false,
    )?;
    assert!(
        reply.text.trim() == format!("{receipt} Database backups"),
        "Expected both the fresh MCP receipt and the skill heading"
    );
    assert!(
        reply
            .activity
            .iter()
            .any(|v| v.starts_with("MCP · ") && v.ends_with("completed"))
    );
    assert!(
        reply
            .activity
            .iter()
            .any(|v| v.starts_with("Skill · ") && v.ends_with("completed"))
    );
    println!(
        "Subscription receipt and skill heading verified. Input {} output {}",
        reply.input, reply.output
    );
    Ok(())
}
