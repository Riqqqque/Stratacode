//! One action per fresh frame on one selected window. No global desktop capture,
//! background input, clipboard access, elevated targets or shell commands.
use serde_json::{Value, json};
use std::{
    hash::{DefaultHasher, Hash, Hasher},
    mem::size_of,
    ptr::null_mut,
    sync::{Mutex, mpsc},
    thread,
    time::Duration,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT},
    Graphics::{
        Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute},
        Gdi::*,
    },
    Security::{GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation},
    Storage::Xps::PrintWindow,
    System::Threading::{
        OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    },
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

type Result<T> = std::result::Result<T, String>;
const CHANGED: &str = "The target changed, is protected or is unavailable. Select it again.";
const STOP: &str = "Focus or input changed. Check the window before trying again.";
static CAPTURE: Mutex<()> = Mutex::new(());
static EXECUTE: Mutex<()> = Mutex::new(());

struct Target {
    hwnd: HWND,
    rect: RECT,
    title: String,
    id: String,
}

fn blocked(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    [
        "password",
        "passcode",
        "credential",
        "authenticator",
        "keepass",
        "1password",
        "bitwarden",
        "qwen desk",
        "qwendesk",
        "windows security",
        "user account control",
        "sign in",
        "sign-in",
        "powershell",
        "command prompt",
        "terminal",
        "cmd.exe",
        "pwsh.exe",
        "conhost.exe",
        "consent.exe",
        "logonui.exe",
        "credentialuibroker.exe",
        "stratacode.exe",
    ]
    .iter()
    .any(|s| name.contains(s))
}

fn allowed_process(pid: u32) -> bool {
    if pid == 0 || pid == std::process::id() {
        return false;
    }
    // Query-only handles are closed before the target can be offered to the user.
    unsafe {
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if p.is_null() {
            return false;
        }
        let mut name = [0u16; 1024];
        let mut len = name.len() as u32;
        let mut token = null_mut();
        let ok = QueryFullProcessImageNameW(p, 0, name.as_mut_ptr(), &mut len) != 0
            && !blocked(&String::from_utf16_lossy(&name[..len as usize]))
            && OpenProcessToken(p, TOKEN_QUERY, &mut token) != 0;
        CloseHandle(p);
        if !ok {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut written = 0;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            (&raw mut elevation).cast(),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut written,
        ) != 0
            && elevation.TokenIsElevated == 0;
        CloseHandle(token);
        ok
    }
}

fn password_field(hwnd: HWND) -> bool {
    let mut class = [0u16; 128];
    unsafe {
        let n = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        n <= 0
            || (String::from_utf16_lossy(&class[..n as usize])
                .to_ascii_lowercase()
                .contains("edit")
                && GetWindowLongW(hwnd, GWL_STYLE) & ES_PASSWORD != 0)
    }
}

fn inspect(hwnd: HWND) -> Option<Target> {
    let mut pid = 0;
    let mut rect = RECT::default();
    let mut buf = [0u16; 512];
    let mut cloaked = 0u32;
    let mut affinity = 0;
    let mut info = GUITHREADINFO {
        cbSize: size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    // All window handles are borrowed. Failed control or identity queries veto input.
    let title = unsafe {
        let tid = GetWindowThreadProcessId(hwnd, &mut pid);
        if tid == 0
            || pid == std::process::id()
            || GetAncestor(hwnd, GA_ROOT) != hwnd
            || IsWindowVisible(hwnd) == 0
            || IsIconic(hwnd) != 0
            || IsWindowEnabled(hwnd) == 0
            || IsHungAppWindow(hwnd) != 0
            || GetWindowRect(hwnd, &mut rect) == 0
            || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32
                & (WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_NOACTIVATE)
                != 0
            || DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, (&raw mut cloaked).cast(), 4) < 0
            || cloaked != 0
            || (GetWindowDisplayAffinity(hwnd, &mut affinity) != 0 && affinity != WDA_NONE)
            || GetGUIThreadInfo(tid, &mut info) == 0
            || (!info.hwndFocus.is_null() && password_field(info.hwndFocus))
        {
            return None;
        }
        let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if n < 1 || n as usize >= buf.len() - 1 {
            return None;
        }
        String::from_utf16_lossy(&buf[..n as usize])
    };
    let w = rect.right.checked_sub(rect.left)?;
    let h = rect.bottom.checked_sub(rect.top)?;
    if title.trim().is_empty()
        || blocked(&title)
        || w < 32
        || h < 32
        || w > 8192
        || h > 8192
        || w * h > 10_500_000
        || !allowed_process(pid)
    {
        return None;
    }
    let mut hash = DefaultHasher::new();
    (&title, pid, rect.left, rect.top, w, h).hash(&mut hash);
    let id = format!("{:x}-{:x}", hwnd as usize, hash.finish());
    Some(Target {
        hwnd,
        rect,
        title,
        id,
    })
}

pub fn targets() -> Result<Value> {
    unsafe extern "system" fn visit(hwnd: HWND, ptr: LPARAM) -> i32 {
        // EnumWindows invokes this synchronously on the caller's thread.
        let rows = unsafe { &mut *(ptr as *mut Vec<Value>) };
        if rows.len() < 128
            && let Some(t) = inspect(hwnd)
        {
            rows.push(json!({"id":t.id,"title":t.title}));
        }
        1
    }
    let mut rows: Vec<Value> = vec![];
    if unsafe { EnumWindows(Some(visit), (&raw mut rows) as LPARAM) } == 0 {
        return Err("Unable to list Windows apps.".into());
    }
    Ok(Value::Array(rows))
}

fn resolve(id: &str) -> Result<Target> {
    if id.len() > 40 {
        return Err(CHANGED.into());
    }
    let (handle, _) = id.split_once('-').ok_or(CHANGED)?;
    let n = usize::from_str_radix(handle, 16).map_err(|_| CHANGED)?;
    inspect(n as HWND)
        .filter(|t| t.id == id)
        .ok_or_else(|| CHANGED.into())
}

fn frame(t: &Target) -> Result<Vec<u8>> {
    let mut w = t.rect.right - t.rect.left;
    let mut h = t.rect.bottom - t.rect.top;
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut rgb = Vec::with_capacity((w * h * 3) as usize);
    // Top-down 32bpp DIB. Copy and release all GDI resources before encoding.
    unsafe {
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return Err("No capture device available.".into());
        }
        let mut bits = null_mut();
        let bmp = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        if bmp.is_null() {
            DeleteDC(dc);
            return Err("Cannot allocate the window capture.".into());
        }
        let old = SelectObject(dc, bmp);
        if !old.is_null() && !bits.is_null() {
            // Legacy DPI-unaware windows can paint only a logical-sized
            // rectangle on high-DPI monitors. Exclude untouched rows/columns
            // so screenshot coordinates still map to the actual window.
            std::ptr::write_bytes(bits.cast::<u8>(), 0xab, (w * h * 4) as usize);
            if PrintWindow(t.hwnd, dc, PW_RENDERFULLCONTENT) != 0 && GdiFlush() != 0 {
                let raw = std::slice::from_raw_parts(bits.cast::<u8>(), (w * h * 4) as usize);
                let stride = w as usize * 4;
                let mut rows = 0;
                let mut cols = 0;
                for (i, row) in raw.chunks_exact(stride).enumerate() {
                    if let Some(last) = row.chunks_exact(4).rposition(|p| p != [0xab; 4]) {
                        rows = i + 1;
                        cols = cols.max(last + 1);
                    }
                }
                if cols >= 32
                    && rows >= 32
                    && (cols as f64 / w as f64 - rows as f64 / h as f64).abs() < 0.03
                {
                    w = cols as i32;
                    h = rows as i32;
                    for row in raw.chunks_exact(stride).take(rows) {
                        for px in row[..cols * 4].chunks_exact(4) {
                            rgb.extend_from_slice(&[px[2], px[1], px[0]])
                        }
                    }
                }
            }
            SelectObject(dc, old);
        }
        DeleteObject(bmp);
        DeleteDC(dc);
    }
    if !rgb.chunks_exact(3).any(|px| px != &rgb[..3]) {
        return Err("No usable window image. This app may not support window capture.".into());
    }
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, w as u32, h as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(&rgb))
        .map_err(|_| "Could not encode the window.")?;
    Ok(out)
}

pub fn capture(id: &str) -> Result<Vec<u8>> {
    if id.len() > 40 {
        return Err(CHANGED.into());
    }
    let id = id.to_owned();
    let (tx, rx) = mpsc::channel();
    // PrintWindow is synchronous. At most one renderer can be waiting on another process.
    thread::Builder::new()
        .name("window-preview".into())
        .spawn(move || {
            let result = (|| {
                let _guard = CAPTURE
                    .try_lock()
                    .map_err(|_| "A capture is still running.")?;
                let bytes = frame(&resolve(&id)?)?;
                resolve(&id)?;
                Ok(bytes)
            })();
            let _ = tx.send(result);
        })
        .map_err(|_| "Cannot start capture.")?;
    rx.recv_timeout(Duration::from_secs(5))
        .map_err(|_| "Window capture timed out.")?
}

fn keyboard(vk: u16, code: u16, flags: u32) -> [INPUT; 2] {
    [flags, flags | KEYEVENTF_KEYUP].map(|dw_flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: code,
                dwFlags: dw_flags,
                ..Default::default()
            },
        },
    })
}
// The OS owns the microphone and transcribes into the focused text field.
// Never activate a background window or send a shortcut with held modifiers.
pub fn voice_typing(main: HWND) -> Result<()> {
    let fallback = "Focus your prompt and press Win + H to open Windows voice typing.";
    let _guard = EXECUTE.try_lock().map_err(|_| fallback)?;
    let [win, release_win] = keyboard(VK_LWIN, 0, KEYEVENTF_EXTENDEDKEY);
    let [h, release_h] = keyboard(VK_H, 0, 0);
    let chord = [win, h, release_h, release_win];
    let size = size_of::<INPUT>() as i32;
    // SAFETY: fixed-size INPUT buffers stay live throughout SendInput.
    unsafe {
        if main.is_null()
            || interrupted()
            || GetAsyncKeyState(VK_H.into()) < 0
            || GetForegroundWindow() != main
        {
            return Err(fallback.into());
        }
        let sent = SendInput(4, chord.as_ptr(), size);
        if sent != 4 {
            if sent == 2 {
                SendInput(2, chord[2..].as_ptr(), size);
            } else if sent == 1 || sent == 3 {
                SendInput(1, &release_win, size);
            }
            return Err(fallback.into());
        }
    }
    Ok(())
}

fn mouse(flags: u32, data: i32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dwFlags: flags,
                mouseData: data as u32,
                ..Default::default()
            },
        },
    }
}
fn position(n: &Value, lo: i32, hi: i32) -> Result<i32> {
    let part = n
        .as_i64()
        .filter(|v| (0..=1000).contains(v))
        .ok_or("Expected a coordinate from 0 to 1000.")?;
    Ok(lo + ((i64::from(hi - lo - 1) * part + 500) / 1000) as i32)
}

fn inputs(rect: &RECT, action: &Value) -> Result<(Option<POINT>, Vec<INPUT>)> {
    if action.get("sensitive").is_some_and(|x| x != false) {
        return Err("Sensitive actions need manual completion.".into());
    }
    let kind = action["kind"].as_str().ok_or("Missing action.")?;
    match kind {
        "type" => {
            let text = action["text"].as_str().ok_or("Missing text.")?;
            if text.is_empty()
                || text.chars().count() > 240
                || text.chars().any(|c| {
                    c.is_control() || matches!(c,'\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                })
            {
                return Err(
                    "Only a single line of up to 240 plain characters can be typed.".into(),
                );
            }
            Ok((
                None,
                text.encode_utf16()
                    .flat_map(|unit| keyboard(0, unit, KEYEVENTF_UNICODE))
                    .collect(),
            ))
        }
        "key" => {
            let vk = match action["key"].as_str().unwrap_or_default() {
                "Enter" => VK_RETURN,
                "Tab" => VK_TAB,
                "Escape" => VK_ESCAPE,
                "Backspace" => VK_BACK,
                "ArrowLeft" => VK_LEFT,
                "ArrowRight" => VK_RIGHT,
                "ArrowUp" => VK_UP,
                "ArrowDown" => VK_DOWN,
                "Space" => VK_SPACE,
                "Home" => VK_HOME,
                "End" => VK_END,
                _ => {
                    return Err("Unsupported key. Use one navigation key without modifiers.".into());
                }
            };
            let extended = matches!(vk, VK_LEFT | VK_RIGHT | VK_UP | VK_DOWN | VK_HOME | VK_END);
            Ok((
                None,
                keyboard(vk, 0, if extended { KEYEVENTF_EXTENDEDKEY } else { 0 }).to_vec(),
            ))
        }
        "click" | "right_click" | "double_click" | "scroll" => {
            let pt = POINT {
                x: position(&action["x"], rect.left, rect.right)?,
                y: position(&action["y"], rect.top, rect.bottom)?,
            };
            let events = match kind {
                "scroll" => {
                    let steps = action["delta"]
                        .as_i64()
                        .filter(|v| *v != 0 && (-8..=8).contains(v))
                        .ok_or("Use one to eight scroll steps.")?;
                    vec![mouse(MOUSEEVENTF_WHEEL, steps as i32 * WHEEL_DELTA as i32)]
                }
                "right_click" => vec![
                    mouse(MOUSEEVENTF_RIGHTDOWN, 0),
                    mouse(MOUSEEVENTF_RIGHTUP, 0),
                ],
                _ => [mouse(MOUSEEVENTF_LEFTDOWN, 0), mouse(MOUSEEVENTF_LEFTUP, 0)]
                    .repeat(if kind == "click" { 1 } else { 2 }),
            };
            Ok((Some(pt), events))
        }
        _ => Err("Unknown computer action.".into()),
    }
}
fn interrupted() -> bool {
    [
        VK_SHIFT,
        VK_CONTROL,
        VK_MENU,
        VK_LWIN,
        VK_RWIN,
        VK_ESCAPE,
        VK_LBUTTON,
        VK_MBUTTON,
        VK_RBUTTON,
        VK_XBUTTON1,
        VK_XBUTTON2,
    ]
    .iter()
    .any(|key| unsafe { GetAsyncKeyState(i32::from(*key)) < 0 })
}
fn hit(hwnd: HWND, pt: POINT) -> bool {
    unsafe {
        let child = WindowFromPoint(pt);
        !child.is_null() && GetAncestor(child, GA_ROOT) == hwnd && !password_field(child)
    }
}

// Prefer a semantic invocation when a visible native button is under the
// requested point. Never fall back to a second click after an invocation.
fn invoke_button(t: &Target, pt: POINT, cancelled: &dyn Fn() -> bool) -> Result<bool> {
    use uiautomation::{patterns::UIInvokePattern, types::Point};
    let Ok(auto) = automation() else {
        return Ok(false);
    };
    let Ok(el) = auto.client.element_from_point(Point::new(pt.x, pt.y)) else {
        return Ok(false);
    };
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(t.hwnd, &mut pid);
    }
    if el.get_process_id().ok() != Some(pid)
        || el
            .get_control_type()
            .ok()
            .map(|k| format!("{k:?}"))
            .as_deref()
            != Some("Button")
    {
        return Ok(false);
    }
    if !el.is_enabled().unwrap_or(false)
        || el.is_password().unwrap_or(true)
        || el.is_offscreen().unwrap_or(true)
    {
        return Err(STOP.into());
    }
    let Ok(invoke) = el.get_pattern::<UIInvokePattern>() else {
        return Ok(false);
    };
    let label = el.get_name().unwrap_or_default().to_lowercase();
    if [
        "buy",
        "pay",
        "purchase",
        "delete",
        "install",
        "publish",
        "send",
        "sign in",
        "allow access",
        "remove account",
    ]
    .iter()
    .any(|word| label.starts_with(word))
    {
        return Err("Sensitive control stopped.".into());
    }
    resolve(&t.id)?;
    if cancelled()
        || interrupted()
        || !hit(t.hwnd, pt)
        || unsafe { GetForegroundWindow() } != t.hwnd
    {
        return Err(STOP.into());
    }
    invoke
        .invoke()
        .map_err(|_| "Button activation was not confirmed. Check the target.")?;
    Ok(true)
}

pub fn execute_while(
    id: &str,
    frame: &[u8],
    action: &Value,
    cancelled: &dyn Fn() -> bool,
) -> Result<()> {
    let _guard = EXECUTE
        .try_lock()
        .map_err(|_| "Another computer action is in progress.")?;
    let t = resolve(id)?;
    let (point, events) = inputs(&t.rect, action)?;
    if cancelled() || interrupted() || frame.is_empty() || capture(id)? != frame || cancelled() {
        return Err(
            "Input or window content changed since the preview. Capture a new frame.".into(),
        );
    }
    // Never take the foreground from an unrelated app or retry an input.
    unsafe {
        let fg = GetForegroundWindow();
        if fg != t.hwnd {
            let mut pid = 0;
            GetWindowThreadProcessId(fg, &mut pid);
            if pid != std::process::id()
                || cancelled()
                || interrupted()
                || SetForegroundWindow(t.hwnd) == 0
            {
                return Err(STOP.into());
            }
            thread::sleep(Duration::from_millis(80));
        }
        resolve(id)?;
        if GetForegroundWindow() != t.hwnd || cancelled() || interrupted() {
            return Err(STOP.into());
        }
        let mut info = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        if GetGUIThreadInfo(0, &mut info) == 0
            || info.hwndActive != t.hwnd
            || !info.hwndCapture.is_null()
            || !info.hwndMenuOwner.is_null()
            || !info.hwndMoveSize.is_null()
        {
            return Err(STOP.into());
        }
        if let Some(pt) = point {
            if !hit(t.hwnd, pt) {
                return Err(STOP.into());
            }
            if action["kind"] == "click" && invoke_button(&t, pt, cancelled)? {
                return Ok(());
            }
            let mut cursor = POINT::default();
            if cancelled()
                || !hit(t.hwnd, pt)
                || SetCursorPos(pt.x, pt.y) == 0
                || GetCursorPos(&mut cursor) == 0
                || cursor.x != pt.x
                || cursor.y != pt.y
                || !hit(t.hwnd, cursor)
            {
                return Err(STOP.into());
            }
        } else if info.hwndFocus.is_null()
            || GetAncestor(info.hwndFocus, GA_ROOT) != t.hwnd
            || password_field(info.hwndFocus)
        {
            return Err(STOP.into());
        }
        if cancelled() || interrupted() || GetForegroundWindow() != t.hwnd {
            return Err(STOP.into());
        }
        let sent = SendInput(
            events.len() as u32,
            events.as_ptr(),
            size_of::<INPUT>() as i32,
        );
        if sent as usize != events.len() {
            return Err("Input may be incomplete. Review the app before continuing.".into());
        }
    }
    Ok(())
}

struct Automation {
    client: uiautomation::UIAutomation,
    _com: Apartment,
}
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::System::Com::CoUninitialize() }
    }
}
fn automation() -> Result<Automation> {
    use windows_sys::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
    if unsafe { CoInitializeEx(null_mut(), COINIT_MULTITHREADED as u32) } < 0 {
        return Err("Windows accessibility unavailable.".into());
    }
    let com = Apartment;
    let client = uiautomation::UIAutomation::new_direct()
        .map_err(|_| "Windows accessibility unavailable.")?;
    Ok(Automation { client, _com: com })
}
/// Keep the accessibility walk scoped to the selected window. Capture names
/// and hit points only, never the value pattern or raw text of editable fields.
pub fn labels(id: &str) -> Result<Vec<Value>> {
    use std::collections::VecDeque;
    use uiautomation::types::Handle;
    let t = resolve(id)?;
    let scope = automation()?;
    let auto = &scope.client;
    let Ok(root) = auto.element_from_handle(Handle::from(t.hwnd as isize)) else {
        return Ok(vec![]);
    };
    let Ok(walker) = auto.get_control_view_walker() else {
        return Ok(vec![]);
    };
    let mut nodes = VecDeque::from([root]);
    let mut output = Vec::new();
    let mut count = 0;
    let until = std::time::Instant::now() + Duration::from_millis(850);
    while let Some(parent) = nodes.pop_front() {
        if count >= 160 || output.len() >= 64 || std::time::Instant::now() > until {
            break;
        }
        let mut next = walker.get_first_child(&parent);
        while let Ok(child) = next {
            count += 1;
            if count > 160 || output.len() >= 64 || std::time::Instant::now() > until {
                break;
            }
            next = walker.get_next_sibling(&child);
            if child.is_offscreen().unwrap_or(true) {
                continue;
            }
            if child.is_password().unwrap_or(false) {
                return Err("A password control is visible. Close the sensitive view.".into());
            }
            if let (Ok(r), Ok(kind)) = (child.get_bounding_rectangle(), child.get_control_type()) {
                let role = format!("{kind:?}");
                let within = |a, b, start, end| a >= start && b <= end && b > a;
                if within(r.get_left(), r.get_right(), t.rect.left, t.rect.right)
                    && within(r.get_top(), r.get_bottom(), t.rect.top, t.rect.bottom)
                    && matches!(
                        role.as_str(),
                        "Button"
                            | "CheckBox"
                            | "RadioButton"
                            | "MenuItem"
                            | "TabItem"
                            | "Hyperlink"
                            | "ComboBox"
                            | "ListItem"
                            | "TreeItem"
                    )
                    && let Ok(name) = child.get_name()
                    && !name.is_empty()
                    && name.len() <= 128
                    && !blocked(&name)
                {
                    let center = |a: i32, b: i32, start: i32, end: i32| {
                        ((a - start) + (b - start)) * 500 / (end - start)
                    };
                    output.push(json!({"role":role,"label":name,
                        "x":center(r.get_left(),r.get_right(),t.rect.left,t.rect.right),
                        "y":center(r.get_top(),r.get_bottom(),t.rect.top,t.rect.bottom)}));
                }
            }
            nodes.push_back(child);
        }
    }
    resolve(id)?;
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn voice_typing_never_sends_a_shortcut_without_an_active_target() {
        assert!(voice_typing(null_mut()).unwrap_err().contains("Win + H"));
    }
    #[test]
    fn coordinates_clamp_to_last_visible_pixel_and_reject_outside() {
        let r = RECT {
            left: -1920,
            top: -400,
            right: 0,
            bottom: 600,
        };
        for (x, y) in [(0, 0), (500, 500), (1000, 1000)] {
            let (pt, events) = inputs(&r, &json!({"kind":"click","x":x,"y":y})).unwrap();
            let p = pt.unwrap();
            assert!((r.left..r.right).contains(&p.x) && (r.top..r.bottom).contains(&p.y));
            assert_eq!(events.len(), 2);
        }
        assert_eq!(position(&json!(1000), -1920, 0).unwrap(), -1);
        for bad in [json!(-1), json!(1001), json!(1.5), json!("50"), Value::Null] {
            assert!(position(&bad, 0, 960).is_err());
        }
    }
    #[test]
    fn accepts_single_actions_only() {
        let r = RECT {
            left: 0,
            top: 0,
            right: 300,
            bottom: 200,
        };
        for bad in [
            json!({"kind":"key","key":"Ctrl+V"}),
            json!({"kind":"type","text":"a\nb"}),
            json!({"kind":"scroll","x":0,"y":50,"delta":9}),
            json!({"kind":"type","text":"x".repeat(241)}),
            json!({"kind":"click","x":10,"y":10,"sensitive":true}),
            json!({"kind":"click"}),
            json!({"kind":"command"}),
        ] {
            assert!(inputs(&r, &bad).is_err())
        }
        let (_, unicode) = inputs(&r, &json!({"kind":"type","text":"x🌐"})).unwrap();
        assert_eq!(unicode.len(), 6);
        assert!(blocked("Password manager"));
        assert!(blocked("Windows Terminal"));
        assert!(!blocked("Notes - Notepad"));
    }
}
