//! A claim advances the clock in the same transaction as the history entry.
//! Generation happens outside that transaction and is never replayed on restart.
use super::*;
use chrono::{Datelike, Local, NaiveTime, TimeDelta, TimeZone, Timelike};

/// Capacity changed after claim, before any provider work was started.
#[derive(Debug)]
pub struct Busy;

impl std::fmt::Display for Busy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Waiting for a free worker.")
    }
}
impl std::error::Error for Busy {}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Task {
    pub id: Option<i64>,
    pub updated: Option<i64>,
    pub chat: i64,
    pub title: String,
    pub prompt: String,
    pub model: String,
    pub kind: String,
    pub cadence: String,
    pub next: i64,
    pub enabled: bool,
    #[serde(default)]
    pub new_input_only: bool,
    pub test: Option<String>,
    pub effort: Option<String>,
    #[serde(skip_serializing)]
    pub draft: Option<(i64, i64)>,
}

pub(super) fn initialize(c: &Connection) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    tx.execute_batch("
        CREATE TABLE IF NOT EXISTS schedules(
          id INTEGER PRIMARY KEY AUTOINCREMENT, chat INTEGER NOT NULL REFERENCES chats(id),
          title TEXT NOT NULL, prompt TEXT NOT NULL, model TEXT NOT NULL, kind TEXT NOT NULL,
          cadence TEXT NOT NULL, next INTEGER NOT NULL, enabled INTEGER NOT NULL,
          updated INTEGER NOT NULL, wall INTEGER NOT NULL, manual INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS schedules_due ON schedules(enabled,next);
        CREATE TABLE IF NOT EXISTS schedule_jobs(
          id INTEGER PRIMARY KEY, task INTEGER REFERENCES schedules(id) ON DELETE SET NULL,
          chat INTEGER NOT NULL REFERENCES chats(id), at INTEGER NOT NULL,
          status TEXT NOT NULL, result TEXT NOT NULL DEFAULT '', run INTEGER REFERENCES runs(id),
          after_message INTEGER);
        CREATE INDEX IF NOT EXISTS schedule_recent ON schedule_jobs(task,id DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS schedule_active ON schedule_jobs(status) WHERE status='running';")?;
    if !tx
        .prepare("SELECT 1 FROM pragma_table_info('schedules') WHERE name='test'")?
        .exists([])?
    {
        tx.execute(
            "ALTER TABLE schedules ADD COLUMN test TEXT NOT NULL DEFAULT 'git'",
            [],
        )?;
    }
    if !tx
        .prepare("SELECT 1 FROM pragma_table_info('schedules') WHERE name='effort'")?
        .exists([])?
    {
        tx.execute(
            "ALTER TABLE schedules ADD COLUMN effort TEXT NOT NULL DEFAULT 'medium'",
            [],
        )?;
    }
    // NULL means run on every occurrence. -1 forces the first run after save.
    if !tx
        .prepare("SELECT 1 FROM pragma_table_info('schedules') WHERE name='input_mark'")?
        .exists([])?
    {
        tx.execute("ALTER TABLE schedules ADD COLUMN input_mark INTEGER", [])?;
    }
    if !tx
        .prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name='automated'")?
        .exists([])?
    {
        tx.execute(
            "ALTER TABLE messages ADD COLUMN automated INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    // Legacy claims were bound after dispatch and cannot safely be retried.
    if !tx
        .prepare("SELECT 1 FROM pragma_table_info('schedule_jobs') WHERE name='pending'")?
        .exists([])?
    {
        tx.execute(
            "ALTER TABLE schedule_jobs ADD COLUMN pending INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    restore_unbound(&tx, None)?;
    // A provider reply or a completed run may already have landed before shutdown.
    settle(&tx)?;
    tx.execute_batch("
        UPDATE schedule_jobs SET status='interrupted', result='Interrupted before completion. Review the chat or run before trying again.'
          WHERE status='running';
        DELETE FROM schedule_jobs WHERE task IS NULL;")?;
    tx.commit()?;
    Ok(())
}

// Call inside a transaction. Only new claims with no durable run or user
// message can prove they never reached a worker. Preserve the advanced clock.
fn restore_unbound(c: &Connection, job: Option<i64>) -> Result<()> {
    let unbound = c
        .query_row(
            "SELECT id,task FROM schedule_jobs WHERE status='running' AND pending=1
         AND run IS NULL AND after_message IS NULL AND (?1 IS NULL OR id=?1)",
            [job],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?)),
        )
        .optional()?;
    if let Some((id, task)) = unbound {
        c.execute(
            "UPDATE schedules SET manual=1,updated=max(updated+1,unixepoch()) WHERE id=?",
            [task],
        )?;
        c.execute("DELETE FROM schedule_jobs WHERE id=?", [id])?;
    }
    Ok(())
}

fn cancel_unbound(c: &Connection, id: i64) -> Result<()> {
    c.execute(
        "UPDATE schedule_jobs SET pending=0,status='cancelled',result='Paused before dispatch.'
         WHERE task=? AND status='running' AND pending=1 AND run IS NULL AND after_message IS NULL",
        [id],
    )?;
    Ok(())
}

fn local(seconds: i64) -> Result<chrono::DateTime<Local>> {
    ensure!(
        (1..=4_102_444_800).contains(&seconds),
        "Choose a valid local date before 2100."
    );
    Local
        .timestamp_opt(seconds, 0)
        .single()
        .ok_or_else(|| anyhow!("Invalid local date."))
}

// Skip missed slots in one pass. Calendar schedules keep the original wall
// clock time through daylight-saving changes, even after a skipped hour.
fn following(cadence: &str, due: i64, wall: u32, at: i64) -> Result<i64> {
    if cadence == "hourly" {
        return Ok(due + ((at - due).max(0) / 3600 + 1) * 3600);
    }
    let previous = local(due)?.date_naive();
    let mut day = local(at)?.date_naive().max(previous);
    let time = NaiveTime::from_num_seconds_from_midnight_opt(wall, 0)
        .ok_or_else(|| anyhow!("Invalid schedule time."))?;
    for _ in 0..=8 {
        let matches = match cadence {
            "daily" => true,
            "weekly" => day.weekday() == previous.weekday(),
            "weekdays" => day.weekday().num_days_from_monday() < 5,
            _ => false,
        };
        if matches && day > previous {
            let first = day.and_time(time);
            // On spring-forward days pick the first valid minute. In a fall
            // overlap choose only the first occurrence of a local time.
            for offset in 0..=180 {
                let candidate = first + TimeDelta::minutes(offset);
                if let Some(next) = Local.from_local_datetime(&candidate).earliest() {
                    if next.timestamp() > at {
                        return Ok(next.timestamp());
                    }
                    break;
                }
            }
        }
        day = day
            .succ_opt()
            .ok_or_else(|| anyhow!("Schedule date out of range."))?;
    }
    Err(anyhow!(
        "Could not resolve the next local time. Edit the schedule."
    ))
}

fn coding_config(c: &Connection, t: &Task) -> Result<Config> {
    let (project, raw): (String, String) = c
        .query_row(
            "SELECT s.path,s.settings FROM spaces s JOIN chats h ON s.id=h.space
             WHERE h.id=? AND s.path<>''",
            [t.chat],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| anyhow!("Coding tasks require a project chat."))?;
    let settings: Value = serde_json::from_str(&raw)?;
    ensure!(
        settings["provider"] == "codex"
            && settings["worker_model"].is_null()
            && settings["paid_advisor"].is_null()
            && ["model", "advisor", "agent"]
                .iter()
                .all(|key| !settings[*key]
                    .as_str()
                    .unwrap_or_default()
                    .starts_with("acp:")),
        "Choose a subscription-only Codex team in project settings before scheduling code."
    );
    Ok(Config {
        project,
        task: t.prompt.clone(),
        provider: "codex".into(),
        model: serde_json::from_value(settings["model"].clone())?,
        advisor: serde_json::from_value(settings["advisor"].clone())?,
        agent: serde_json::from_value(settings["agent"].clone())?,
        limit: serde_json::from_value(settings["limit"].clone())?,
        budget: serde_json::from_value(settings["budget"].clone())?,
        chat: Some(t.chat),
        test: t.test.clone().unwrap_or_else(|| "git".into()),
        confirmed: true,
        scheduled: true,
        tools: true,
        worker_model: None,
        paid_advisor: None,
        paid_limit_cents: None,
    })
}

fn task(row: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
    Ok(Task {
        id: Some(row.get("id")?),
        updated: Some(row.get("updated")?),
        chat: row.get("chat")?,
        title: row.get("title")?,
        prompt: row.get("prompt")?,
        model: row.get("model")?,
        kind: row.get("kind")?,
        cadence: row.get("cadence")?,
        next: row.get("next")?,
        enabled: row.get("enabled")?,
        new_input_only: row.get::<_, Option<i64>>("input_mark")?.is_some(),
        test: row.get("test")?,
        effort: row.get("effort")?,
        draft: None,
    })
}

// A running occurrence retains its own chat and run references even if the
// user edits the next occurrence or removes the schedule in the meantime.
fn settle(c: &Connection) -> Result<()> {
    let active = c
        .query_row(
            "SELECT id,chat,run,after_message FROM schedule_jobs WHERE status='running'",
            [],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, Option<i64>>(2)?,
                    r.get::<_, Option<i64>>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((job, chat, run, after)) = active else {
        return Ok(());
    };
    let (status, result) = if let Some(id) = run {
        let r = read(c, id)?;
        if r.active() {
            return Ok(());
        }
        match r.status.as_str() {
            "complete" => (
                "complete",
                format!("Run #{id} completed. Review the isolated changes."),
            ),
            "cancelled" => ("cancelled", format!("Run #{id} was stopped.")),
            _ if r.error.starts_with("Interrupted.") => {
                ("interrupted", format!("Run #{id} · {}", r.error))
            }
            _ => ("failed", format!("Run #{id} · {}", r.error)),
        }
    } else if let Some(cursor) = after {
        let answer: Option<(String, String)> = c
            .query_row(
                "SELECT role,substr(body,1,4000) FROM messages
                 WHERE chat=? AND id>? AND role IN ('assistant','error') ORDER BY id LIMIT 1",
                params![chat, cursor],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((role, text)) = answer else {
            return Ok(());
        };
        (
            if role == "assistant" {
                "complete"
            } else if text.starts_with("Interrupted.") {
                "interrupted"
            } else {
                "failed"
            },
            text,
        )
    } else {
        return Ok(());
    };
    c.execute(
        "UPDATE schedule_jobs SET status=?,result=? WHERE id=?",
        params![status, result, job],
    )?;
    c.execute(
        "DELETE FROM schedule_jobs WHERE id=? AND task IS NULL",
        [job],
    )?;
    Ok(())
}

struct Claim {
    job: i64,
    task: Task,
}

fn claim(c: &Connection, at: i64) -> Result<Option<Claim>> {
    let tx = c.unchecked_transaction()?;
    settle(&tx)?;
    if tx
        .prepare("SELECT 1 FROM schedule_jobs WHERE status='running'")?
        .exists([])?
    {
        tx.commit()?;
        return Ok(None);
    }
    let due = tx
        .query_row(
            "SELECT s.* FROM schedules s JOIN chats h ON h.id=s.chat
         WHERE (s.manual=1 OR (s.enabled=1 AND s.next<=?))
           AND h.status<>'working'
           AND (s.kind<>'chat' OR (SELECT count(*) FROM chats WHERE status='working')<2)
           AND (s.kind<>'code' OR NOT EXISTS (SELECT 1 FROM runs WHERE active=1))
         ORDER BY s.manual DESC,s.next,s.id LIMIT 1",
            [at],
            |r| {
                Ok((
                    task(r)?,
                    r.get::<_, u32>("wall")?,
                    r.get::<_, bool>("manual")?,
                    r.get::<_, Option<i64>>("input_mark")?,
                ))
            },
        )
        .optional()?;
    let Some((t, wall, manual, mark)) = due else {
        tx.commit()?;
        return Ok(None);
    };
    let mut next = t.next;
    let mut enabled = t.enabled;
    if t.cadence == "once" {
        enabled = false
    } else if t.next <= at {
        next = following(&t.cadence, t.next, wall, at)?;
    }
    tx.execute(
        "UPDATE schedules SET next=?,enabled=?,manual=0,updated=max(updated+1,?) WHERE id=?",
        params![next, enabled, at, t.id],
    )?;
    if let Some(mark) = mark {
        let skip = !manual && mark>=0 && tx.prepare(
            "SELECT 1 WHERE
                (SELECT status FROM schedule_jobs WHERE task=?1 ORDER BY id DESC LIMIT 1) IN ('complete','unchanged')
                AND NOT EXISTS (SELECT 1 FROM messages WHERE chat=?2 AND id>?3 AND automated=0 AND role IN ('user','contact'))"
        )?.exists(params![t.id,t.chat,mark])?;
        if skip {
            tx.execute("INSERT INTO schedule_jobs(task,chat,at,status,result) VALUES(?,?,?,'unchanged','No new user message or incoming note. No model call.')",
                params![t.id,t.chat,at])?;
            tx.commit()?;
            return Ok(None);
        }
        // Capture the boundary before dispatch. Notes arriving during work
        // remain eligible, even if this reply completes in the same second.
        tx.execute("UPDATE schedules SET input_mark=coalesce((SELECT max(id) FROM messages WHERE chat=?),0) WHERE id=?",
            params![t.chat,t.id])?;
    }
    tx.execute(
        "INSERT INTO schedule_jobs(task,chat,at,status,pending) VALUES(?,?,?,'running',1)",
        params![t.id, t.chat, at],
    )?;
    let job = tx.last_insert_rowid();
    tx.commit()?;
    Ok(Some(Claim { task: t, job }))
}

impl Store {
    pub fn schedule_save(&self, mut t: Task) -> Result<i64> {
        ensure!(
            bounded(&t.title, 100) && bounded(&t.prompt, 8000),
            "Use a title of up to 100 characters and instructions of up to 8,000 characters."
        );
        ensure!(
            matches!(t.kind.as_str(), "chat" | "code")
                && matches!(
                    t.cadence.as_str(),
                    "once" | "hourly" | "daily" | "weekly" | "weekdays"
                ),
            "Unknown task type or cadence."
        );
        let test = t.test.clone().unwrap_or_else(|| "git".into());
        ensure!(
            !t.new_input_only || (t.kind == "chat" && t.cadence != "once"),
            "Input checks require a recurring chat task."
        );
        let effort = t.effort.clone().unwrap_or_else(|| "medium".into());
        ensure!(
            bounded(&effort, 24) && effort.bytes().all(|c| c.is_ascii_lowercase()),
            "Choose a reasoning effort."
        );
        ensure!(
            test == "git"
                || (t.kind == "code"
                    && matches!(
                        test.as_str(),
                        "node" | "cargo" | "python" | "npm" | "strata"
                    )),
            "Choose a supported project check."
        );
        let date = local(t.next)?;
        let wall = date.time().num_seconds_from_midnight();
        if t.cadence == "weekdays" && date.weekday().num_days_from_monday() >= 5 {
            t.next = following(&t.cadence, t.next, wall, t.next)?;
        }
        self.with(|c| {
            ensure!(
                c.prepare("SELECT 1 FROM chats WHERE id=? AND status<>'deleted'")?.exists([t.chat])?,
                "Select an existing conversation."
            );
            if t.kind == "code" {
                let cfg=coding_config(c,&t)?;
                crate::engine::check_capacity(cfg.budget,crate::engine::initial_capacity(&cfg)?)?;
                t.model = cfg.model;
                let requirements = t.prompt.lines()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .collect::<std::collections::HashSet<_>>();
                ensure!(
                    requirements.len() <= 48,
                    "Coding tasks support up to 48 requirements, one per line."
                );
            }
            ensure!(
                bounded(&t.model, 128)
                    && t.model.starts_with(|ch: char| ch.is_ascii_alphanumeric())
                    && !t.model.contains("..")
                    && t.model.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)),
                "Enter a valid Codex model ID."
            );
            let at = now() as i64;
            let title = t.title.trim();
            let tx=c.unchecked_transaction()?;
            if let Some((chat,draft))=t.draft{
                ensure!(t.id.is_none() && tx.execute("DELETE FROM task_drafts WHERE chat=? AND id=?",params![chat,draft])?==1,"This draft was already saved or dismissed.");
            }
            let id=if let Some(id) = t.id {
                let changed = tx.execute(
                    "UPDATE schedules SET chat=?,title=?,prompt=?,model=?,kind=?,cadence=?,
                     next=?,enabled=?,updated=max(updated+1,?),
                     wall=CASE WHEN next=?7 AND cadence=?6 THEN wall ELSE ?10 END,
                     test=?,effort=?,manual=CASE WHEN enabled=1 AND ?8=0 THEN 0 ELSE manual END
                     WHERE id=? AND updated=?",
                    params![t.chat, title, t.prompt, t.model, t.kind, t.cadence,
                            t.next, t.enabled, at, wall, test, effort, id, t.updated],
                )?;
                ensure!(changed == 1, "This task changed or was deleted. Reopen it before editing.");
                if !t.enabled {
                    cancel_unbound(&tx, id)?;
                }
                id
            } else {
                c.execute(
                    "INSERT INTO schedules(chat,title,prompt,model,kind,cadence,next,enabled,updated,wall,test,effort)
                     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    params![t.chat, title, t.prompt, t.model, t.kind, t.cadence,
                            t.next, t.enabled, at, wall, test, effort],
                )?;
                c.last_insert_rowid()
            };
            tx.execute("UPDATE schedules SET input_mark=? WHERE id=?", params![t.new_input_only.then_some(-1i64),id])?;
            tx.commit()?;
            Ok(id)
        })
    }
    pub fn schedule_list(&self) -> Result<Value> {
        self.with(|c| {
            let mut q = c.prepare(
                "SELECT s.*,j.status,j.at,substr(j.result,1,240) AS preview,
                 CASE WHEN (s.manual=1 OR (s.enabled=1 AND s.next<=unixepoch()))
                           AND j.status IS NOT 'running' THEN
                    CASE
                      WHEN EXISTS(SELECT 1 FROM schedule_jobs WHERE status='running')
                        THEN 'Waiting for another scheduled task to finish.'
                      WHEN h.status='working' THEN 'Waiting for this conversation to finish.'
                      WHEN s.kind='chat' AND (SELECT count(*) FROM chats WHERE status='working')>=2
                        THEN 'Waiting for a free chat slot.'
                      WHEN s.kind='code' AND EXISTS(SELECT 1 FROM runs WHERE active=1)
                        THEN 'Waiting for active coding runs to finish. Check for manual prompts.'
                      ELSE 'Waiting for the next scheduler check.'
                    END
                 END AS waiting
                 FROM schedules s JOIN chats h ON h.id=s.chat
                 LEFT JOIN schedule_jobs j ON j.id=(
                     SELECT id FROM schedule_jobs WHERE task=s.id ORDER BY id DESC LIMIT 1)
                 ORDER BY s.enabled DESC,s.next,s.id",
            )?;
            let mut items = vec![];
            let mut rows = q.query([])?;
            while let Some(row) = rows.next()? {
                let mut v = serde_json::to_value(task(row)?)?;
                v["waiting"] = json!(row.get::<_, Option<String>>("waiting")?);
                v["last_status"] = if !v["waiting"].is_null() {
                    json!("queued")
                } else {
                    json!(row.get::<_, Option<String>>("status")?)
                };
                v["last_at"] = json!(row.get::<_, Option<i64>>("at")?);
                v["last_result"] = json!(row.get::<_, Option<String>>("preview")?);
                items.push(v);
            }
            Ok(Value::Array(items))
        })
    }
    pub fn schedule_history(&self, id: i64) -> Result<Value> {
        self.with(|c| {
            let mut q = c.prepare(
                "SELECT at,status,result,run FROM schedule_jobs
                 WHERE task=? ORDER BY id DESC LIMIT 100",
            )?;
            let history = q
                .query_map([id], |row| {
                    Ok(json!({
                        "at": row.get::<_,i64>(0)?,
                        "status": row.get::<_,String>(1)?,
                        "result": row.get::<_,String>(2)?,
                        "run": row.get::<_,Option<i64>>(3)?
                    }))
                })?
                .collect::<rusqlite::Result<_>>()?;
            Ok(Value::Array(history))
        })
    }
    pub fn schedule_delete(&self, id: i64) -> Result<()> {
        self.with(|c| {
            let tx = c.unchecked_transaction()?;
            tx.execute(
                "DELETE FROM schedule_jobs WHERE task=? AND status<>'running'",
                [id],
            )?;
            ensure!(
                tx.execute("DELETE FROM schedules WHERE id=?", [id])? == 1,
                "Schedule no longer exists."
            );
            tx.commit()?;
            Ok(())
        })
    }
    pub fn schedule_now(&self, id: i64) -> Result<()> {
        self.with(|c| {
            let queued = c.execute(
                "UPDATE schedules SET manual=1,updated=max(updated+1,unixepoch())
                 WHERE id=?1 AND manual=0 AND NOT EXISTS(
                  SELECT 1 FROM schedule_jobs WHERE task=?1 AND status='running')",
                [id],
            )?;
            ensure!(
                queued == 1,
                "Task is already queued, running, or no longer available."
            );
            Ok(())
        })
    }
    pub fn schedule_toggle(&self, id: i64, enabled: bool) -> Result<()> {
        self.with(|c| {
            let tx = c.unchecked_transaction()?;
            let (mut next, cadence, wall): (i64, String, u32) = tx.query_row(
                "SELECT next,cadence,wall FROM schedules WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            let at = now() as i64;
            if enabled && next <= at {
                ensure!(cadence != "once", "Choose a future date or use Run now.");
                next = following(&cadence, next, wall, at)?;
            }
            tx.execute(
                "UPDATE schedules SET next=?,enabled=?,manual=CASE WHEN ?2=0 THEN 0 ELSE manual END,
                 updated=max(updated+1,?) WHERE id=?",
                params![next, enabled, at, id],
            )?;
            if !enabled {
                cancel_unbound(&tx, id)?;
            }
            tx.commit()?;
            Ok(())
        })
    }
    pub fn schedule_running(&self) -> Result<bool> {
        self.with(|c| {
            Ok(c.prepare(
                "SELECT 1 FROM schedule_jobs WHERE status='running'
              UNION ALL SELECT 1 FROM schedules WHERE manual=1 LIMIT 1",
            )?
            .exists([])?)
        })
    }
    pub fn tick(self: &Arc<Self>) -> Result<bool> {
        let at = now() as i64;
        if let Some(Claim { job, task: t }) = self.with(|c| claim(c, at))? {
            let dispatch = if t.kind == "code" {
                self.with(|c| coding_config(c, &t))
                    .and_then(|cfg| self.start_scheduled(cfg, job))
                    .map(|_| ())
            } else {
                self.send_scheduled_chat(
                    t.chat,
                    t.prompt,
                    t.model,
                    t.effort.unwrap_or_else(|| "medium".into()),
                    job,
                )
            };
            if let Err(e) = dispatch {
                self.with(|c| {
                    let tx = c.unchecked_transaction()?;
                    if e.is::<Busy>() {
                        restore_unbound(&tx, Some(job))?;
                    } else {
                        tx.execute(
                            "UPDATE schedule_jobs SET status='failed',pending=0,result=?
                             WHERE id=? AND status='running'",
                            params![short(&e.to_string(), 1000), job],
                        )?;
                    }
                    tx.execute("DELETE FROM schedule_jobs WHERE task IS NULL AND id=? AND status<>'running'", [job])?;
                    tx.commit()?;
                    Ok(())
                })?;
            }
        }
        self.with(|c| {
            Ok(c.prepare(
                "SELECT 1 FROM schedule_jobs WHERE status='running'
                 UNION ALL SELECT 1 FROM schedules WHERE manual=1 OR (enabled=1 AND next<=?) LIMIT 1"
            )?.exists([at])?)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(dir: &Path) -> Result<Arc<Store>> {
        let (tx, _rx) = mpsc::channel();
        Store::open(dir, tx)
    }
    fn sample(chat: i64) -> Task {
        Task {
            id: None,
            updated: None,
            chat,
            title: "Status".into(),
            prompt: "Review the last result".into(),
            model: "gpt-6.2-sol".into(),
            kind: "chat".into(),
            cadence: "once".into(),
            next: now() as i64 + 86400,
            enabled: true,
            new_input_only: false,
            test: None,
            effort: None,
            draft: None,
        }
    }
    #[test]
    fn local_input_check_never_dispatches_for_idle_repeats() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let chat = db.create_chat(None, None, "Daily")?;
        let other = db.create_chat(None, None, "Source")?;
        let mut t = sample(chat);
        t.new_input_only = true;
        assert!(db.schedule_save(t.clone()).is_err());
        t.cadence = "hourly".into();
        let id = db.schedule_save(t.clone())?;
        assert_eq!(db.schedule_list()?[0]["new_input_only"], true);
        let due = |n| db.with(|c| claim(c, t.next + n * 3600i64));
        let finish = |job: i64, status: &str| {
            db.with(|c| {
                c.execute(
                    "UPDATE schedule_jobs SET pending=0,status=? WHERE id=?",
                    params![status, job],
                )?;
                Ok(())
            })
        };
        let first = due(0)?.unwrap();
        db.with(|c|{
            for (role,automatic) in [("user",true),("assistant",false),("receipt",false)] {
                c.execute("INSERT INTO messages(chat,role,body,model,at,automated) VALUES(?,?,'test','test',1,?)",params![chat,role,automatic])?;
            }
            Ok(())
        })?;
        finish(first.job, "complete")?;
        drop(first);
        for n in 1..=2 {
            assert!(due(n)?.is_none());
            assert_eq!(db.schedule_list()?[0]["last_status"], "unchanged");
        }
        assert_eq!(db.snapshot()?["usage"], json!([]));
        db.send_note(other, chat, "Please review")?;
        let incoming = due(3)?.unwrap();
        db.send_note(other, chat, "This arrived during review")?;
        finish(incoming.job, "complete")?;
        finish(due(4)?.unwrap().job, "failed")?;
        finish(due(5)?.unwrap().job, "complete")?;
        assert!(due(6)?.is_none());
        db.schedule_now(id)?;
        finish(due(7)?.unwrap().job, "complete")?;
        assert!(due(8)?.is_none());
        db.with(|c| {
            c.execute(
                "INSERT INTO messages(chat,role,body,model,at) VALUES(?,'user','test','test',1)",
                [chat],
            )?;
            Ok(())
        })?;
        finish(due(9)?.unwrap().job, "complete")?;
        assert!(due(10)?.is_none());
        let mut edited =
            db.with(|c| Ok(c.query_row("SELECT * FROM schedules WHERE id=?", [id], task)?))?;
        edited.prompt = "new request".into();
        db.schedule_save(edited)?;
        assert!(due(11)?.is_some());
        Ok(())
    }
    #[test]
    fn agent_draft_is_consumed_once_and_never_grants_script_access() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let chat = db.create_chat(None, None, "Solo")?;
        let prompt = json!({"schedule":{"title":"Daily","kind":"chat","start":"2090-05-02T09:00",
            "cadence":"daily","prompt":"What's next?","test":"npm"}});
        db.proposal(chat, "gpt-6.2-sol", 0, &prompt.to_string())?;
        assert_eq!(db.schedule_list()?, json!([]));
        let draft = &db.chat_detail(chat)?["tasks"][0];
        let mut task: Task = serde_json::from_value(draft["spec"].clone())?;
        assert!(task.test.is_none());
        task.draft = Some((chat, draft["id"].as_i64().unwrap()));
        db.schedule_save(task.clone())?;
        assert!(db.schedule_save(task).is_err());
        assert_eq!(db.schedule_list()?.as_array().unwrap().len(), 1);
        assert_eq!(db.chat_detail(chat)?["tasks"], json!([]));
        Ok(())
    }
    #[test]
    fn calendar_recurrences_skip_missed_slots_and_keep_wall_time() -> Result<()> {
        let at = |day| {
            Local
                .with_ymd_and_hms(2026, 12, day, 10, 15, 0)
                .earliest()
                .unwrap()
                .timestamp()
        };
        let friday = at(18);
        let wall = 10 * 3600 + 15 * 60;
        assert_eq!(following("daily", friday, wall, friday)?, at(19));
        assert_eq!(following("weekdays", friday, wall, friday)?, at(21));
        assert_eq!(following("weekly", friday, wall, at(24))?, at(25));
        assert_eq!(following("daily", friday, wall, at(28) - 1)?, at(28));
        assert_eq!(
            following("hourly", friday, wall, friday + 4 * 3600 + 20)?,
            friday + 5 * 3600
        );
        Ok(())
    }
    #[test]
    fn optimistic_edits_preserve_queued_work_and_cannot_rearm_a_claim() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let mut t = sample(db.create_chat(None, None, "Edit during claim")?);
        let id = db.schedule_save(t.clone())?;
        t.id = Some(id);
        let revision =
            || -> Result<i64> { Ok(db.schedule_list()?[0]["updated"].as_i64().unwrap()) };
        t.updated = Some(revision()?);
        db.schedule_now(id)?;
        assert!(db.schedule_save(t.clone()).is_err());
        assert!(revision()? > t.updated.unwrap());
        t.updated = Some(revision()?);
        t.prompt = "Edited before dispatch".into();
        db.schedule_save(t.clone())?;
        assert_eq!(db.schedule_list()?[0]["last_status"], "queued");
        assert!(revision()? > t.updated.unwrap());
        t.updated = Some(revision()?);
        let first = db.with(|c| claim(c, now() as i64))?.unwrap();
        assert_eq!(first.task.prompt, t.prompt);
        assert!(db.schedule_save(t.clone()).is_err());
        assert_eq!(db.schedule_list()?[0]["enabled"], false);
        t.updated = Some(revision()?);
        db.schedule_toggle(id, false)?;
        assert!(revision()? > t.updated.unwrap());
        assert_eq!(db.schedule_history(id)?[0]["status"], "cancelled");
        assert!(!db.tick()?);
        Ok(())
    }

    #[test]
    fn retry_only_claims_proven_unbound_after_busy_or_restart() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let id = db.schedule_save(sample(db.create_chat(None, None, "Preflight")?))?;
        db.schedule_now(id)?;
        db.with(|c| {
            let pending = claim(c, now() as i64)?.unwrap();
            let tx = c.unchecked_transaction()?;
            restore_unbound(&tx, Some(pending.job))?;
            tx.commit()?;
            Ok(())
        })?;
        assert_eq!(db.schedule_list()?[0]["last_status"], "queued");
        assert!(db.with(|c| claim(c, now() as i64))?.is_some());
        drop(db);
        let db = open(tmp.path())?;
        assert_eq!(db.schedule_list()?[0]["last_status"], "queued");
        assert_eq!(db.schedule_history(id)?, json!([]));
        db.with(|c| {
            let legacy = claim(c, now() as i64)?.unwrap();
            c.execute(
                "UPDATE schedule_jobs SET pending=0 WHERE id=?",
                [legacy.job],
            )?;
            Ok(())
        })?;
        drop(db);
        let db = open(tmp.path())?;
        assert_eq!(db.schedule_history(id)?[0]["status"], "interrupted");
        assert!(!db.tick()?);
        Ok(())
    }

    #[test]
    fn active_code_in_other_project_allows_independent_chat_to_proceed() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let folder = tmp.path().join("code");
        fs::create_dir(&folder)?;
        let space = db.create_space("Code", folder.to_str().unwrap())?;
        let mut t = sample(db.create_chat(Some(space), None, "Code")?);
        t.kind = "code".into();
        let id = db.schedule_save(t)?;
        db.schedule_now(id)?;
        db.with(|c| {
            c.execute(
                "INSERT INTO runs(project,revision,active,updated,summary,state)
                       VALUES('other',1,1,0,'{}','{}')",
                [],
            )?;
            Ok(())
        })?;
        assert!(db.with(|c| claim(c, now() as i64))?.is_none());
        assert!(
            db.schedule_list()?[0]["waiting"]
                .as_str()
                .unwrap()
                .contains("coding")
        );
        let chat = db.create_chat(None, None, "Independent")?;
        let second = db.schedule_save(sample(chat))?;
        db.schedule_now(second)?;
        let chosen = db.with(|c| claim(c, now() as i64))?.unwrap();
        assert_eq!(chosen.task.chat, chat);
        assert_eq!(db.schedule_history(id)?, json!([]));
        Ok(())
    }

    #[test]
    fn manual_claim_cannot_duplicate_and_restart_does_not_replay() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let id = db.schedule_save(sample(db.create_chat(None, None, "Solo")?))?;
        assert!(!db.tick()?);
        db.schedule_now(id)?;
        assert!(db.schedule_now(id).is_err());
        assert_eq!(db.schedule_list()?[0]["last_status"], "queued");
        let first = db.with(|c| claim(c, now() as i64))?;
        assert!(first.is_some());
        assert!(db.with(|c| claim(c, now() as i64))?.is_none());
        assert!(db.schedule_now(id).is_err());
        assert_eq!(db.schedule_list()?[0]["enabled"], false);
        db.with(|c| {
            c.execute("UPDATE schedule_jobs SET after_message=0", [])?;
            Ok(())
        })?;
        drop(db);
        let db = open(tmp.path())?;
        assert_eq!(db.schedule_history(id)?[0]["status"], "interrupted");
        assert!(!db.tick()?);
        db.schedule_delete(id)?;
        assert_eq!(db.schedule_list()?, json!([]));
        assert_eq!(db.schedule_history(id)?, json!([]));
        Ok(())
    }
    #[test]
    fn catch_up_once_store_the_right_answer_and_preserve_edits() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let chat = db.create_chat(None, None, "Daily")?;
        let at = now() as i64;
        let mut t = sample(chat);
        t.cadence = "hourly".into();
        t.next = at - 9 * 3600;
        let id = db.schedule_save(t.clone())?;
        let claim = db.with(|c| claim(c, at))?.unwrap();
        assert_eq!(db.schedule_list()?[0]["next"], at + 3600);
        t.next = at + 3600;
        t.id = Some(id);
        t.updated = db.schedule_list()?[0]["updated"].as_i64();
        t.prompt = "Updated instructions".into();
        db.schedule_save(t)?;
        db.with(|c|{
            c.execute("UPDATE schedule_jobs SET after_message=0 WHERE id=?",[claim.job])?;
            for text in ["Right answer","Unrelated later reply"]{
                c.execute("INSERT INTO messages(chat,role,body,model,at) VALUES(?,'assistant',?,'test',?)",params![chat,text,at])?;
            }
            Ok(())
        })?;
        assert!(!db.tick()?);
        assert_eq!(db.schedule_history(id)?[0]["result"], "Right answer");
        assert_eq!(db.schedule_list()?[0]["prompt"], "Updated instructions");
        db.schedule_toggle(id, false)?;
        assert_eq!(db.schedule_list()?[0]["enabled"], false);
        db.schedule_toggle(id, true)?;
        assert_eq!(db.schedule_list()?[0]["enabled"], true);
        Ok(())
    }
    #[test]
    fn coding_schedule_rechecks_subscription_route_without_dispatching_paid_work() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let mut t = sample(db.create_chat(None, None, "Solo")?);
        t.kind = "code".into();
        assert!(db.schedule_save(t.clone()).is_err());
        let folder = tmp.path().join("example");
        fs::create_dir(&folder)?;
        let space = db.create_space("Demo", folder.to_str().unwrap())?;
        t.chat = db.with(|c| {
            Ok(c.query_row(
                "SELECT id FROM chats WHERE space=? AND main=1",
                [space],
                |r| r.get(0),
            )?)
        })?;
        let id = db.schedule_save(t.clone())?;
        let cfg = db.with(|c| coding_config(c, &t))?;
        assert!(cfg.scheduled && !cfg.paid());
        assert_eq!(cfg.test, "git");
        t.id = Some(id);
        t.updated = db.schedule_list()?[0]["updated"].as_i64();
        t.test = Some("shell".into());
        assert!(db.schedule_save(t.clone()).is_err());
        t.test = Some("node".into());
        db.schedule_save(t.clone())?;
        assert_eq!(db.schedule_list()?[0]["test"], "node");
        assert_eq!(db.with(|c| coding_config(c, &t))?.test, "node");
        db.with(|c| {
            c.execute("UPDATE spaces SET settings=json_set(settings,'$.paid_advisor','test/advisor') WHERE id=?",[space])?;
            Ok(())
        })?;
        assert!(db.with(|c| coding_config(c, &t)).is_err());
        db.schedule_now(id)?;
        assert!(!db.tick()?);
        assert_eq!(db.schedule_history(id)?[0]["status"], "failed");
        assert!(!db.with(|c| Ok(c.prepare("SELECT 1 FROM calls")?.exists([])?))?);
        db.with(|c|{
            c.execute("UPDATE spaces SET settings=json_set(settings,'$.worker_model','paid/worker','$.paid_advisor',null) WHERE id=?",[space])?;
            Ok(())
        })?;
        db.schedule_now(id)?;
        assert!(!db.tick()?);
        assert_eq!(db.schedule_history(id)?[0]["status"], "failed");
        assert!(!db.with(|c| Ok(c.prepare("SELECT 1 FROM calls")?.exists([])?))?);
        Ok(())
    }

    #[test]
    fn busy_chat_waits_and_deleting_a_live_schedule_stops_future_occurrences() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = open(tmp.path())?;
        let chat = db.create_chat(None, None, "Busy chat")?;
        let mut t = sample(chat);
        t.cadence = "daily".into();
        t.next = now() as i64 - 60;
        let id = db.schedule_save(t)?;
        db.with(|c| {
            c.execute("UPDATE chats SET status='working' WHERE id=?", [chat])?;
            Ok(())
        })?;
        assert!(db.tick()?);
        assert_eq!(db.schedule_history(id)?, json!([]));
        let at = now() as i64;
        db.with(|c| {
            c.execute("UPDATE chats SET status='idle' WHERE id=?", [chat])?;
            let pending = claim(c, at)?.unwrap();
            c.execute(
                "UPDATE schedule_jobs SET after_message=0 WHERE id=?",
                [pending.job],
            )?;
            Ok(())
        })?;
        db.schedule_delete(id)?;
        assert_eq!(db.schedule_list()?, json!([]));
        // A deleted task still lets the current turn finish before exiting.
        assert!(db.tick()?);
        db.with(|c| {
            c.execute(
                "INSERT INTO messages(chat,role,body,model,at) VALUES(?,'assistant','Done','test',?)",
                params![chat, at],
            )?;
            Ok(())
        })?;
        assert!(!db.tick()?);
        assert!(!db.with(|c| Ok(c.prepare("SELECT 1 FROM schedule_jobs")?.exists([])?))?);
        Ok(())
    }
}
