use crate::{
    engine,
    store::{Store, schedule::Task},
};
use serde_json::{Value, json};
use std::{
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};

type Db<'a> = State<'a, Arc<Store>>;
type Response<T> = Result<T, String>;
fn msg(e: anyhow::Error) -> String {
    e.to_string()
}

pub static FINISH_ON_CLOSE: AtomicBool = AtomicBool::new(false);

// Ask the current profile owner to show its window. If the background
// process exits before reading the request, take ownership on retry.
pub fn foreground(path: &Path) -> anyhow::Result<Option<Arc<Store>>> {
    let launch = || match engine::launch(path) {
        Ok(db) => Ok(Some(db)),
        Err(e) if e.to_string() == "Stratacode is already running." => Ok(None),
        Err(e) => Err(e),
    };
    if let Some(db) = launch()? {
        return Ok(Some(db));
    }
    let conn = rusqlite::Connection::open_with_flags(
        path.join("strata.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE,
    )?;
    // A previous build may still hold the profile during a portable update.
    if !conn
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='window_request'")?
        .exists([])?
    {
        return Ok(None);
    }
    conn.execute("INSERT OR IGNORE INTO window_request VALUES(1)", [])?;
    for _ in 0..24 {
        thread::sleep(Duration::from_millis(100));
        if !conn.prepare("SELECT 1 FROM window_request")?.exists([])? {
            return Ok(None);
        }
        if let Some(db) = launch()? {
            return Ok(Some(db));
        }
    }
    Ok(None)
}
pub fn poll(db: Arc<Store>, app: tauri::AppHandle) -> std::io::Result<()> {
    thread::Builder::new()
        .name("scheduled-work".into())
        .spawn(move || {
            let mut prior = false;
            let mut next = Instant::now();
            loop {
                if db.take_window_request().unwrap_or(false)
                    && let Some(window) = app.get_webview_window("main")
                {
                    FINISH_ON_CLOSE.store(false, Ordering::Release);
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
                if Instant::now() < next && !FINISH_ON_CLOSE.load(Ordering::Acquire) {
                    thread::sleep(Duration::from_secs(1));
                    continue;
                }
                match db.tick() {
                    Ok(running) => {
                        if running || prior {
                            let _ = app.emit("task-change", ());
                        }
                        prior = running;
                        if !running && FINISH_ON_CLOSE.load(Ordering::Acquire) {
                            app.exit(0);
                            break;
                        }
                    }
                    Err(_) => {
                        let _ = app.emit("task-error", ());
                    }
                }
                next = Instant::now() + Duration::from_secs(if prior { 2 } else { 10 });
                thread::sleep(Duration::from_secs(1));
            }
        })?;
    Ok(())
}
pub fn due(path: &Path) -> anyhow::Result<()> {
    anyhow::ensure!(
        path.is_absolute() && path.join("strata.sqlite3").is_file(),
        "Invalid scheduling profile."
    );
    // No WebView and no provider calls on idle checks. A foreground instance
    // owns the same profile lock and is already polling the schedule.
    let db = rusqlite::Connection::open_with_flags(
        path.join("strata.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    let pending = db
        .prepare(
            "SELECT 1 FROM schedules WHERE manual=1 OR (enabled=1 AND next<=unixepoch())
             UNION ALL SELECT 1 FROM schedule_jobs WHERE status='running' LIMIT 1",
        )?
        .exists([])?;
    drop(db);
    if !pending {
        return Ok(());
    }
    let store = match engine::launch(path) {
        Ok(store) => store,
        Err(e) if e.to_string() == "Stratacode is already running." => return Ok(()),
        Err(e) => return Err(e),
    };
    loop {
        let active = store.tick()?;
        if store.take_window_request()? {
            crate::desktop::run(Some(store));
            return Ok(());
        }
        if !active {
            break;
        }
        thread::sleep(Duration::from_secs(1));
    }
    Ok(())
}

fn windows(data: &Path, operation: &str) -> Response<Value> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    use std::io::Read;
    let mut h = DefaultHasher::new();
    data.hash(&mut h);
    let exe = std::env::current_exe().map_err(|_| "Cannot locate the executable.")?;
    let shell = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Cannot locate Windows.")?)
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut process = Command::new(shell)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("wake.ps1"),
        ])
        .env("STRATA_PROGRAM", exe)
        .env("STRATA_PROFILE", data)
        .env("STRATA_PROFILE_ID", format!("{:016x}", h.finish()))
        .env("STRATA_OPERATION", operation)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x08004000)
        .spawn()
        .map_err(|_| "Could not open Windows Task Scheduler.")?;
    let start = Instant::now();
    loop {
        if let Ok(Some(status)) = process.try_wait() {
            if !status.success() {
                return Err("Windows Task Scheduler refused this check. Verify service access and the app location. Keep the app open until resolved.".into());
            }
            break;
        }
        if start.elapsed() > Duration::from_secs(12) {
            let _ = process.kill();
            let _ = process.wait();
            return Err("Windows took too long. Refresh background status.".into());
        }
        thread::sleep(Duration::from_millis(80));
    }
    let mut answer = String::new();
    process
        .stdout
        .take()
        .ok_or("No status.")?
        .take(256)
        .read_to_string(&mut answer)
        .map_err(|_| "No status.")?;
    match answer.trim() {
        "on" => Ok(json!({"enabled":true,"reason":""})),
        "off" => Ok(json!({"enabled":false,"reason":""})),
        "failed" => Ok(
            json!({"enabled":true,"reason":"Windows reported a failed background check. Inspect Windows Task Scheduler and the task history."}),
        ),
        _ => Err("Windows background status could not be verified.".into()),
    }
}
#[tauri::command]
pub async fn schedule_host(db: Db<'_>) -> Response<Value> {
    let path = db.data.clone();
    tauri::async_runtime::spawn_blocking(move || windows(&path, "status"))
        .await
        .map_err(|_| "Could not read background status.")?
}
#[tauri::command]
pub async fn schedule_enable(db: Db<'_>, enabled: bool) -> Response<()> {
    let path = db.data.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = windows(&path, if enabled { "enable" } else { "disable" })?;
        if result["enabled"] != enabled {
            return Err("Windows setting did not change.".to_owned());
        }
        Ok(())
    })
    .await
    .map_err(|_| "Could not change background status.")?
}
#[tauri::command]
pub async fn schedule_list(db: Db<'_>) -> Response<Value> {
    db.schedule_list().map_err(msg)
}
#[tauri::command]
pub async fn schedule_save(db: Db<'_>, task: Task) -> Response<i64> {
    db.schedule_save(task).map_err(msg)
}
#[tauri::command]
pub async fn schedule_delete(db: Db<'_>, id: i64) -> Response<()> {
    db.schedule_delete(id).map_err(msg)
}
#[tauri::command]
pub async fn schedule_history(db: Db<'_>, id: i64) -> Response<Value> {
    db.schedule_history(id).map_err(msg)
}
#[tauri::command]
pub async fn schedule_toggle(db: Db<'_>, id: i64, enabled: bool) -> Response<()> {
    db.schedule_toggle(id, enabled).map_err(msg)
}
#[tauri::command]
pub async fn schedule_now(db: Db<'_>, id: i64) -> Response<()> {
    db.schedule_now(id).map_err(msg)
}
#[tauri::command]
pub async fn dismiss_task(db: Db<'_>, id: i64, draft: i64) -> Response<()> {
    db.dismiss_task(id, draft).map_err(msg)
}
