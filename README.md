<p align="center"><img src="icons/cloud.svg" width="108" alt="Stratacode"></p>
<h1 align="center">Stratacode</h1>
<p align="center">A local coding workspace for Windows with an Android companion.</p>
<p align="center">
  <a href="https://github.com/Riqqqque/Stratacode/releases/latest/download/Stratacode-Setup.exe"><strong>Install for Windows</strong></a> &nbsp; · &nbsp;
  <a href="https://github.com/Riqqqque/Stratacode/releases/download/v0.5.9/Stratacode-Android.apk"><strong>Download Android</strong></a> &nbsp; · &nbsp;
  <a href="https://github.com/Riqqqque/Stratacode/releases/latest">Release notes and checksums</a>
</p>

Stratacode is an independent, unofficial fork based on [T3 Code 0.1.17](https://github.com/pingdotgg/t3code/tree/v0.1.17). It is not affiliated with or endorsed by T3 Tools, Inc. The upstream [MIT license](desktop/LICENSE) and [trademark notice](desktop/TRADEMARK.md) are included.

## Getting started

Run **[Stratacode-Setup.exe](https://github.com/Riqqqque/Stratacode/releases/latest/download/Stratacode-Setup.exe)** on Windows x64. Setup installs for your account and adds Stratacode to the Start menu. You can also choose a desktop shortcut. Windows may show an unknown publisher warning because the installer is unsigned. Compare its SHA-256 with the release checksum before opening it.

Each person runs their own desktop and connects their own accounts. The public build excludes the optional Cursor SDK.

Choose **Start**. ChatGPT needs [Codex CLI](https://developers.openai.com/codex/cli/), Claude needs [Claude Code](https://code.claude.com/docs/en/setup), and OpenCode needs [OpenCode](https://opencode.ai/docs/). Install the tool on the computer running the chat. When offered, **Install Codex and connect** handles setup for you. Otherwise follow the installation guide, restart Stratacode if the command is still missing, and choose **Check again**. Adding folders from session history and reading provider usage are optional.

- Use **Projects +** to open a local folder. Hover over its name to set the default orchestrator and master instruction. The default applies to new chats. An existing chat keeps its selected model.
- Start with **New chat** at the top left. Search chats above the project list. Open several projects at once or use the double chevrons to expand and collapse them all.
- Use **Chats +** to work without a project. The conversation shows which computer is running it.
- Type `/polish` before or after a draft for a local English cleanup. Review and edit the result before sending.
- Open **Agents** in the upper right to inspect the current conversation and its provider-reported subagents.
- Open **Usage** to choose which providers can supply usage data. Provider account terms and charges still apply.

### Longer tasks

- Use `/persistent` with a task to set a continuing goal on a supported connection. Use `/overnight` for a goal that asks for a verification report. Work starts immediately. Keep the computer awake and check the active goal before leaving it unattended.
- Use `/compete` to compare separate approaches in Git worktrees. Each run consumes its own allowance or API credits.
- Review the permission level in each chat. Full access lets the agent work outside the project. Choose a restricted mode for unfamiliar code.

## Connect your phone

1. Install the [Android companion](android) on Android 9 or newer. The desktop runs the work, so leave it awake and running.
2. Open **Settings → Sharing & access** on Windows. Enable network access and select an address your phone can reach. To use mobile data, connect both devices to the same [Tailscale network](https://tailscale.com/download) and choose the Tailscale IPv4 address. Allow the app on that adapter if Windows Firewall blocks it. Keep the server port off the public internet.
3. Choose **Create link**, select the minimum permissions you need and scan the private QR code in the Android app. If you originally paired with a home Wi-Fi address, pair once with the Tailscale address for use away from home. Revoke lost devices in **Sharing & access**.

When another Codex client holds the conversation, Stratacode tries the original thread first. For a new message it can continue from a verified, completed copy of the saved conversation in the same Stratacode chat. Later messages in the two clients are independent. Let any running turn finish before switching.

## Updates

**Windows 0.5.9 and later** checks for stable releases automatically. In **Settings → About**, choose **Check for Updates**, then **Install on exit**. Keep the app open until the download is verified and marked **Queued for exit**. Finish your work, quit Stratacode (use the tray menu if **Keep running on close** is enabled), then give it a moment before reopening. Your profile stays on this PC. The previous installation stays in a neighboring `.stratacode-update-*\previous` folder.

Use a dedicated, writable folder with a short path. Keep your projects outside the app folder. The Windows updater checks the release size and GitHub SHA-256 digest before unpacking. Windows builds are unsigned. The public package excludes the optional Cursor SDK.

**Coming from a portable copy?** Quit Stratacode, run Setup and open it from the Start menu. Your existing profile stays on this computer. Update any shortcuts or firewall rules that still point to the old executable. The Windows ZIP under release assets is used by the in-app updater. You don't need to extract it to install the app.

On Android, choose **Check for updates** from the app menu. Download the signed APK and let Android install it over your current release. Older personal debug builds use a different signing key and need a one-time uninstall and pairing.

## Project teams

Under **Project settings → Chats and agents**, choose a **Senior advisor**, a **Sub-agent model**, or both. Set the number of workers and turn on **Use project team**. Review and re-enable the team after changing supporting models or the worker count.

**Automatic** lets the orchestrator handle routine requests directly. On a new direct prompt it can ask for one focused batch of workers, a senior review, or both through the project team tool. The worker count is a ceiling. The orchestrator can ask for review later in the same turn if new risks emerge. This requires access to Stratacode's orchestration MCP tools. Each requested role starts a separate session with its own input costs.

**Every prompt** runs all selected workers first, sends their reports to the selected senior advisor for review and gives the results to the chat model on each eligible request. The orchestrator edits and verifies the work. The team supports 1–12 workers with up to four running at once. Each configured worker and the advisor add a call. Scheduled prompts, resumed turns and nested agents do not launch another project team.

Open **Agents** to read the individual reports and available token counts. A requested model is shown separately from any model identifier returned by the provider. If a selected role fails, check the configured account and model before trying again.

## OpenRouter and spending

Connect a key in **Settings → Providers → OpenRouter**. Choose **OpenRouter · API** in the chat model picker for a coding session. Projects can also use OpenRouter for text-only worker reports and senior reviews. These reports receive the assignment and relevant context without direct access to the checkout.

The lower-left meter shows key spending and account balance where available. Account totals can include other apps. Checking the meter does not submit a prompt. Each paid turn can involve multiple requests as a model uses tools and reads results. A parent can also wake up to process a worker’s result. These calls are billed separately from subscriptions.

## Scheduled tasks

Open **Scheduled tasks → New task**. Choose a machine, project, instructions and schedule. Start a new thread each run to select a model and permissions, or target a conversation to follow its current settings. You can run a task manually, edit it, pause it or delete it.

- Run once, at fixed times, at intervals or on a webhook. An optional gate script must exit successfully before a run can start.
- For fixed times, **Catch up after downtime** runs the most recent missed occurrence once. Check the latest status, run count and next start in the task list.
- Choose **Add chat delivery instruction** to ask a tool-enabled model to queue a message in another chat on the same machine. Edit the prompt to say when to send it. The receiving chat can start a separate, billable turn.
- Leave the machine awake with the server running. On Windows, right-click the tray icon for **Keep running on close** and **Start on Windows sign-in**. Both are optional. **Quit Stratacode** stops the local server.

## Assistants

Open **Assistants** to switch between Dot, Claude Duet and Grok web. The desktop app uses separate browser profiles. Access and sign-in depend on each service. If a sign-in method requires a regular browser, use **Open in browser**. The **Grok Bot** tab prepares a draft for the installed app, where you review and send it.

## Build for Windows x64

The [desktop workspace](desktop) contains the Electron shell, web client, server and shared packages. Use Node 26.14.0, pnpm 12.30.1 and Git. The [packager](desktop/scripts/stratacode-windows.mjs) checks both runtime archive hashes from [T3 Code 0.1.17 for Windows x64](https://github.com/pingdotgg/t3code/releases/tag/v0.1.17) before extracting dependencies.

Run the following PowerShell commands from the repository root. Choose a new output directory for each build.

```powershell
$kit = Join-Path $PWD ".local/desktop-kit"
$runtime = Join-Path $PWD ".local/openrouter-runtime"
$out = Join-Path $PWD ".local/build-0.5.10"
npm install --prefix $kit --save-exact "@electron/asar@4.2.0" rcedit@5.0.2
npm install --prefix $runtime --ignore-scripts --save-exact "@earendil-works/pi-coding-agent@1.11.0"

Set-Location desktop
$env:APP_VERSION = "0.5.10"
$env:STRATACODE_PUBLIC_BUILD = "1"
$env:T3CODE_WEB_SOURCEMAP = "0"
$env:PNPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS = "false"
$env:PNPM_CONFIG_PM_ON_FAIL = "ignore"
pnpm --filter "@t3tools/monorepo" --filter "@t3tools/desktop..." --filter "@t3tools/web..." --filter "t3..." --filter "@t3tools/scripts..." --filter "@t3tools/oxlint-plugin-t3code..." install --frozen-lockfile
$vp = Join-Path $PWD "node_modules/.bin/vp.cmd"
Push-Location apps/desktop
node scripts/ensure-electron-runtime.mjs
node scripts/build-preview-annotation-css.mjs
& $vp pack
Pop-Location
Push-Location apps/server
& $vp pack
Pop-Location
Push-Location apps/web
& $vp build
Pop-Location
node scripts/stratacode-windows.mjs $kit $out
Set-Location ..
# Inno Setup 6. Install the compiler separately if needed.
& "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" "/DPackageDir=$out\Stratacode" windows\Stratacode.iss
```

The installer is written to `.local/installer/Stratacode-Setup.exe`. Publish it alongside the matching `Stratacode-Windows-x64.zip` for existing clients and include both files in the release checksums.

For a custom installation, pass the upstream resources directory as a third argument. Keep the complete Stratacode directory together when moving the executable. This workspace focuses on desktop development and omits unrelated upstream apps, deployment services and private configuration.

The original prototype used turn handling and Git path decoding from [T3 Code](https://github.com/pingdotgg/t3code/tree/efc867469aa92f6642519b8989e9ef5a8612633f) and provider marks from [Lobe Icons](https://github.com/lobehub/lobe-icons). Trademarks belong to their respective owners.
