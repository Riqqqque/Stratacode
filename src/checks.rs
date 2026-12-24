use crate::{store::external, workspace};
use anyhow::{Context, Result, bail, ensure};
use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

#[cfg(windows)]
pub(crate) fn bounded_job(
    child: &std::process::Child,
) -> Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::*;
    // The job belongs to this test run. Closing the last handle stops its descendants.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        ensure!(!raw.is_null(), "Cannot create test job.");
        let handle = OwnedHandle::from_raw_handle(raw);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_PROCESS_MEMORY
            | JOB_OBJECT_LIMIT_JOB_MEMORY;
        limits.ProcessMemoryLimit = 1900 * 1024 * 1024;
        limits.JobMemoryLimit = 3000 * 1024 * 1024;
        ensure!(
            SetInformationJobObject(
                raw,
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&limits) as u32
            ) != 0
                && AssignProcessToJobObject(raw, child.as_raw_handle()) != 0,
            "Cannot bound the child process."
        );
        Ok(handle)
    }
}

pub fn run(dir: &Path, suite: &str, cancel: &dyn Fn() -> bool) -> Result<String> {
    let git = external(workspace::check(dir))?;
    ensure!(!cancel(), "Cancelled.");
    if suite == "strata" {
        let scripts = strata_scripts(dir)?;
        let deadline = Instant::now() + Duration::from_secs(600);
        for script in &scripts {
            let mut node = Command::new("node");
            node.arg("--check").arg(script);
            run_one(
                dir,
                node,
                &format!("node --check {script}"),
                deadline,
                cancel,
            )?;
        }
        let target = tempfile::Builder::new().prefix("strata-check-").tempdir()?;
        let mut cargo = Command::new("cargo");
        cargo
            .args([
                "test",
                "--offline",
                "--locked",
                "--no-default-features",
                "-j",
                "1",
                "--target-dir",
            ])
            .arg(target.path());
        run_one(
            dir,
            cargo,
            "Stratacode engine tests (locked, offline)",
            deadline,
            cancel,
        )?;
        target
            .close()
            .context("Could not remove the temporary Cargo target")?;
        return Ok(format!(
            "{git} · {} UI scripts passed node --check · offline Rust engine tests passed",
            scripts.len()
        ));
    }
    let (exe, args): (&str, &[&str]) = match suite {
        "git" => return Ok(git),
        "cargo" => ("cargo", &["test", "--offline", "-j", "1"]),
        "node" => ("node", &["--test"]),
        "python" => ("python", &["-m", "unittest"]),
        "npm" => {
            if cfg!(windows) {
                ("cmd.exe", &["/d", "/c", "npm.cmd test"])
            } else {
                ("npm", &["test"])
            }
        }
        _ => bail!("Unknown test preset."),
    };
    let mut cmd = Command::new(exe);
    cmd.args(args);
    run_one(
        dir,
        cmd,
        suite,
        Instant::now() + Duration::from_secs(180),
        cancel,
    )?;
    Ok(format!("{git} · {suite} checks exited successfully"))
}

// Recognize the source tree before running any project code. This is a
// usability check, not a substitute for the user's trust decision.
fn strata_scripts(dir: &Path) -> Result<Vec<String>> {
    for name in [
        "Cargo.toml",
        "Cargo.lock",
        "src/main.rs",
        "ui/index.html",
        "ui/app.js",
    ] {
        ensure!(
            external(workspace::checked_path(dir, name))?.is_file(),
            "Stratacode checks require {name} in the project root."
        );
    }
    let config = external(workspace::checked_path(dir, "tauri.conf.json"))?;
    ensure!(
        config.is_file() && config.metadata()?.len() <= 262144,
        "Select the Stratacode source folder containing tauri.conf.json."
    );
    let app: serde_json::Value = serde_json::from_slice(&fs::read(config)?)?;
    ensure!(
        app["identifier"] == "dev.rique.stratacode",
        "Select the Stratacode source folder."
    );
    let mut folders = vec![String::from("ui")];
    let mut scripts = Vec::new();
    let mut entries = 0;
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(dir.join(&folder))? {
            entries += 1;
            ensure!(entries <= 2048, "Too many entries in the UI source folder.");
            let name = entry?
                .file_name()
                .into_string()
                .map_err(|_| anyhow::anyhow!("Invalid UI filename."))?;
            let relative = format!("{folder}/{name}");
            let path = external(workspace::checked_path(dir, &relative))?;
            if path.is_dir() {
                folders.push(relative);
            } else if path
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| matches!(s.to_ascii_lowercase().as_str(), "js" | "mjs" | "cjs"))
            {
                ensure!(path.is_file(), "Expected a regular script file.");
                scripts.push(relative);
            }
        }
    }
    scripts.sort_unstable();
    Ok(scripts)
}

fn run_one(
    dir: &Path,
    mut cmd: Command,
    suite: &str,
    deadline: Instant,
    cancel: &dyn Fn() -> bool,
) -> Result<()> {
    ensure!(!cancel(), "Cancelled.");
    ensure!(Instant::now() < deadline, "Test time limit reached.");
    cmd.current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .env_clear();
    for key in [
        "PATH",
        "SYSTEMROOT",
        "WINDIR",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "TEMP",
        "TMP",
        "HOME",
        "PROGRAMFILES",
        "COMSPEC",
        "PATHEXT",
        "SYSTEMDRIVE",
    ] {
        if let Some(v) = std::env::var_os(key) {
            cmd.env(key, v);
        }
    }
    cmd.env("CI", "1")
        .env("RUST_TEST_THREADS", "1")
        .env("CARGO_BUILD_JOBS", "1")
        .env("RAYON_NUM_THREADS", "1")
        .env("npm_config_offline", "true");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000 | 0x4000);
    }
    let mut child = cmd
        .spawn()
        .with_context(|| format!("Could not start {suite} checks."))?;
    #[cfg(windows)]
    let _job = match bounded_job(&child) {
        Ok(job) => job,
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e);
        }
    };
    loop {
        if let Some(status) = child.try_wait()? {
            ensure!(
                status.success(),
                "{suite} checks failed ({status}). Run the selected command in the integration worktree to inspect output."
            );
            return Ok(());
        }
        if cancel() || Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            bail!("{suite} cancelled or exceeded the test time limit.");
        }
        thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires explicit opt-in to a cold, offline build of the current source snapshot"]
    fn stratacode_snapshot_preset() -> Result<()> {
        if std::env::var("STRATA_SELF_TEST").as_deref() != Ok("1") {
            return Ok(());
        }
        workspace::with_self_checkout(|dir| {
            for omitted in [".local", "CLAUDE.md", "dist", "target", "gen"] {
                ensure!(!dir.join(omitted).exists(), "unexpected {omitted}");
            }
            ensure!(dir.join("icons/icon.ico").is_file(), "missing Windows icon");
            let result = run(dir, "strata", &|| false)?;
            ensure!(result.contains("offline Rust engine tests passed"));
            ensure!(external(workspace::diff(dir))?.is_empty());
            println!("{result}");
            Ok(())
        })
    }

    #[test]
    fn strata_requires_the_right_app_and_includes_nested_ui_scripts() -> Result<()> {
        let root = tempfile::tempdir()?;
        let dir = root.path();
        assert!(strata_scripts(dir).is_err());
        fs::create_dir_all(dir.join("src"))?;
        fs::create_dir_all(dir.join("ui/components"))?;
        for file in [
            "Cargo.toml",
            "Cargo.lock",
            "src/main.rs",
            "ui/index.html",
            "ui/app.js",
            "ui/components/extra script.mjs",
            "ui/support.cjs",
            "ui/style.css",
        ] {
            fs::write(dir.join(file), "")?;
        }
        let config = dir.join("tauri.conf.json");
        fs::write(&config, r#"{"identifier":"another-app"}"#)?;
        assert!(strata_scripts(dir).is_err());
        fs::write(config, r#"{"identifier":"dev.rique.stratacode"}"#)?;
        assert_eq!(
            strata_scripts(dir)?,
            [
                "ui/app.js",
                "ui/components/extra script.mjs",
                "ui/support.cjs"
            ]
        );
        fs::create_dir(dir.join("ui/.ssh"))?;
        assert!(strata_scripts(dir).is_err());
        Ok(())
    }
}
