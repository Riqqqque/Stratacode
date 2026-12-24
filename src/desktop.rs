use crate::store::{Action, Config, Store};
use crate::{background, controls, pilot::Pilot};
use serde_json::Value;
use std::sync::Arc;
use tauri::Emitter;
type UsageMonitor = Arc<std::sync::Mutex<crate::system_usage::Sampler>>;
#[tauri::command]
async fn system_usage(monitor: State<'_, UsageMonitor>) -> Response<crate::system_usage::Usage> {
    let monitor = monitor.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        monitor
            .lock()
            .map(|mut s| s.read())
            .map_err(|_| "System counters unavailable.".to_string())
    })
    .await
    .map_err(|_| "System counters interrupted.".to_string())?
}
use tauri::{Manager, State};
#[tauri::command]
fn voice_typing(window: tauri::WebviewWindow) -> Result<(), String> {
    let handle = window
        .hwnd()
        .map_err(|_| "Focus the prompt and press Win + H.")?;
    controls::voice_typing(handle.0)
}

#[tauri::command]
async fn windows_list() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(controls::targets)
        .await
        .map_err(|_| "Cannot list windows.")?
}
#[tauri::command]
async fn preview_window(id: String) -> Result<String, String> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    tauri::async_runtime::spawn_blocking(move || controls::capture(&id).map(|b| STANDARD.encode(b)))
        .await
        .map_err(|_| "Cannot capture window.")?
}
#[tauri::command]
async fn run_computer(
    app: tauri::AppHandle,
    db: Db<'_>,
    pilot: State<'_, Arc<Pilot>>,
    id: String,
    goal: String,
) -> Result<String, String> {
    let pilot = pilot.inner().clone();
    let store = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        pilot.run(&store, id, goal, |s| {
            let _ = app.emit_to(tauri::EventTarget::webview("main"), "computer-progress", s);
        })
    })
    .await
    .map_err(|_| "Computer task interrupted.")?
}
#[tauri::command]
fn stop_computer(pilot: State<'_, Arc<Pilot>>) {
    pilot.stop()
}
#[tauri::command]
async fn steer_computer(pilot: State<'_, Arc<Pilot>>, text: String) -> Result<(), String> {
    pilot.steer(text)
}
#[tauri::command]
fn launch_chatgpt() -> Result<(), String> {
    let root = std::env::var_os("SystemRoot").ok_or("Windows shell unavailable.")?;
    std::process::Command::new(std::path::PathBuf::from(root).join("explorer.exe"))
        .arg(r"shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App")
        .spawn()
        .map_err(|_| "Open the ChatGPT desktop app manually.")?;
    Ok(())
}
type Db<'a> = State<'a, Arc<Store>>;
type Response<T> = Result<T, String>;
fn msg(e: anyhow::Error) -> String {
    format!("{e:#}")
}
#[tauri::command]
async fn snapshot(db: Db<'_>) -> Response<Value> {
    db.snapshot().map_err(msg)
}
#[tauri::command]
async fn run_team(db: Db<'_>, chat: Option<i64>, run: Option<i64>) -> Response<Value> {
    db.run_team(chat, run).map_err(msg)
}
#[tauri::command]
async fn agent_turn(db: Db<'_>, run: i64, call: i64) -> Response<Value> {
    db.agent_turn(run, call).map_err(msg)
}
#[tauri::command]
async fn detail(db: Db<'_>, id: i64) -> Response<Value> {
    db.detail(id).map_err(msg)
}
#[tauri::command]
async fn start(db: Db<'_>, config: Config, paid_confirmed: Option<bool>) -> Response<i64> {
    let store = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        store
            .start(config, paid_confirmed.unwrap_or(false))
            .map_err(msg)
    })
    .await
    .map_err(|_| "Project preparation was interrupted.")?
}
#[tauri::command]
async fn master(db: Db<'_>) -> Response<String> {
    db.master().map_err(msg)
}
#[tauri::command]
async fn save_master(db: Db<'_>, text: String) -> Response<()> {
    db.save_master(&text).map_err(msg)
}
#[tauri::command]
async fn link_chat(db: Db<'_>, id: i64, other: i64, linked: bool) -> Response<()> {
    db.link_chat(id, other, linked).map_err(msg)
}
#[tauri::command]
async fn decide(db: Db<'_>, id: i64, proposal: i64, approve: bool) -> Response<()> {
    db.decide(id, proposal, approve).map_err(msg)
}
#[tauri::command]
async fn chat_work(db: Db<'_>, id: i64, before: Option<i64>) -> Response<Value> {
    let store = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.chat_work(id, before).map_err(msg))
        .await
        .map_err(|_| "Cannot inspect worktrees.")?
}
#[tauri::command]
fn agent_access(db: Db<'_>, enabled: Option<bool>) -> Response<bool> {
    db.agent_access(enabled).map_err(msg)
}
#[tauri::command]
async fn codex_manage(action: String, name: String, value: String) -> Response<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::providers::inventory::manage(&action, &name, &value)
    })
    .await
    .map_err(|_| "Codex settings operation interrupted.")?
}
#[tauri::command]
async fn codex_inventory(kind: String) -> Response<Value> {
    tauri::async_runtime::spawn_blocking(move || crate::providers::inventory::list(&kind))
        .await
        .map_err(|_| "Codex inventory unavailable.")?
}
#[tauri::command]
async fn plan_usage() -> Response<Value> {
    tauri::async_runtime::spawn_blocking(crate::providers::plan_usage)
        .await
        .map_err(|_| "Usage unavailable.")?
}
#[tauri::command]
async fn create_space(db: Db<'_>, name: String, path: String) -> Response<i64> {
    db.create_space(&name, &path).map_err(msg)
}
#[tauri::command]
async fn rename_space(db: Db<'_>, id: i64, name: String) -> Response<()> {
    db.rename_space(id, &name).map_err(msg)
}
#[tauri::command]
async fn open_folder(db: Db<'_>, id: i64) -> Response<()> {
    let store = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = store.project_folder(id).map_err(msg)?;
        let root = std::env::var_os("SystemRoot").ok_or("Windows shell unavailable.")?;
        std::process::Command::new(std::path::PathBuf::from(root).join("explorer.exe"))
            .arg(folder)
            .spawn()
            .map_err(|_| "Could not open this folder in File Explorer.")?;
        Ok(())
    })
    .await
    .map_err(|_| "Opening the folder was interrupted.")?
}
#[tauri::command]
async fn rename_chat(db: Db<'_>, id: i64, title: String) -> Response<()> {
    db.rename_chat(id, &title).map_err(msg)
}
#[tauri::command]
async fn delete_chat(db: Db<'_>, id: i64) -> Response<()> {
    let store = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.delete_chat(id).map_err(msg))
        .await
        .map_err(|_| "Deleting the chat was interrupted.")?
}
#[tauri::command]
async fn save_space(
    db: Db<'_>,
    id: i64,
    name: String,
    settings: crate::store::chats::Settings,
) -> Response<()> {
    db.save_space(id, &name, settings).map_err(msg)
}
#[tauri::command]
async fn create_chat(
    db: Db<'_>,
    space: Option<i64>,
    parent: Option<i64>,
    title: String,
) -> Response<i64> {
    db.create_chat(space, parent, &title).map_err(msg)
}
#[tauri::command]
async fn chat_detail(
    db: Db<'_>,
    id: i64,
    known: Option<String>,
    metadata_only: Option<bool>,
) -> Response<Value> {
    db.chat_update(id, known.as_deref(), metadata_only.unwrap_or(false))
        .map_err(msg)
}
#[tauri::command]
async fn chat_page(db: Db<'_>, id: i64, cursor: String, newer: bool) -> Response<Vec<Value>> {
    db.chat_page(id, &cursor, newer).map_err(msg)
}
#[tauri::command]
async fn photo(db: Db<'_>, id: i64, source: String) -> Response<String> {
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db.photo(id, &source).map_err(msg))
        .await
        .map_err(|_| "Could not open image.")?
}
#[tauri::command]
async fn send_note(db: Db<'_>, id: i64, target: i64, text: String) -> Response<()> {
    db.send_note(id, target, &text).map_err(msg)
}
#[tauri::command]
async fn route_note(
    db: Db<'_>,
    id: Option<i64>,
    text: String,
    has_photos: bool,
) -> Response<Option<i64>> {
    db.route_note(id, &text, has_photos).map_err(msg)
}
#[tauri::command]
async fn send_chat(
    db: Db<'_>,
    id: i64,
    text: String,
    model: String,
    effort: String,
    photos: Option<Vec<String>>,
    confirmed: bool,
) -> Response<()> {
    db.inner()
        .send_chat(
            id,
            text,
            model,
            effort,
            confirmed,
            photos.unwrap_or_default(),
        )
        .map_err(msg)
}
#[tauri::command]
fn quality_budget(config: Config) -> Response<Value> {
    let minimum = crate::engine::initial_capacity(&config).map_err(msg)?;
    let workers = crate::team::requested(&config.task).map_err(msg)?;
    Ok(serde_json::json!({"minimum":minimum,"workers":workers}))
}
#[tauri::command]
async fn cancel(db: Db<'_>, id: i64) -> Response<()> {
    db.change(id, Action::Cancel, false).map_err(msg)
}
#[tauri::command]
async fn resume(db: Db<'_>, id: i64, budget: usize, paid_confirmed: Option<bool>) -> Response<()> {
    db.change(id, Action::Resume(budget), paid_confirmed.unwrap_or(false))
        .map_err(msg)
}
#[tauri::command]
async fn steer(db: Db<'_>, id: i64, text: String, paid_confirmed: Option<bool>) -> Response<()> {
    db.change(id, Action::Steer(text), paid_confirmed.unwrap_or(false))
        .map_err(msg)
}
#[tauri::command]
async fn router_connect(db: Db<'_>, key: String) -> Response<Value> {
    let store = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.router.connect(key).map_err(msg))
        .await
        .map_err(|_| "Cannot check the API key.")?
}
#[tauri::command]
async fn router_refresh(db: Db<'_>) -> Response<Value> {
    let store = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.router.refresh().map_err(msg))
        .await
        .map_err(|_| "Cannot refresh the allowance.")?
}
#[tauri::command]
async fn router_disconnect(db: Db<'_>) -> Response<()> {
    db.router.disconnect().map_err(msg)
}
#[tauri::command]
async fn router_models() -> Response<Vec<Value>> {
    tauri::async_runtime::spawn_blocking(|| crate::router::models().map_err(msg))
        .await
        .map_err(|_| "Cannot load the model catalog.")?
}
#[tauri::command]
fn open_router_page(page: String) -> Response<()> {
    let url = match page.as_str() {
        "keys" => "https://openrouter.ai/settings/keys",
        "credits" => "https://openrouter.ai/settings/credits",
        _ => return Err("Unknown billing page.".into()),
    };
    let windows = std::env::var_os("SystemRoot").ok_or("Windows shell unavailable.")?;
    std::process::Command::new(std::path::PathBuf::from(windows).join("explorer.exe"))
        .arg(url)
        .spawn()
        .map_err(|_| "Could not open the provider page.")?;
    Ok(())
}
#[tauri::command]
async fn respond(db: Db<'_>, id: i64, call: i64, text: String) -> Response<()> {
    db.respond(id, call, &text).map_err(msg)
}
#[tauri::command]
async fn notes(db: Db<'_>, project: String) -> Response<String> {
    db.notes(&project, None).map_err(msg)
}
#[tauri::command]
async fn save_notes(db: Db<'_>, project: String, text: String) -> Response<String> {
    db.notes(&project, Some(text)).map_err(msg)
}
#[tauri::command]
async fn browse(window: tauri::WebviewWindow) -> Response<String> {
    Ok(rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Choose a project folder")
        .pick_folder()
        .await
        .map(|h| h.path().display().to_string())
        .unwrap_or_default())
}

pub fn run(existing: Option<Arc<Store>>) {
    tauri::Builder::default()
        .manage(Arc::new(Pilot::default()))
        .manage(UsageMonitor::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                window.state::<Arc<Pilot>>().stop();
                if window
                    .try_state::<Arc<Store>>()
                    .is_some_and(|db| db.schedule_running().unwrap_or(false))
                {
                    api.prevent_close();
                    if window.hide().is_ok() {
                        background::FINISH_ON_CLOSE
                            .store(true, std::sync::atomic::Ordering::Release);
                    }
                }
            }
        })
        .setup(move |app| {
            let data = match std::env::var_os("STRATACODE_DATA_DIR") {
                Some(path) if std::path::Path::new(&path).is_absolute() => path.into(),
                Some(_) => return Err("STRATACODE_DATA_DIR must be absolute".into()),
                None => app.path().app_local_data_dir()?,
            };
            let db = if let Some(db) = existing {
                db
            } else if let Some(db) = background::foreground(&data)? {
                db
            } else {
                app.handle().exit(0);
                return Ok(());
            };
            background::poll(db.clone(), app.handle().clone())?;
            app.manage(db);
            let window = app
                .get_webview_window("main")
                .ok_or("Missing main window")?;
            if let Some(primary) = window.primary_monitor()? {
                if let Some(screen) = window
                    .available_monitors()?
                    .into_iter()
                    .find(|m| m.position() != primary.position())
                {
                    let area = screen.work_area();
                    let size = window.outer_size()?;
                    let x = area.position.x + area.size.width.saturating_sub(size.width) as i32 / 2;
                    let y =
                        area.position.y + area.size.height.saturating_sub(size.height) as i32 / 2;
                    window.set_position(tauri::PhysicalPosition::new(x, y))?;
                }
            }
            window.show()?;
            Ok(())
        })
        .invoke_handler({
            let local: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                crate::companions::assistant_panel,
                crate::companions::assistant_launch,
                crate::accounts::account_tools,
                crate::accounts::account_action,
                voice_typing,
                background::schedule_list,
                background::schedule_save,
                background::schedule_history,
                background::schedule_now,
                background::schedule_toggle,
                background::schedule_delete,
                background::schedule_host,
                background::schedule_enable,
                background::dismiss_task,
                snapshot,
                plan_usage,
                system_usage,
                codex_inventory,
                codex_manage,
                agent_access,
                chat_work,
                run_team,
                agent_turn,
                windows_list,
                preview_window,
                run_computer,
                stop_computer,
                steer_computer,
                launch_chatgpt,
                master,
                save_master,
                link_chat,
                decide,
                create_space,
                rename_space,
                open_folder,
                rename_chat,
                delete_chat,
                save_space,
                create_chat,
                chat_detail,
                chat_page,
                photo,
                send_chat,
                send_note,
                route_note,
                detail,
                start,
                quality_budget,
                cancel,
                resume,
                steer,
                respond,
                notes,
                save_notes,
                browse,
                router_connect,
                router_refresh,
                router_disconnect,
                router_models,
                open_router_page
            ];
            move |message: tauri::ipc::Invoke<tauri::Wry>| {
                if message.message.webview().label() != "main" {
                    message
                        .resolver
                        .reject("Application commands are restricted to the workspace.");
                    return true;
                }
                local(message)
            }
        })
        .run(tauri::generate_context!())
        .expect("Unable to open Stratacode");
}
