use crate::{providers, router, workspace};
use anyhow::{Result, anyhow, ensure};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    time::{SystemTime, UNIX_EPOCH},
};
#[path = "agents.rs"]
mod agents;
#[path = "chats.rs"]
pub mod chats;
#[path = "delivery.rs"]
mod delivery;
#[path = "photos.rs"]
mod photos;
#[path = "schedule.rs"]
pub mod schedule;

pub struct Dispatch<'a> {
    pub followup: bool,
    pub role: &'a str,
    pub effort: &'a str,
    pub worker: Option<(usize, bool)>,
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
pub fn external<T>(r: Result<T, String>) -> Result<T> {
    r.map_err(anyhow::Error::msg)
}
pub fn short(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}
fn bounded(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.chars().count() <= max && !s.contains('\0')
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub project: String,
    pub task: String,
    pub provider: String,
    pub model: String,
    pub advisor: String,
    #[serde(default)]
    pub agent: String,
    #[serde(default)]
    pub chat: Option<i64>,
    #[serde(default)]
    pub scheduled: bool,
    // Legacy runs never opted into sharing tool results with third-party models.
    #[serde(default)]
    pub tools: bool,
    pub limit: usize,
    pub budget: usize,
    pub test: String,
    pub confirmed: bool,
    #[serde(default)]
    pub worker_model: Option<String>,
    #[serde(default)]
    pub paid_advisor: Option<String>,
    #[serde(default)]
    pub paid_limit_cents: Option<u32>,
}

pub(crate) fn check_accounts(
    provider: &str,
    roles: [&str; 3],
    paid: bool,
    scheduled: bool,
) -> Result<()> {
    if roles.iter().any(|s| s.starts_with("acp:")) {
        ensure!(
            provider == "codex" && !paid && !scheduled,
            "Use linked CLI roles in interactive Codex teams without OpenRouter billing."
        );
        ensure!(
            roles
                .iter()
                .all(|s| !s.starts_with("acp:") || providers::account_role(s).is_some()),
            "Invalid linked CLI. Select a supported account or enter acp:provider:model."
        );
    }
    Ok(())
}
impl Config {
    pub fn linked(&self) -> bool {
        [&self.model, &self.advisor, &self.agent]
            .iter()
            .any(|s| s.starts_with("acp:"))
    }
    pub fn automatic(&self) -> bool {
        self.provider == "codex" && self.agent == "auto" && self.worker_model.is_none()
    }
    pub fn senior_route(&self) -> (&str, &str) {
        match &self.paid_advisor {
            Some(model) => ("openrouter", model),
            None => (&self.provider, &self.advisor),
        }
    }
    pub fn routing_consult(&self) -> bool {
        self.automatic() && self.paid_advisor.is_none()
    }
    pub fn check_team(&self, n: usize) -> Result<()> {
        ensure!(
            n == 1 || (!self.paid() && !self.manual() && !self.linked()),
            "This route authorizes one worker. Choose a subscription-only or local team for multiple workers."
        );
        Ok(())
    }
    pub fn paid(&self) -> bool {
        self.provider == "openrouter" || self.worker_model.is_some() || self.paid_advisor.is_some()
    }
    // Authorize the exact paid role, even when two models share a provider.
    // Returning false also prevents falling back from an explicitly paid role.
    fn allows_route(&self, turn: &Dispatch<'_>, route: (&str, &str)) -> bool {
        if self.linked() {
            // A generated model ID must never select another account.
            if self.scheduled || self.paid() || self.provider != "codex" {
                return false;
            }
            let allowed = if let Some((_, senior)) = turn.worker {
                if senior { &self.advisor } else { &self.agent }
            } else {
                match turn.role {
                    "Orchestrator" => &self.model,
                    "Senior routing" | "Senior repair" | "Independent review" => &self.advisor,
                    _ => return false,
                }
            };
            return if allowed.starts_with("acp:") {
                route == ("acp", allowed.as_str()) && providers::account_role(allowed).is_some()
            } else {
                route.0 == "codex"
                    && !route.1.starts_with("acp:")
                    && (allowed == route.1 || (allowed == "auto" && self.automatic()))
            };
        }
        if !self.paid() {
            return route.0 == self.provider;
        }
        let primary = (self.provider.as_str(), self.model.as_str());
        if let Some((id, senior)) = turn.worker {
            if turn.role != format!("Item {id} · {}", turn.effort) {
                return false;
            }
            if senior {
                return route == self.senior_route();
            }
            if let Some(model) = &self.worker_model {
                return route == ("openrouter", model.as_str());
            }
            if self.automatic() {
                // The planner has already restricted its choices to subscription models.
                return route.0 == "codex";
            }
            return route == (self.provider.as_str(), self.agent.as_str());
        }
        match turn.role {
            "Orchestrator" => route == primary,
            "Senior repair" => route == self.senior_route(),
            "Independent review" if self.paid_advisor.is_none() && turn.effort == "medium" => {
                route == primary
            }
            "Independent review" => route == self.senior_route(),
            _ => false,
        }
    }
    fn payment_settings(&self) -> Result<()> {
        if let Some(advisor) = &self.paid_advisor {
            ensure!(
                self.provider == "codex" && router::valid_model(advisor),
                "A paid senior advisor requires a Codex orchestrator and a direct OpenRouter publisher/model ID."
            );
        }
        if let Some(worker) = &self.worker_model {
            ensure!(
                self.provider == "codex" && router::valid_model(worker),
                "Paid workers require a Codex coordinator and a publisher/model ID."
            );
        }
        if self.provider == "openrouter" {
            ensure!(
                router::valid_model(&self.model)
                    && router::valid_model(&self.advisor)
                    && (self.agent.is_empty() || router::valid_model(&self.agent)),
                "Use explicit OpenRouter publisher/model IDs for both roles."
            );
        }
        if self.paid() {
            ensure!(
                !self.scheduled
                    && self.limit == 1
                    && matches!(self.paid_limit_cents, Some(1..=100_000)),
                "Paid runs require a single worker and a USD authorization."
            );
        } else {
            ensure!(
                self.paid_limit_cents.is_none(),
                "Remove paid settings for this provider."
            );
        }
        Ok(())
    }
    pub fn manual(&self) -> bool {
        matches!(
            self.provider.as_str(),
            "claude" | "devin" | "antigravity" | "opencode" | "grok" | "musecode"
        )
    }
    fn validate(&mut self) -> Result<Vec<Item>> {
        ensure!(
            bounded(&self.project, 2048) && bounded(&self.task, 8000),
            "Choose a repository and enter up to 8,000 characters."
        );
        ensure!(
            (1..=12).contains(&self.limit) && (1..=200).contains(&self.budget),
            "Use 1–12 agents and 1–200 calls."
        );
        ensure!(
            matches!(
                self.test.as_str(),
                "git" | "cargo" | "npm" | "python" | "node" | "strata"
            ),
            "Unknown test suite."
        );
        let entry = providers::catalog()
            .into_iter()
            .find(|v| v["id"] == self.provider)
            .ok_or_else(|| anyhow!("Unknown provider."))?;
        ensure!(
            entry["available"] == true,
            "Provider unavailable. {}",
            entry["detail"]
        );
        ensure!(
            self.confirmed,
            "Confirm the provider, data sharing and selected checks first."
        );
        if self.manual() {
            self.limit = 1;
            self.model = "manual".into();
            self.advisor = "manual".into();
            self.agent = "manual".into();
        }
        if self.advisor.trim().is_empty() {
            self.advisor = self.model.clone();
        }
        self.payment_settings()?;
        check_accounts(
            &self.provider,
            [&self.model, &self.advisor, &self.agent],
            self.paid(),
            self.scheduled,
        )?;
        if self.linked() {
            ensure!(
                !self.model.starts_with("acp:") || self.agent != "auto",
                "Pick a worker explicitly when planning with a linked CLI."
            );
            self.limit = 1;
        }
        if self.agent.trim().is_empty() {
            self.agent.clone_from(&self.model);
        }
        for model in [&self.model, &self.advisor, &self.agent] {
            ensure!(
                bounded(model, 128)
                    && !model.starts_with('-')
                    && model
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._:/-".contains(&b)),
                "Enter a valid model ID."
            );
        }
        let mut items = Vec::new();
        if let Some(n) = crate::team::requested(&self.task)? {
            self.check_team(n)?;
            self.limit = n;
        }
        for line in crate::team::requirements(&self.task) {
            let text = line.to_owned();
            if !items.iter().any(|i: &Item| i.text == text) {
                items.push(Item::new(items.len() + 1, text));
            }
        }
        ensure!(
            (1..=48).contains(&items.len()),
            "Enter 1–48 distinct deliverables, one per line."
        );
        self.project = external(workspace::root(&self.project))?;
        Ok(items)
    }
}
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
pub struct Item {
    pub id: usize,
    pub text: String,
    pub status: String,
    pub attempts: usize,
    pub effort: String,
    pub model: String,
    pub evidence: String,
    pub diff: String,
    pub tree: String,
    pub wave: usize,
    pub focus: String,
    pub accepted: bool,
}
impl Item {
    fn new(id: usize, text: String) -> Self {
        Self {
            id,
            text,
            status: "queued".into(),
            ..Default::default()
        }
    }
}
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Run {
    pub id: i64,
    pub config: Config,
    pub base: String,
    pub revision: usize,
    #[serde(default)]
    pub paid_epoch: u64,
    pub status: String,
    pub used: usize,
    pub updated: u64,
    pub items: Vec<Item>,
    pub instructions: Vec<String>,
    pub tree: String,
    pub diff: String,
    pub error: String,
    pub events: Vec<Value>,
    pub knowledge: String,
    #[serde(default)]
    pub requested_workers: Option<usize>,
    #[serde(default)]
    pub specialists: Vec<String>,
    #[serde(default)]
    pub specialist_target: usize,
    pub planned: bool,
    #[serde(default)]
    pub checks_failed: bool,
    #[serde(default)]
    pub dispute: Option<String>,
    pub order: Vec<usize>,
}
impl Run {
    pub fn active(&self) -> bool {
        matches!(
            self.status.as_str(),
            "queued" | "planning" | "running" | "verifying"
        )
    }
    pub fn log(&mut self, message: impl AsRef<str>) {
        self.events
            .push(json!({"at":now(),"message":short(message.as_ref(),1600)}));
        if self.events.len() > 300 {
            self.events.remove(0);
        }
    }
    fn summary(&self) -> Value {
        json!({"id":self.id,"status":self.status,"project":self.config.project,"chat":self.config.chat,
  "title":short(&self.items[0].text,96),"used":self.used,"budget":self.config.budget,"updated":self.updated,
  "done":self.items.iter().filter(|i|i.status=="complete").count(),"total":self.items.len()})
    }
    pub fn block(&mut self, reason: &str) {
        self.status = "blocked".into();
        self.error = short(reason, 1600);
        self.log(reason);
        for i in &mut self.items {
            if i.status != "complete" {
                i.status = "blocked".into();
            }
        }
    }
}

pub struct Store {
    pub router: router::Router,
    db: Mutex<Connection>,
    pub data: PathBuf,
    _lock: fs::File,
    pub queue: mpsc::Sender<(i64, usize)>,
}
fn expenses(c: &Connection, id: i64) -> Result<(f64, usize)> {
    Ok(c.query_row(
        "SELECT coalesce(sum(p.usd),0), count(*)-count(p.usd)
        FROM calls x LEFT JOIN payments p ON p.call=x.id
        WHERE x.run=? AND x.provider='openrouter'",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?)
}
fn run_usage(c: &Connection, id: i64) -> Result<Vec<Value>> {
    // Earlier revisions still count against the run. Group item numbers and
    // effort labels together, keeping different models and providers separate.
    let mut query = c.prepare(
        "SELECT provider, model,
                CASE WHEN role GLOB 'Item [0-9]*' THEN 'Worker' ELSE role END AS job,
                count(*), sum(input), sum(output), count(cached_input),
                sum(cached_input), sum(input-cached_input),
                count(*) FILTER (WHERE input>0 OR output>0)
         FROM calls WHERE run=? GROUP BY provider,model,job ORDER BY min(id)",
    )?;
    Ok(query
        .query_map([id], |row| {
            Ok(json!({
                "provider":row.get::<_,String>(0)?,
                "model":row.get::<_,String>(1)?,
                "role":row.get::<_,String>(2)?,
                "calls":row.get::<_,u64>(3)?,
                "input":row.get::<_,u64>(4)?,
                "output":row.get::<_,u64>(5)?,
                "measured":row.get::<_,u64>(6)?,
                "cached":row.get::<_,Option<u64>>(7)?,
                "fresh":row.get::<_,Option<u64>>(8)?,
                "reported":row.get::<_,u64>(9)?
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?)
}
fn read(c: &Connection, id: i64) -> Result<Run> {
    let data: String = c.query_row("SELECT state FROM runs WHERE id=?", [id], |r| r.get(0))?;
    Ok(serde_json::from_str(&data)?)
}
fn save(c: &Connection, r: &mut Run) -> Result<()> {
    r.updated = now();
    c.execute(
        "UPDATE runs SET state=?,summary=?,active=?,revision=?,updated=? WHERE id=?",
        params![
            serde_json::to_string(r)?,
            r.summary().to_string(),
            r.active(),
            r.revision,
            r.updated,
            r.id
        ],
    )?;
    Ok(())
}
fn notes(c: &Connection, project: &str) -> Result<String> {
    Ok(
        c.query_row("SELECT body FROM notes WHERE project=?", [project], |r| {
            r.get(0)
        })
        .optional()?
        .unwrap_or_default(),
    )
}

impl Store {
    pub fn open(data: &Path, queue: mpsc::Sender<(i64, usize)>) -> Result<Arc<Self>> {
        fs::create_dir_all(data.join("trees"))?;
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(data.join("instance.lock"))?;
        fs2::FileExt::try_lock_exclusive(&lock).map_err(|e| {
            if e.raw_os_error() == fs2::lock_contended_error().raw_os_error() {
                anyhow!("Stratacode is already running.")
            } else {
                anyhow!("Could not lock the profile: {e}")
            }
        })?;
        let db = Connection::open(data.join("strata.sqlite3"))?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY, project TEXT NOT NULL, revision INTEGER NOT NULL,
 active INTEGER NOT NULL,updated INTEGER NOT NULL,summary TEXT NOT NULL,state TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS ownership ON runs(project) WHERE active=1;
 CREATE INDEX IF NOT EXISTS recent ON runs(active DESC,updated DESC,id DESC);
 CREATE TABLE IF NOT EXISTS notes(project TEXT PRIMARY KEY,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS window_request(id INTEGER PRIMARY KEY);
 DELETE FROM window_request;
 CREATE TABLE IF NOT EXISTS calls(id INTEGER PRIMARY KEY,run INTEGER REFERENCES runs(id),revision INTEGER,
 provider TEXT,model TEXT,role TEXT,input INTEGER DEFAULT 0,output INTEGER DEFAULT 0,prompt TEXT,answer TEXT);
 CREATE INDEX IF NOT EXISTS usage ON calls(provider,model);
 CREATE INDEX IF NOT EXISTS run_calls ON calls(run,id) WHERE run IS NOT NULL;
 CREATE TABLE IF NOT EXISTS agent_access(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS tool_events(call INTEGER PRIMARY KEY REFERENCES calls(id) ON DELETE CASCADE,activity TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS agent_turns(
    call INTEGER PRIMARY KEY REFERENCES calls(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,effort TEXT NOT NULL,item INTEGER,senior INTEGER NOT NULL,
    request TEXT NOT NULL,reply TEXT,ended INTEGER);
 CREATE TABLE IF NOT EXISTS payments(call INTEGER PRIMARY KEY REFERENCES calls(id),usd REAL NOT NULL CHECK(usd>=0));
 CREATE INDEX IF NOT EXISTS paid_run ON calls(run) WHERE provider='openrouter';
 CREATE INDEX IF NOT EXISTS handoff ON calls(run,revision) WHERE prompt IS NOT NULL;
 CREATE TABLE IF NOT EXISTS patches(run INTEGER REFERENCES runs(id),item INTEGER,edits TEXT,PRIMARY KEY(run,item));")?;
        if !db
            .prepare("SELECT 1 FROM pragma_table_info('calls') WHERE name='cached_input'")?
            .exists([])?
        {
            db.execute("ALTER TABLE calls ADD COLUMN cached_input INTEGER", [])?;
        }
        chats::initialize(&db)?;
        let ids = db
            .prepare("SELECT id FROM runs WHERE active=1")?
            .query_map([], |r| r.get(0))?
            .collect::<Result<Vec<i64>, _>>()?;
        for id in ids {
            let mut r = read(&db, id)?;
            r.block(
                "Interrupted. Review the last worktree and resume to continue from saved edits.",
            );
            save(&db, &mut r)?;
        }
        schedule::initialize(&db)?;
        db.execute(
            "UPDATE calls SET prompt=NULL,answer=NULL WHERE prompt IS NOT NULL",
            [],
        )?;
        Ok(Arc::new(Self {
            router: router::Router::default(),
            db: Mutex::new(db),
            data: data.into(),
            _lock: lock,
            queue,
        }))
    }
    pub fn take_window_request(&self) -> Result<bool> {
        self.with(|c| {
            if !c.prepare("SELECT 1 FROM window_request")?.exists([])? {
                return Ok(false);
            }
            Ok(c.execute("DELETE FROM window_request", [])? > 0)
        })
    }
    fn with<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let c = self
            .db
            .lock()
            .map_err(|_| anyhow!("Database unavailable."))?;
        f(&c)
    }
    pub fn start(&self, mut config: Config, paid_confirmed: bool) -> Result<i64> {
        config.scheduled = false;
        self.start_run(config, paid_confirmed, None)
    }
    pub fn start_scheduled(&self, config: Config, job: i64) -> Result<i64> {
        ensure!(
            config.scheduled && config.provider == "codex" && !config.paid(),
            "Scheduled coding requires a subscription team."
        );
        self.start_run(config, false, Some(job))
    }
    fn start_run(&self, mut config: Config, paid_confirmed: bool, job: Option<i64>) -> Result<i64> {
        let items = config.validate()?;
        ensure!(
            !config.linked() || paid_confirmed,
            "Review linked CLI usage and billing first."
        );
        let requested_workers = crate::team::requested(&config.task)?;
        crate::engine::check_capacity(config.budget, crate::engine::initial_capacity(&config)?)?;
        let paid_epoch = if config.paid() {
            self.router.authorize(
                paid_confirmed,
                config.paid_limit_cents.unwrap_or_default(),
                0.,
            )?
        } else {
            0
        };
        self.with(|c| {
            if job.is_some() && c.prepare("SELECT 1 FROM runs WHERE active=1")?.exists([])? {
                return Err(schedule::Busy.into());
            }
            ensure!(
                !c.prepare("SELECT 1 FROM runs WHERE project=? AND active=1")?
                    .exists([&config.project])?,
                "This project already has an active run. Add instructions there."
            );
            if let Some(id) = config.chat {
                chats::check_project(c, id, &config.project)?;
            }
            Ok(())
        })?;
        let base = external(workspace::pin(&config.project, &self.data))?;
        let id = self.with(|c| {
            let tx = c.unchecked_transaction()?;
            if job.is_some() && tx.prepare("SELECT 1 FROM runs WHERE active=1")?.exists([])? {return Err(schedule::Busy.into());}
            let busy = tx
                .prepare("SELECT 1 FROM runs WHERE project=? AND active=1")?
                .exists([&config.project])?;
            ensure!(
                !busy,
                "This project already has an active run. Add instructions there."
            );
            let knowledge = notes(&tx, &config.project)?;
            if let Some(id) = config.chat {
                // A chat can be removed while the workspace snapshot is prepared.
                chats::check_project(&tx, id, &config.project)?;
            } else {
                config.chat = Some(chats::main_chat(&tx, &config.project)?);
            }
            tx.execute(
                "INSERT INTO runs(project,revision,active,updated,summary,state)
                 VALUES(?,1,1,0,'{}','{}')",
                [&config.project],
            )?;
            let id = tx.last_insert_rowid();
            let mut r = Run {
                id,
                config,
                base,
                revision: 1,
                paid_epoch,
                status: "queued".into(),
                used: 0,
                updated: 0,
                specialist_target: requested_workers.unwrap_or_default().saturating_sub(items.len()),
                items,
                instructions: vec![],
                tree: String::new(),
                diff: String::new(),
                error: String::new(),
                events: vec![],
                knowledge,
                requested_workers,
                specialists:vec![],
                planned: false,
                checks_failed: false,
                dispute: None,
                order: vec![],
            };
            r.log(format!(
                "Queued {} distinct items from {}.",
                r.items.len(),
                short(&r.base, 10)
            ));
            save(&tx, &mut r)?;
            if let Some(job)=job {
                ensure!(tx.execute("UPDATE schedule_jobs SET run=?,pending=0 WHERE id=? AND status='running' AND pending=1 AND task IS NOT NULL AND run IS NULL AND after_message IS NULL",params![id,job])?==1,"Schedule was cancelled before launch.");
            }
            tx.commit()?;
            Ok(id)
        })?;
        self.queue.send((id, 1))?;
        Ok(id)
    }
    pub fn agent_access(&self, enabled: Option<bool>) -> Result<bool> {
        self.with(|c| {
            if let Some(value)=enabled {
                c.execute("INSERT INTO agent_access VALUES(1,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled",[value])?;
            }
            Ok(c.query_row("SELECT coalesce((SELECT enabled FROM agent_access WHERE id=1),1)",[],|r|r.get(0))?)
        })
    }
    pub fn get(&self, id: i64) -> Result<Run> {
        self.with(|c| read(c, id))
    }
    pub fn snapshot(&self) -> Result<Value> {
        let providers = providers::catalog();
        let router = self.router.status()?;
        self.with(|c| {
            let mut runs = vec![];
            let mut stmt = c.prepare(
                "SELECT summary FROM runs ORDER BY active DESC,updated DESC,id DESC LIMIT 100",
            )?;
            for row in stmt.query_map([], |row| row.get::<_, String>(0))? {
                runs.push(serde_json::from_str::<Value>(&row?)?);
            }
            let mut totals = c.prepare(
                "SELECT provider,model,count(*),sum(input),sum(output),coalesce(sum(p.usd),0),
                 sum(CASE WHEN provider='openrouter' AND p.usd IS NULL THEN 1 ELSE 0 END),
                 sum(cached_input),sum(input-cached_input),count(cached_input),
                 count(*) FILTER (WHERE input>0 AND output>0)
                 FROM calls LEFT JOIN payments p ON p.call=calls.id
                 GROUP BY provider,model ORDER BY count(*) DESC,provider,model LIMIT 100",
            )?;
            let usage = totals
                .query_map([], |r| {
                    Ok(json!({
                        "provider": r.get::<_,String>(0)?,
                        "model": r.get::<_,String>(1)?,
                        "calls": r.get::<_,u64>(2)?,
                        "input": r.get::<_,u64>(3)?,
                        "output": r.get::<_,u64>(4)?,
                        "cost_usd": r.get::<_,f64>(5)?,
                        "unknown_costs":r.get::<_,usize>(6)?,
                        "cached":r.get::<_,Option<u64>>(7)?,
                        "fresh":r.get::<_,Option<u64>>(8)?,
                        "measured":r.get::<_,usize>(9)?,
                        "token_calls":r.get::<_,usize>(10)?
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let (spaces,chats) = chats::tree(c)?;
            Ok(json!({"runs":runs,"spaces":spaces,"chats":chats,"providers":providers,"usage":usage,"router":router}))
        })
    }
    pub fn detail(&self, id: i64) -> Result<Value> {
        self.with(|c| {
            let r = read(c, id)?;
            let mut obj = serde_json::to_value(&r)?;
            let (usd, unknown) = expenses(c, id)?;
            obj["cost_usd"] = json!(usd);
            obj["unknown_costs"] = json!(unknown);
            obj["usage"] = Value::Array(run_usage(c, id)?);
            obj["minimum_total"] = json!(crate::engine::minimum_total(&r));
            obj.as_object_mut()
                .unwrap()
                .extend(r.summary().as_object().unwrap().clone());
            obj["pending"] = c
                .query_row(
                    "SELECT id,prompt FROM calls WHERE run=? AND revision=?
                 AND prompt IS NOT NULL AND answer IS NULL",
                    params![id, r.revision],
                    |row| Ok(json!({"call":row.get::<_,i64>(0)?,"prompt":row.get::<_,String>(1)?})),
                )
                .optional()?
                .unwrap_or_default();
            Ok(obj)
        })
    }
    pub fn notes(&self, path: &str, text: Option<String>) -> Result<String> {
        let project = external(workspace::root(path))?;
        self.with(|c| {
            if let Some(t)=text {
                ensure!(t.chars().count()<=4000,"Notes exceed 4,000 characters.");
                c.execute(
                    "INSERT INTO notes VALUES(?,?) ON CONFLICT(project) DO UPDATE SET body=excluded.body",
                    params![project,t],
                )?;
            }
            notes(c,&project)
        })
    }
    pub fn current(&self, id: i64, rev: usize) -> bool {
        self.with(|c| {
            Ok(
                c.prepare("SELECT 1 FROM runs WHERE id=? AND revision=? AND active=1")?
                    .exists(params![id, rev])?,
            )
        })
        .unwrap_or(false)
    }
    pub fn update<T>(
        &self,
        id: i64,
        rev: usize,
        f: impl FnOnce(&mut Run, &Connection) -> Result<T>,
    ) -> Result<T> {
        self.with(|c| {
            let tx = c.unchecked_transaction()?;
            let mut r = read(&tx, id)?;
            ensure!(
                r.revision == rev && r.active(),
                "Run superseded or stopped."
            );
            let value = f(&mut r, &tx)?;
            save(&tx, &mut r)?;
            tx.commit()?;
            Ok(value)
        })
    }
    pub fn change(&self, id: i64, action: Action, paid_confirmed: bool) -> Result<()> {
        let rev = self.with(|c| {
            let tx = c.unchecked_transaction()?;
            let mut r = read(&tx, id)?;
            tx.execute(
                "UPDATE calls SET prompt=NULL,answer=NULL WHERE run=? AND prompt IS NOT NULL",
                [id],
            )?;
            let stopping = matches!(action, Action::Cancel);
            if !stopping && let Some(chat) = r.config.chat {
                ensure!(!tx.prepare("SELECT 1 FROM chats WHERE id=? AND status='deleted'")?.exists([chat])?,
                    "This chat was deleted. Its run history is read-only. Start a new chat to continue.");
            }
            let steering=matches!(action, Action::Steer(_));
            let steering_active = steering && r.active();
            match action {
                Action::Cancel => {
                    ensure!(r.active(), "Already stopped.");
                    r.status = "cancelled".into();
                    r.log("Cancelled. Prior reservations still count.");
                    for i in &mut r.items {
                        if i.status != "complete" {
                            i.status = "cancelled".into();
                        }
                    }
                }
                Action::Steer(text) => {
                    ensure!(
                        bounded(&text, 2000) && r.instructions.len() < 20,
                        "Enter up to 2,000 characters. Each run supports 20 additions."
                    );
                    ensure!(
                        !r.instructions.contains(&text),
                        "Instruction already saved."
                    );
                    if let Some(n)=crate::team::requested(&text)?{
                    r.config.check_team(n)?;
                    r.config.limit=n;
                    r.requested_workers=Some(n);
                }
                r.specialists.clear();
                r.instructions.push(text);
                    r.dispute=None;
                    // Preserve successful work. A blocked test needs a fresh implementation
                    // because its failing edits cannot pass the pre-review checks.
                    if r.checks_failed {
                        r.order.clear();
                        r.diff.clear();
                        r.planned = false;
                        r.checks_failed = false;
                        tx.execute("DELETE FROM patches WHERE run=?", [id])?;
                        for i in &mut r.items {
                            *i = Item::new(i.id, i.text.clone());
                        }
                    }
                    r.specialist_target=r.requested_workers.unwrap_or_default().saturating_sub(r.items.iter().filter(|i|!i.accepted).count());
                    r.log("Added instruction. Reviewing all requirements again.");
                }
                Action::Resume(budget) => {
                    ensure!(
                        matches!(r.status.as_str(), "blocked" | "cancelled")
                            && (r.used + 1..=200).contains(&budget),
                        "Choose a budget above usage and at most 200."
                    );
                    r.config.budget = budget;
                    r.log("Resuming saved edits. Prior calls still count.");
                }
            }
            if !stopping {
                ensure!(!r.config.linked() || paid_confirmed, "Review linked CLI usage and billing first.");
                if r.config.paid() {
                    r.config.payment_settings()?;
                    let (spent, unknown) = expenses(&tx, id)?;
                    ensure!(
                        unknown == 0 || (steering_active && unknown == 1),
                        "A paid charge is unconfirmed. Check activity and start a new run."
                    );
                    if unknown > 0 {
                        r.log("Instruction saved. Waiting for the previous call's cost before continuing.");
                    }
                    r.paid_epoch = self.router.authorize(
                        paid_confirmed,
                        r.config.paid_limit_cents.unwrap_or_default(),
                        spent,
                    )?;
                }
                let busy = tx
                    .prepare("SELECT 1 FROM runs WHERE project=? AND active=1 AND id<>?")?
                    .exists(params![r.config.project, id])?;
                ensure!(!busy, "Project already active.");
                for item in &mut r.items {
                    item.status = if item.accepted { "verifying" } else { "queued" }.into();
                    item.evidence.clear();
                }
                r.status = "queued".into();
                if (r.config.worker_model.is_some() || steering) && r.items.iter().any(|i| !i.accepted) {
                    r.planned = false;
                }
                if !steering {
                    crate::engine::check_capacity(r.config.budget,crate::engine::minimum_total(&r))?;
                }
                r.error.clear();
                r.tree.clear();
                r.revision += 1;
            }
            save(&tx, &mut r)?;
            tx.commit()?;
            Ok(r.active().then_some(r.revision))
        })?;
        if let Some(v) = rev {
            self.queue.send((id, v))?;
        }
        Ok(())
    }
    #[cfg(test)]
    pub fn reserve(
        &self,
        id: i64,
        rev: usize,
        role: &str,
        route: (&str, &str),
        prompt: &str,
    ) -> Result<i64> {
        self.reserve_turn(
            id,
            rev,
            Dispatch {
                role,
                followup: false,
                effort: "high",
                worker: None,
            },
            route,
            prompt,
        )
    }
    pub fn reserve_turn(
        &self,
        id: i64,
        rev: usize,
        dispatch: Dispatch<'_>,
        (provider, model): (&str, &str),
        prompt: &str,
    ) -> Result<i64> {
        let Dispatch {
            role,
            followup,
            effort,
            worker,
        } = dispatch;
        self.update(id, rev, |r, c| {
            if followup {
                ensure!(
                    crate::engine::minimum_total(r) < r.config.budget,
                    "No spare call for a tool follow-up."
                );
            }
            ensure!(
                r.config.allows_route(&dispatch, (provider, model)),
                "Unapproved provider route for this role."
            );
            if provider == "openrouter" {
                ensure!(
                    expenses(c, id)?.1 == 0,
                    "An earlier charge is unconfirmed. Check provider activity."
                );
            }
            ensure!(
                r.used < r.config.budget,
                "Call budget reached. Review usage before increasing it."
            );
            c.execute(
                "INSERT INTO calls(run,revision,provider,model,role,prompt) VALUES(?,?,?,?,?,?)",
                params![
                    id,
                    rev,
                    provider,
                    model,
                    role,
                    r.config.manual().then_some(prompt)
                ],
            )?;
            let call = c.last_insert_rowid();
            c.execute(
                "INSERT INTO agent_turns(call,at,effort,item,senior,request) VALUES(?,?,?,?,?,?)",
                params![
                    call,
                    now(),
                    effort,
                    worker.map(|w| w.0),
                    worker.is_some_and(|w| w.1) || role == "Senior repair",
                    prompt
                ],
            )?;
            r.used += 1;
            r.log(format!(
                "{} · {} · {} · call {}/{}",
                role, provider, model, r.used, r.config.budget
            ));
            Ok(call)
        })
    }
    pub fn spent(&self, id: i64) -> Result<f64> {
        let (spent, unknown) = self.with(|c| expenses(c, id))?;
        ensure!(
            unknown == 0,
            "An earlier charge is unconfirmed. Check provider activity."
        );
        Ok(spent)
    }
    pub fn record_cost(&self, call: i64, cost: f64) -> Result<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO payments(call,usd) VALUES(?,?)",
                params![call, cost],
            )?;
            Ok(())
        })
    }
    pub fn finish(&self, call: i64, input: u64, output: u64, cached: Option<u64>) -> Result<()> {
        self.finish_call(call, input, output, cached, None, &[])
    }
    pub fn finish_call(
        &self,
        call: i64,
        input: u64,
        output: u64,
        cached: Option<u64>,
        reply: Option<&str>,
        activity: &[String],
    ) -> Result<()> {
        self.with(|c| {
            let tx=c.unchecked_transaction()?;
            tx.execute(
                "UPDATE calls SET input=?,output=?,cached_input=?,prompt=NULL,answer=NULL WHERE id=?",
                params![input, output,cached, call],
            )?;
            if let Some(text)=reply {
                if !activity.is_empty(){
                    tx.execute("INSERT INTO tool_events VALUES(?,?)",params![call,activity.join("\n")])?;
                }
                ensure!(tx.execute("UPDATE agent_turns SET reply=?,ended=? WHERE call=? AND ended IS NULL",params![text,now(),call])?==1,"Agent turn no longer open.");
            }
            tx.commit()?;
            Ok(())
        })
    }
    pub fn respond(&self, id: i64, call: i64, text: &str) -> Result<()> {
        ensure!(
            bounded(text, 120000),
            "Enter a response up to 120,000 characters."
        );
        self.with(|c| {
            let changed = c.execute(
                "UPDATE calls SET answer=? WHERE id=? AND run=? AND prompt IS NOT NULL
                 AND answer IS NULL AND EXISTS(
                    SELECT 1 FROM runs WHERE runs.id=calls.run
                    AND active=1 AND runs.revision=calls.revision
                 )",
                params![text, call, id],
            )?;
            ensure!(changed == 1, "Request no longer open.");
            Ok(())
        })
    }
    pub fn answer(&self, call: i64) -> Result<Option<String>> {
        self.with(|c| Ok(c.query_row("SELECT answer FROM calls WHERE id=?", [call], |r| r.get(0))?))
    }
    pub fn patches(&self, r: &Run) -> Result<Vec<workspace::Edit>> {
        self.with(|c| {
            let mut out = vec![];
            for id in &r.order {
                let body: String = c.query_row(
                    "SELECT edits FROM patches WHERE run=? AND item=?",
                    params![r.id, id],
                    |row| row.get(0),
                )?;
                out.extend(serde_json::from_str::<Vec<workspace::Edit>>(&body)?);
            }
            Ok(out)
        })
    }
}
pub enum Action {
    Cancel,
    Steer(String),
    Resume(usize),
}

#[cfg(test)]
mod usage_tests {
    use super::*;

    #[test]
    fn run_usage_separates_roles_runs_and_unknown_cache_counts() -> Result<()> {
        let data = tempfile::tempdir()?;
        let (tx, _rx) = mpsc::channel();
        let db = Store::open(data.path(), tx)?;
        db.with(|c| {
            c.execute_batch(
                "INSERT INTO runs VALUES (1,'a',2,0,1,'{}','{}'),(2,'b',1,0,1,'{}','{}');
                 INSERT INTO calls(run,revision,provider,model,role,input,output,cached_input) VALUES
                 (1,1,'codex','sol','Orchestrator',20,4,NULL),
                 (1,1,'codex','sol','Item 1 · medium',100,9,25),
                 (1,2,'codex','sol','Item 2 · high',40,5,NULL),
                 (1,2,'codex','astra','Item 3 · high',80,8,0),
                 (1,2,'codex','astra','Independent review',0,0,NULL),
                 (2,1,'codex','sol','Item 1 · high',900,33,70),
                 (NULL,0,'codex','sol','Chat',600,20,50);",
            )?;
            let rows = run_usage(c, 1)?;
            assert_eq!(rows.len(), 4);
            assert_eq!(rows[0]["role"], "Orchestrator");
            assert_eq!(rows[0]["measured"], 0);
            assert!(rows[0]["cached"].is_null() && rows[0]["fresh"].is_null());
            assert_eq!(rows[1], json!({"provider":"codex","model":"sol","role":"Worker",
                "calls":2,"input":140,"output":14,"measured":1,"cached":25,"fresh":75,"reported":2}));
            assert_eq!(rows[2]["cached"], 0);
            assert_eq!(rows[2]["fresh"], 80);
            assert_eq!(rows[3]["reported"], 0);
            assert_eq!(run_usage(c, 2)?[0]["input"], 900);
            assert!(run_usage(c, 3)?.is_empty());
            Ok(())
        })
    }
}
