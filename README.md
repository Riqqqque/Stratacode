<p align="center"><img src="icons/cloud.svg" width="76" alt=""></p>
<h1 align="center">Stratacode</h1>
<p align="center"><strong>One workspace for your code, conversations and agent teams.</strong><br>Work on Windows. Pick up the same thread on Android.</p>

<p align="center">
<a href="https://github.com/Riqqqque/Stratacode/releases/latest/download/Stratacode-Setup.exe"><img alt="Install for Windows x64" src="https://img.shields.io/badge/Windows_x64-Download-86efdc?style=for-the-badge&labelColor=172329"></a>
<a href="https://github.com/Riqqqque/Stratacode/releases/download/v0.5.12/Stratacode-Android.apk"><img alt="Download signed Android APK" src="https://img.shields.io/badge/Android_9%2B-Signed_APK-86efdc?style=for-the-badge&labelColor=172329"></a>
</p>

<p align="center"><a href="https://github.com/Riqqqque/Stratacode/wiki"><strong>Read the handbook</strong></a> · <a href="https://github.com/Riqqqque/Stratacode/wiki/Quickstart">First project</a> · <a href="https://github.com/Riqqqque/Stratacode/wiki/Commands">Commands</a> · <a href="https://github.com/Riqqqque/Stratacode/releases/latest">Release notes &amp; checksums</a></p>

![Stratacode showing a project, a draft prompt, the model picker and the usage meter](docs/images/workspace.png)

Stratacode keeps your projects and conversation history on the computer running the workspace. Choose a model for each chat, ask a second model to review a decision, or compare independent implementations in separate Git worktrees. Remote models receive the context they need to work. Your provider’s billing and data policies apply.

## Start with one folder

1. [Install Stratacode for Windows x64](https://github.com/Riqqqque/Stratacode/releases/latest/download/Stratacode-Setup.exe). The installer is unsigned. Check its SHA-256 against the [published checksums](https://github.com/Riqqqque/Stratacode/releases/latest/download/SHA256SUMS.txt).
2. Open **Settings → Providers**. Connect [Codex CLI, Claude Code, OpenCode or OpenRouter](https://github.com/Riqqqque/Stratacode/wiki/Providers). A subscription and a paid API key are separate billing routes.
3. Use **Projects +** to open a folder. Check the model and permissions before sending. **Full access** can allow commands outside that folder.

Try this first in a trusted project.

> Trace one keyboard shortcut from the keypress to the action. Show me the files involved, suggest a regression test and wait before editing.

### Updating

Starting with Windows v0.5.12, choose **Update & restart** in the sidebar when a release is available. Finish terminal commands first. Stratacode checks the download and restarts if the workspace is idle. If you see **Restart to update**, choose it when your chats finish. A prepared update also installs the next time you quit or start Stratacode, including after a Windows restart. The installed app keeps the previous version as a backup and removes older ones. Older versions can use the [Windows installer](https://github.com/Riqqqque/Stratacode/releases/latest/download/Stratacode-Setup.exe) to get this button.

On Android, open the [latest signed APK](https://github.com/Riqqqque/Stratacode/releases/download/v0.5.12/Stratacode-Android.apk) and approve the system update prompt. The latest Android companion is 0.5.12. Use this link if the phone reports that it cannot find an update during a Windows-only release.

## A second opinion, or a second implementation?

<table>
<tr><td width="50%" valign="top">

**One change, several perspectives**

[Project teams](https://github.com/Riqqqque/Stratacode/wiki/Teams) let the orchestrator edit while workers investigate and a senior advisor reviews difficult choices. Start with **Automatic** to avoid calling every role on routine questions.

<img src="docs/images/team.png" alt="Project settings with the three agent roles and master instruction">

</td><td width="50%" valign="top">

**Work that repeats**

[Scheduled tasks](https://github.com/Riqqqque/Stratacode/wiki/Automation) can check a flaky test suite, triage issues or leave a report in another chat. Choose the machine and workspace, then test the task before leaving it unattended.

<img src="docs/images/schedule.png" alt="Scheduled task templates in Stratacode">

</td></tr>
</table>

| When you want to… | Start here |
| --- | --- |
| Improve a rough prompt before sending | [`/polish`](https://github.com/Riqqqque/Stratacode/wiki/Commands#clean-up-a-draft) |
| Try two approaches without mixing edits | [`/compete`](https://github.com/Riqqqque/Stratacode/wiki/Commands#compare-independent-solutions) |
| Keep a goal active, or wake up to a report | [`/persistent` and `/overnight`](https://github.com/Riqqqque/Stratacode/wiki/Commands) |
| Switch providers while keeping context | [Conversation handoff](https://github.com/Riqqqque/Stratacode/wiki/Teams#switch-providers-mid-chat) |
| Understand quota forecasts and API costs | [Usage and billing](https://github.com/Riqqqque/Stratacode/wiki/Usage) |
| Review changes, connect tools or open an assistant | [Workspace tour](https://github.com/Riqqqque/Stratacode/wiki/Workspace) |
| Pair a phone, update or recover from a disconnect | [Android and updates](https://github.com/Riqqqque/Stratacode/wiki/Mobile) · [Troubleshooting](https://github.com/Riqqqque/Stratacode/wiki/Troubleshooting) |

## Privacy

Stratacode sends no product analytics. Prompts and the context you attach go to the providers you choose, under their own terms. The app contacts GitHub to check for updates.

## What changed from T3 Code?

Stratacode is an independent fork of [T3 Code 0.1.17](https://github.com/pingdotgg/t3code/tree/v0.1.17). It keeps the conversation interface, provider integrations, terminal, diffs and worktrees. These are the main changes in this fork, relative to that starting point.

| Area | Stratacode’s approach |
| --- | --- |
| Navigation | Separate **Projects** and **Chats**, expandable project groups, a cloud start screen and a compact allowance meter. |
| Coordination | Project-specific roles, shared instructions and a choice between on-demand help and a team on every eligible prompt. |
| Experiments | Local prompt cleanup, worktree comparisons and goal commands for supported connections. |
| Spending | OpenRouter model selection, key spend and balance when available, plus a manual restart safeguard for interrupted managed OpenRouter turns. |
| Distribution | A Windows installer with install-on-exit updates and a signed Android companion that connects to your computer. |

Screenshots show the v0.5.11 interface with sample project and usage data. Available models depend on your accounts. Grok Build downloads the official Cursor SDK from npm the first time you sign in.

[Build from source](https://github.com/Riqqqque/Stratacode/wiki/Building) · [Report an issue](https://github.com/Riqqqque/Stratacode/issues) · [MIT license](desktop/LICENSE) · [Trademark notice](desktop/TRADEMARK.md)

Stratacode is not affiliated with or endorsed by T3 Tools, Inc. The original prototype used [T3 Code](https://github.com/pingdotgg/t3code/tree/efc867469aa92f6642519b8989e9ef5a8612633f) turn handling and Git path decoding, and [Lobe Icons](https://github.com/lobehub/lobe-icons) provider marks. Trademarks belong to their respective owners.
