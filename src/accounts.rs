//! User-initiated vendor CLI handoff. Discovery never starts a process.
use serde_json::{Value, json};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

struct Tool {
    id: &'static str,
    binary: &'static str,
    docs: &'static str,
    login: &'static [&'static str],
    status: Option<&'static [&'static str]>,
}

const TOOLS: &[Tool] = &[
    Tool {
        id: "codex",
        binary: "codex",
        docs: "https://developers.openai.com/codex/auth/",
        login: &["login"],
        status: None, // Uses the existing ChatGPT account and quota read.
    },
    Tool {
        id: "claude",
        binary: "claude",
        docs: "https://code.claude.com/docs/en/cli-reference",
        login: &["auth", "login"],
        status: Some(&["auth", "status"]),
    },
    Tool {
        id: "antigravity",
        binary: "agy",
        docs: "https://antigravity.google/docs/install/?tab=cli",
        login: &["login"],
        status: Some(&["login", "--status"]),
    },
    Tool {
        id: "opencode",
        binary: "opencode",
        docs: "https://opencode.ai/docs/cli/providers/",
        login: &["auth", "login"],
        status: None,
    },
    Tool {
        id: "grok",
        binary: "grok",
        docs: "https://docs.grok.com/build/overview",
        login: &["--no-auto-update", "login"],
        status: None,
    },
    Tool {
        id: "musecode",
        binary: "muse",
        docs: "https://dev.meta.ai/docs/muse-code/auth",
        login: &["login"],
        status: None,
    },
];

fn lookup(id: &str) -> Result<&'static Tool, String> {
    TOOLS
        .iter()
        .find(|t| t.id == id)
        .ok_or_else(|| "Unknown account tool.".into())
}

fn absolute(name: &str) -> Option<PathBuf> {
    env::var_os(name)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
}

// Match only exact installation directories, never a project, a PATH-relative
// entry, a script wrapper, or a junction to an unrelated directory.
fn install_dirs(name: &str) -> Vec<PathBuf> {
    let mut dirs = vec![];
    if let Some(home) = absolute("USERPROFILE") {
        dirs.extend(portable_dirs(&home));
        dirs.push(home.join(format!(".{name}")).join("bin"));
    }
    for base in [
        absolute("PROGRAMFILES"),
        absolute("LOCALAPPDATA"),
        absolute("LOCALAPPDATA").map(|p| p.join("Programs")),
    ]
    .into_iter()
    .flatten()
    {
        let app = base.join(name);
        dirs.push(app.join("bin"));
        dirs.push(app);
    }
    dirs
}

fn portable_dirs(home: &Path) -> [PathBuf; 2] {
    let local = home.join(".local");
    [
        local.join("share").join("Stratacode").join("bin"),
        local.join("bin"),
    ]
}

fn in_dirs(dir: &Path, installs: &[PathBuf]) -> bool {
    dir.is_absolute()
        && installs
            .iter()
            .any(|p| p.as_os_str().eq_ignore_ascii_case(dir.as_os_str()))
}

#[cfg(windows)]
fn native(path: &Path) -> bool {
    use std::{
        io::{Read, Seek, SeekFrom},
        os::windows::fs::MetadataExt,
    };
    // Check top down, before following a potentially redirected ancestor.
    for component in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        let Ok(meta) = component.symlink_metadata() else {
            return false;
        };
        if meta.file_attributes() & 0x400 != 0 {
            // FILE_ATTRIBUTE_REPARSE_POINT
            return false;
        }
    }
    // Check the PE signature as well as the DOS stub. A renamed script or
    // text shim must not surface as an installed Windows executable.
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut header = [0; 64];
    if file.read_exact(&mut header).is_err() || &header[..2] != b"MZ" {
        return false;
    }
    let offset = u32::from_le_bytes(header[60..64].try_into().unwrap());
    let mut signature = [0; 4];
    file.seek(SeekFrom::Start(offset.into())).is_ok()
        && file.read_exact(&mut signature).is_ok()
        && signature == *b"PE\0\0"
}

#[cfg(windows)]
fn portable(home: &Path, binary: &str) -> Option<PathBuf> {
    if binary == "opencode" {
        let bundled = home
            .join("Applications")
            .join("OpenCode")
            .join("opencode-cli.exe");
        if native(&bundled) {
            return Some(bundled);
        }
    }
    portable_dirs(home)
        .into_iter()
        .map(|dir| dir.join(format!("{binary}.exe")))
        .find(|path| native(path))
}

#[cfg(windows)]
fn discover(tool: &Tool) -> Option<PathBuf> {
    let dirs = install_dirs(tool.binary);
    if tool.id == "codex" {
        let exe = crate::providers::native_cli()?;
        let dir = exe.parent()?;
        // The provider also checks the registered Store package, outside PATH.
        let packaged = crate::providers::packaged_cli().as_ref() == Some(&exe);
        return (packaged || (in_dirs(dir, &dirs) && native(&exe))).then_some(exe);
    }
    if let Some(exe) = absolute("USERPROFILE").and_then(|home| portable(&home, tool.binary)) {
        return Some(exe);
    }
    env::split_paths(&env::var_os("PATH")?)
        .filter(|p| in_dirs(p, &dirs))
        .map(|p| p.join(format!("{}.exe", tool.binary)))
        .find(|p| native(p))
}

#[cfg(not(windows))]
fn discover(_: &Tool) -> Option<PathBuf> {
    None
}

pub(crate) fn generate(
    id: &str,
    model: &str,
    prompt: &str,
    cancel: &dyn Fn() -> bool,
) -> Result<String, String> {
    let args = crate::acp::args(id).ok_or("Unsupported account.")?;
    let exe = discover(lookup(id)?).ok_or("CLI not found. Check Providers before trying again.")?;
    crate::acp::ask(&exe, args, prompt, model, cancel).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_tools() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut list = json!({});
        for tool in TOOLS {
            list[tool.id] = json!({
                "installed": discover(tool).is_some(),
                "acp": crate::acp::args(tool.id).is_some(),
                "canCheck": tool.id == "codex" || tool.status.is_some()
            });
        }
        list
    })
    .await
    .map_err(|_| "Account discovery interrupted.".into())
}

#[tauri::command]
pub async fn account_action(id: String, action: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || dispatch(lookup(&id)?, &action))
        .await
        .map_err(|_| "Account action interrupted.".to_string())?
}

fn dispatch(tool: &Tool, action: &str) -> Result<String, String> {
    let args = match action {
        "docs" => {
            let root = absolute("SystemRoot").ok_or("Windows shell unavailable.")?;
            Command::new(root.join("explorer.exe"))
                .current_dir(root)
                .arg(tool.docs)
                .spawn()
                .map_err(|_| "Could not open provider documentation.")?;
            return Ok("Opened the provider’s documentation.".into());
        }
        "login" => tool.login,
        "open" if tool.id == "grok" => &["--no-auto-update"][..],
        "open" => &[],
        "check" if tool.id == "codex" => &[],
        "check" => tool
            .status
            .ok_or("Check sign-in inside this provider’s CLI.")?,
        _ => return Err("Unknown account action.".into()),
    };
    let exe = discover(tool).ok_or(
        "Native CLI unavailable. Check the official installation instructions and restart Strata.",
    )?;
    if action == "check" && tool.id == "codex" {
        let plan = crate::providers::plan_usage().map_err(
            |_| "Could not verify a personal ChatGPT plan. Check Codex sign-in and connectivity.",
        )?;
        return Ok(if plan["eligible"] == true {
            "ChatGPT subscription verified. Included usage currently available."
        } else {
            "ChatGPT signed in. Subscription usage checks are blocking new turns."
        }
        .into());
    }
    if action == "check" {
        let dir = tempfile::tempdir().map_err(|_| "Could not create a sign-in workspace.")?;
        return check(&exe, args, dir.path());
    }
    let base = absolute("LOCALAPPDATA").ok_or("Windows application data unavailable.")?;
    let dir = handoff(&base, tool.id).ok_or("Could not find an empty provider workspace.")?;
    interactive(&exe, args, &dir)?;
    Ok(match action {
        "login" => "Finish sign-in in the provider’s window.",
        _ => "Opened the CLI in an empty account folder outside your project.",
    }
    .into())
}

// A console may outlive Strata. Reuse an empty directory across launches, but
// preserve and skip anything the user or vendor saves there, including hooks.
fn handoff(base: &Path, id: &str) -> Option<PathBuf> {
    let ensure_dir = |path: &Path| {
        let _ = fs::create_dir(path);
        let Ok(meta) = path.symlink_metadata() else {
            return false;
        };
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return false;
            }
        }
        meta.is_dir()
    };
    let root = base.join("Stratacode-Accounts");
    if !ensure_dir(&root) {
        return None;
    }
    (0..64)
        .map(|slot| root.join(format!("{id}-{slot}")))
        .find(|p| ensure_dir(p) && fs::read_dir(p).is_ok_and(|mut d| d.next().is_none()))
}

// Avoid inheriting API key overrides or shell startup variables from Strata.
pub(crate) fn environment() -> impl Iterator<Item = (&'static str, std::ffi::OsString)> {
    [
        "APPDATA",
        "COMSPEC",
        "HOME",
        "HOMEDRIVE",
        "HOMEPATH",
        "LOCALAPPDATA",
        "PATH",
        "PROGRAMDATA",
        "PROGRAMFILES",
        "SYSTEMROOT",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "WINDIR",
    ]
    .into_iter()
    .filter_map(|key| env::var_os(key).map(|value| (key, value)))
}

fn check(exe: &Path, args: &[&str], dir: &Path) -> Result<String, String> {
    let mut cmd = Command::new(exe);
    cmd.current_dir(dir)
        .args(args)
        .env_clear()
        .envs(environment())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::{
            BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW,
        };
        cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    let mut child = cmd
        .spawn()
        .map_err(|_| "Could not start the sign-in check.")?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(code)) if code.success() => {
                return Ok("CLI reports signed in. Billing and plan are unverified.".into());
            }
            Ok(Some(_)) => {
                return Err("Could not verify sign-in. Open the CLI to check your account.".into());
            }
            Ok(None) if start.elapsed() < Duration::from_secs(12) => {
                std::thread::sleep(Duration::from_millis(80))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Sign-in check timed out or stopped.".into());
            }
        }
    }
}

#[cfg(not(windows))]
fn interactive(_: &Path, _: &[&str], _: &Path) -> Result<(), String> {
    Err("Interactive accounts require Windows.".into())
}

// Tell Windows where to create the new console. Terminal hosts can override
// the requested position. Do not move any existing terminal windows.
#[cfg(windows)]
fn interactive(exe: &Path, args: &[&str], dir: &Path) -> Result<(), String> {
    use std::{
        ffi::OsStr,
        os::windows::{
            ffi::OsStrExt,
            io::{FromRawHandle, OwnedHandle},
        },
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::{
        Foundation::{LPARAM, RECT},
        Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO},
        System::Threading::{
            BELOW_NORMAL_PRIORITY_CLASS, CREATE_NEW_CONSOLE, CREATE_UNICODE_ENVIRONMENT,
            CreateProcessW, PROCESS_INFORMATION, STARTF_USEPOSITION, STARTUPINFOW,
        },
        UI::WindowsAndMessaging::MONITORINFOF_PRIMARY,
    };
    unsafe extern "system" fn monitor(handle: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> i32 {
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if unsafe { GetMonitorInfoW(handle, &mut info) } != 0
            && info.dwFlags & MONITORINFOF_PRIMARY == 0
        {
            // EnumDisplayMonitors invokes the callback synchronously.
            let start = unsafe { &mut *(data as *mut STARTUPINFOW) };
            start.dwFlags |= STARTF_USEPOSITION;
            start.dwX = info.rcWork.left.saturating_add(24) as u32;
            start.dwY = info.rcWork.top.saturating_add(24) as u32;
            return 0;
        }
        1
    }
    let mut startup = STARTUPINFOW {
        cb: size_of::<STARTUPINFOW>() as u32,
        ..Default::default()
    };
    unsafe {
        EnumDisplayMonitors(
            null_mut(),
            null(),
            Some(monitor),
            (&raw mut startup) as LPARAM,
        )
    };
    let wide = |s: &OsStr| s.encode_wide().chain([0]).collect::<Vec<_>>();
    let path = wide(exe.as_os_str());
    let cwd = wide(dir.as_os_str());
    // lpApplicationName is absolute. All arguments are static, single words.
    let mut line = vec![b'"' as u16];
    line.extend(exe.as_os_str().encode_wide());
    line.push(b'"' as u16);
    for arg in args {
        line.push(b' ' as u16);
        line.extend(arg.encode_utf16());
    }
    line.push(0);
    let mut vars = Vec::new();
    for (key, value) in environment() {
        vars.extend(key.encode_utf16());
        vars.push(b'=' as u16);
        vars.extend(wide(&value));
    }
    vars.push(0);
    let mut process = PROCESS_INFORMATION::default();
    // Strings and startup data outlive the call. No inherited handles or
    // redirected streams, so the CLI interacts directly with its own console.
    let started = unsafe {
        CreateProcessW(
            path.as_ptr(),
            line.as_mut_ptr(),
            null(),
            null(),
            0,
            CREATE_NEW_CONSOLE | CREATE_UNICODE_ENVIRONMENT | BELOW_NORMAL_PRIORITY_CLASS,
            vars.as_ptr().cast(),
            cwd.as_ptr(),
            &startup,
            &mut process,
        )
    };
    if started == 0 {
        return Err("Could not open the native CLI.".into());
    }
    // Both handles belong to this call. The vendor owns its console lifetime.
    unsafe {
        drop(OwnedHandle::from_raw_handle(process.hThread));
        drop(OwnedHandle::from_raw_handle(process.hProcess));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handoff_preserves_files_and_never_reopens_user_work() {
        let dir = tempfile::tempdir().unwrap();
        let folder = handoff(dir.path(), "codex").unwrap();
        assert_eq!(handoff(dir.path(), "codex").unwrap(), folder);
        fs::write(folder.join("work.txt"), "keep").unwrap();
        assert_ne!(handoff(dir.path(), "codex").unwrap(), folder);
        assert_eq!(fs::read_to_string(folder.join("work.txt")).unwrap(), "keep");
    }

    #[test]
    fn actions_only_accept_registered_tools_and_fixed_commands() {
        for invalid in [
            "",
            "codex.exe",
            "claude --help",
            "../grok",
            "opencode & calc",
        ] {
            assert!(lookup(invalid).is_err());
        }
        for tool in TOOLS {
            assert!(dispatch(tool, "login --api-key").is_err());
            assert!(tool.docs.starts_with("https://"));
            assert!(
                tool.login
                    .iter()
                    .all(|arg| arg.bytes().all(|b| b.is_ascii_lowercase() || b == b'-'))
            );
            if tool.id != "codex" && tool.status.is_none() {
                assert!(dispatch(tool, "check").is_err());
            }
        }
        assert_eq!(
            lookup("claude").unwrap().status.unwrap(),
            ["auth", "status"]
        );
        assert_eq!(
            lookup("antigravity").unwrap().status.unwrap(),
            ["login", "--status"]
        );
        assert_eq!(lookup("musecode").unwrap().binary, "muse");
    }

    #[cfg(windows)]
    #[test]
    fn native_discovery_rejects_project_paths_and_script_wrappers() {
        let dir = tempfile::tempdir().unwrap();
        let install = dir.path().join("bin");
        fs::create_dir(&install).unwrap();
        let installs = vec![install.clone()];
        assert!(in_dirs(&install, &installs));
        assert!(!in_dirs(Path::new("bin"), &installs));
        assert!(!in_dirs(&install.join("project"), &installs));
        assert!(!in_dirs(&install.join("..").join("bin"), &installs));
        let wrapper = install.join("claude.exe");
        fs::write(&wrapper, "@echo off").unwrap();
        assert!(!native(&wrapper));
    }

    #[cfg(windows)]
    #[test]
    fn portable_locations_are_exact_and_ignore_renamed_scripts() {
        let home = tempfile::tempdir().unwrap();
        let [private, shared] = portable_dirs(home.path());
        assert!(private.ends_with(".local/share/Stratacode/bin"));
        assert!(shared.ends_with(".local/bin"));
        for dir in [&private, &shared] {
            fs::create_dir_all(dir).unwrap();
            fs::write(dir.join("muse.exe"), "MZ fake").unwrap();
            fs::write(dir.join("muse.cmd"), "@echo off").unwrap();
        }
        assert!(portable(home.path(), "muse").is_none());
    }
}
