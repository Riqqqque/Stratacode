//! Provider-owned pages live in separate WebView2 profiles. No page scripts,
//! form scraping, session import, or model dispatch through these surfaces.
use tauri::{
    Manager, PhysicalPosition, PhysicalSize, WebviewUrl,
    webview::{NewWindowResponse, WebviewBuilder},
};

fn site(id: &str) -> Result<(&'static str, &'static str), String> {
    match id {
        "dot" => Ok(("assistant-dot", "https://chatgpt.com/dots")),
        "duet" => Ok(("assistant-duet", "https://claude.ai/duet")),
        _ => Err("Unknown assistant.".into()),
    }
}

fn permitted(id: &str, url: &tauri::Url) -> bool {
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    let host = url.host_str().unwrap_or("");
    match id {
        "dot" => matches!(
            host,
            "chatgpt.com" | "www.chatgpt.com" | "auth.openai.com" | "auth0.openai.com"
        ),
        "duet" => matches!(host, "claude.ai" | "www.claude.ai" | "auth.anthropic.com"),
        _ => false,
    }
}

#[derive(serde::Deserialize)]
pub struct Frame {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

#[tauri::command]
pub async fn assistant_panel(
    window: tauri::Window,
    id: String,
    frame: Option<Frame>,
) -> Result<(), String> {
    let (label, url) = site(&id)?;
    let old = window.app_handle().get_webview(label);
    let Some(frame) = frame else {
        if let Some(view) = old {
            view.close()
                .map_err(|_| "Could not close the assistant view.")?;
        }
        return Ok(());
    };
    let position = PhysicalPosition::new(frame.x as i32, frame.y as i32);
    let size = PhysicalSize::new(frame.width, frame.height);
    let space = window
        .inner_size()
        .map_err(|_| "Cannot size the assistant view.")?;
    if frame.y < 75
        || frame.width < 80
        || frame.height < 60
        || frame.x.saturating_add(frame.width) > space.width.saturating_add(2)
        || frame.y.saturating_add(frame.height) > space.height.saturating_add(2)
    {
        return Err("Resize the window or open this assistant externally.".into());
    }
    if let Some(view) = old {
        return view
            .set_bounds(tauri::Rect {
                position: position.into(),
                size: size.into(),
            })
            .map_err(|_| "Could not resize the assistant.".into());
    }
    let root = std::env::var_os("STRATACODE_DATA_DIR")
        .map(std::path::PathBuf::from)
        .or_else(|| window.path().app_local_data_dir().ok())
        .ok_or("No browser profile directory.")?;
    let builder = WebviewBuilder::new(
        label,
        WebviewUrl::External(url.parse().map_err(|_| "Invalid site.")?),
    )
    .data_directory(root.join("assistants").join(label))
    .disable_drag_drop_handler()
    .on_navigation(move |url| permitted(&id, url))
    .on_new_window(|_, _| NewWindowResponse::Deny);
    window
        .add_child(builder, position, size)
        .map_err(|_| "Could not display this site here. Open it in your browser.")?;
    Ok(())
}

#[tauri::command]
pub fn assistant_launch(id: String) -> Result<(), String> {
    let windows = std::env::var_os("SystemRoot").ok_or("Windows shell unavailable.")?;
    let target = if id == "grok" {
        "shell:AppsFolder\\com.anysphere.sand"
    } else {
        site(&id)?.1
    };
    std::process::Command::new(std::path::PathBuf::from(windows).join("explorer.exe"))
        .arg(target)
        .spawn()
        .map_err(|_| "Open this assistant in its own app.")?;
    Ok(())
}
#[test]
fn restrict_assistant_navigation() {
    for id in ["dot", "duet"] {
        let (_, url) = site(id).unwrap();
        assert!(permitted(id, &url.parse().unwrap()));
        for bad in [
            "https://chatgpt.com.evil.example/",
            "http://chatgpt.com",
            "https://claude.ai:8000",
            "https://claude.ai@other.example",
            "https://tauri.localhost/",
            "file:///home",
            "https://127.0.0.1/",
        ] {
            assert!(!permitted(id, &bad.parse().unwrap()));
        }
    }
    assert!(site("custom").is_err());
}
