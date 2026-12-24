# Work on Stratacode in Stratacode

## Start a change

1. Add the source folder containing `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, `src` and `ui`. Keep your application data and scratch directories outside this folder. The portable executable in `dist` is a build output.
2. Open a code chat and choose **Run settings → Checks → Stratacode**. Use a trusted copy. Build scripts and tests run under your Windows account and can access files and services outside the worktree.
3. Describe the desired behavior and its acceptance checks. For example, ask for a specific change to `@ui/menus.js` and name the keyboard behavior to preserve. Keep related requirements together. Use the project instructions for lasting conventions.
4. Inspect the integrated diff and check results. Use the integration path in the result panel to review the exact files. Keep existing edits in the original folder intact when bringing back reviewed changes.

For Git projects with commits, each run starts from the selected project's committed HEAD. Ordinary folders and repositories awaiting their first commit use an immutable local snapshot of eligible files. The snapshot includes the Windows build icon as a binary input. Change the artwork through `icons/cloud.svg`. Generated outputs, local profiles, private notes and ignored files are excluded from the uncommitted snapshot. Keep sensitive content out of ordinary source files.

## What the preset runs

Install Git, Node.js and the Rust MSVC toolchain with C++ build tools and the Windows SDK. The locked dependencies must already be available in Cargo's local cache. The preset checks the diff, checks JavaScript syntax under `ui` with `node --check`, then runs the Rust engine suite.

```powershell
cargo test --offline --locked --no-default-features -j 1
```

It uses a temporary Cargo target, one build job, one test thread and a ten-minute timeout for the preset. The Windows job caps each process at 1,900 MiB and the group at 3,000 MiB. The launcher clears inherited API keys, live test switches and fixture settings. Cargo resolves dependencies offline. Generated code still has ordinary user access. A missing cached dependency or failing test blocks review. Reproduce a failure in the integration copy with the command above or with `node --check` and the indicated script.

The preset excludes the desktop feature, ignored integration fixtures and live provider tests. It cannot verify the rendered UI. For menu changes, run `node tests/menus.cjs` with Edge and `playwright-core` available. For desktop changes, check a separate build with a disposable absolute `STRATACODE_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER`. Confirm the modified flows at normal and minimum window sizes. Keep real profiles, API keys and scheduled tasks out of the test.

## Build, update and recover

After reviewing and applying the patch, use the Windows desktop toolchain with WebView2. For artwork changes, regenerate the icon before building. See [icon checks and refresh](icons.md).

```powershell
pwsh -NoProfile -File tools/Update-Icon.ps1 -Action Generate
cargo fmt --check
cargo rustc --offline --locked -j 1 -- -C opt-level=2
Get-FileHash -LiteralPath target/debug/stratacode.exe -Algorithm SHA256
```

These commands assume the default target directory. The desktop build compiles Windows bindings that can require more memory than the engine-only preset permits. Keep desktop builds separate and use the approved resource limits.

Only install with authorization. Finish active work and close the previous instance first. Preserve the old executable, lockfile, icon, shortcuts and a consistent copy of the closed profile. Stage the tested binary beside `dist/Stratacode.exe`, verify its SHA-256 against the tested file, then replace the stable executable. For icon changes, run the explicit refresh step in the original checkout. Check both shortcut targets, the taskbar image and the installed file hash. Open the app and verify a disposable chat before resuming real work.

If startup or verification fails, close the app, restore the saved executable and icon files, then verify the shortcuts again. Use a matching backup for any incompatible database change. Keep the newer profile separately so rollback cannot discard recent conversations.
