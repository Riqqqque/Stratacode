<p align="center">
  <img src="docs/contour-motion.gif" width="224" alt="Stratacode’s animated cloud and terminal prompt">
</p>
<h1 align="center">Stratacode</h1>
<p align="center">
  A local-first coding workspace for Windows.<br>
  Give a team of agents a project, follow their work, and review one combined diff.
</p>
<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#your-first-run">First run</a> ·
  <a href="#providers">Providers</a> ·
  <a href="#how-a-run-works">Architecture</a> ·
  <a href="#development">Development</a>
</p>

![Stratacode desktop workspace](docs/showcase.png)

<sub>Desktop preview with example projects and sample usage.</sub>

**Your working folder stays yours.** Stratacode gives workers separate copies, combines their proposed changes, runs the checks you chose and asks for a fresh review. You decide which changes to bring back. The app keeps conversations, instructions and run history on your PC.

## Quick start

Build from the project root in PowerShell on Windows 11. You need Git, a Rust MSVC toolchain with Rust 2024 support, Visual Studio C++ Build Tools, the Windows SDK and WebView2. The desktop UI ships with the Rust binary. There is no frontend server or npm install step.

```powershell
cargo run --locked -j 1
```

You can open the app and explore a manual coding run without a model account. For subscription-backed generation, install the native Codex CLI, sign in through Codex with ChatGPT, then check **Providers** in Stratacode. The app uses the models and reasoning levels available to that account.

## Your first run

1. Choose **New chat** and select a folder. New chats start in **Code**. Choose **Just chat** for a conversation without a project.
2. Open **Run settings**. Pick a provider, worker limit, call budget and check preset. **Diff only** checks the patch. Choose a test suite to exercise behavior.
3. Write one testable requirement per line. Add a file reference such as `@src/main.rs#L5-L12` to prioritize the relevant code. Review the provider and permissions before starting.
4. Open **Team** to inspect assignments, worker attempts and review findings. Send new instructions while the run is active to steer unfinished work.
5. Inspect the **integrated diff** and check results. Open the integration copy in your editor and bring back the changes you want. Stratacode leaves commits, merges and pushes to you.

> [!TIP]
> Try a small change you can verify. Ask for a check that rejects empty project names, then ask for a test that confirms valid names still work.

### Choose the team

| Role | Responsibility |
| --- | --- |
| Orchestrator | Plans the work, orders dependencies and assigns a focus and reasoning effort to each item. |
| Worker | Proposes a bounded edit in a separate worktree. Independent assignments can run in parallel. |
| Senior advisor | Resolves uncertain routing decisions, handles difficult work and can repair a rejected change. |
| Independent review | Examines the combined patch after checks and records evidence for each requirement and follow-up instruction. |

On the ChatGPT route, set **Worker model** to `auto` to let the orchestrator choose among eligible models. Straightforward work can go to a smaller model when the planner expects the same quality. Riskier assignments go to the senior advisor. Enter a specific model ID to choose the worker yourself. The review is a separate call and may use the same model as the senior advisor.

For a specific team size, put **Use 3 agents** on its own line. Subscription and local coding runs support 1–12 workers. If there are more workers than edits, the extra workers investigate separate questions such as failure cases and test coverage. Dependencies can still require sequential work. Planning, retries and review use additional calls. A chat team also needs a final call to combine its answers.

## Providers

| Route | Setup | Behavior |
| --- | --- | --- |
| ChatGPT via Codex | Native Codex CLI and eligible personal sign-in | Subscription checks before dispatch. No automatic switch to a paid provider. |
| llama.cpp | Run a trusted local server on port `8080` and enter its model alias | Local coding runs against the loaded model. |
| Ollama | Run on port `11434` with `OLLAMA_NO_CLOUD=1` and a local model | Requires a server that reports cloud features disabled. |
| OpenRouter | Connect a dedicated capped key for the session and authorize a USD limit | Prepaid teams or a paid worker, senior advisor, or both under a ChatGPT coordinator. One worker at a time. |
| OpenCode, Grok Build, Muse Code, Antigravity | Install the native tool and sign in through **Providers** | Experimental linked coding roles via the Agent Client Protocol (ACP). A manual handoff is also available. |
| Claude Code | Sign in with Claude Code | Manual handoff. Review the prompt and paste the structured reply. For automatic Claude roles, use a separately funded API model. |
| Devin | Manual handoff | Exchange reviewed prompts and structured replies in your own account. |

**Mix providers.** In project or run settings, choose ChatGPT as the coordinator. Enable **Paid senior advisor** and pick a direct OpenRouter model, such as Claude Opus. A paid advisor can receive escalations, repairs and the independent review. The worker has its own separate switch. Check both roles, the shared key limit and the data being sent before confirming. Paid teams are unavailable to scheduled coding tasks.

**Link a CLI to a role.** In a Codex coding team, open the orchestrator, senior advisor or worker menu. Pick a **Linked CLI** entry to use its account default. For a specific model, replace the final `default` in an ID such as `acp:musecode:default` with a model ID supported by that CLI. An unsupported model or unavailable account stops the request. A linked orchestrator needs an explicit worker. Linked runs use one worker at a time and require review before dispatch. They cannot use OpenRouter or run unattended. Regular conversation turns use Codex.

> [!WARNING]
> Linked CLIs manage their own usage and can incur charges. Disable overages, paid API credentials and automatic purchases in the external tool before using a subscription. Stratacode cannot check or enforce these settings. Its call limit counts requests to the CLI. A CLI can make additional calls internally. Stratacode starts the CLI in an empty folder and declines requests for client tools. The CLI's own tools, plugins, storage and permissions remain under its control. Only link trusted installations.

**Accounts.** The CLI launcher checks supported native executables in recognized installation locations. Script wrappers and arbitrary executables in projects are excluded. Sign-in remains in each vendor’s own application. A detected CLI does not establish subscription eligibility. Stratacode cannot guarantee how the external CLI bills a prompt. Use **Setup** to check provider rules and overages.

**Assistants.** Choose Dot or Claude Duet in **Assistants** to open the official site inside the app. Use **Open in browser** if a sign-in flow needs pop-ups or another site. Grok Bot opens its installed desktop app. Availability and features depend on your account and the official client. These views are separate from the agents working on a project.

**Estimate a session.** Open **Providers → Prices & estimates** without a key, or use **Estimate cost** beside paid roles. The estimate uses [OpenRouter’s public prices](https://openrouter.ai/docs/guides/overview/models#pricing-object) and editable assumptions about calls per hour, input, cached input, output and reasoning. Pick a model, number of agents and hours. The presets illustrate possible workloads. Simulated effort changes assumed reasoning volume. It does not change a provider request. Estimates cover one model at a time, using current rates and average prompt length. They exclude other roles, extra retries, cache writes, tool charges, credit purchases and fees. When past usage is complete, compare with your actual average paid cost per call.

<p align="center"><img src="docs/estimate.png" width="540" alt="Price estimator with adjustable agent count, hours and token assumptions"></p>

**Usage and costs.** The call budget includes planning, implementation and review. **Run usage** breaks down calls and reported tokens by role and model. Cached input is part of total input. Token counts cannot establish subscription savings. Account limits are snapshots, and providers determine charges. Check credit settings, disable automatic top-ups and avoid sharing a capped API key with other tools.

## Working across chats

- **Send or queue.** Enter or left-click sends now. Ctrl + Enter or right-click queues a prompt. Shift + Enter adds a line. You can inspect or remove pending prompts. The queue lasts until you close or reload the window. Paid and linked CLI work waits for review.
- **Pin a favorite.** Right-click a project, group or chat to pin it above Projects. Unpin the last entry to hide the section.
- **Organize the sidebar.** Right-click projects, groups and chats for actions. Filter by activity, sort alphabetically or drag entries within a list. Alt + ↑ or ↓ moves the focused entry. **Default** restores the original ordering. Renaming a project changes its display name only.
- **Dictate a draft.** Click the microphone or press Win + H in the prompt. [Windows voice typing](https://support.microsoft.com/en-us/accessibility/windows/use-voice-typing-to-talk-instead-of-type-on-your-pc) sends speech to Microsoft for online recognition. Check names, punctuation and code before you send.
- **Projects and instructions.** Keep a main conversation and focused subchats in each folder. Save project conventions in the project settings. **Master instruction** applies across projects and chats.
- **Chat connections.** Send a note to another conversation. It becomes context for that chat’s next turn. Delivery alone uses no model call.
- **Skills and MCP.** Inspect skills, search tool catalogs and manage shared Codex connections in **Settings**. With agent access enabled, ChatGPT agents can use native tools. Other coding providers can request eligible read-only lookups. A server’s read-only declaration depends on the server.
- **Scheduled tasks.** Start from the clock button or a chat request, review the draft and save it. Background checks require Windows Task Scheduler, a signed-in user and an awake PC. Check **History** for skipped or failed runs.
- **Computer control.** Choose a window and inspect its preview. The helper sends window images and accessible control labels to the model and can act without asking at each step. Hold **Escape** to stop.

Press <kbd>Ctrl</kbd> + <kbd>K</kbd> to search commands, projects and chats. Use <kbd>F6</kbd> to move between panels. The header shows system-wide CPU, GPU and RAM usage while the app is visible.

## How a run works

```mermaid
flowchart LR
    A[Snapshot] --> B[Plan] --> C[Workers]
    C --> D[Combined diff] --> E[Checks]
    E -->|Fail| F[Blocked]
    E -->|Pass| G[Review]
    G -->|First rejection| H[Senior repair] --> D
    G -->|Pass| I[Ready to inspect]
    G -->|Still disputed| F
```

**Tauri** hosts the bundled UI. **Rust** manages provider calls, Git isolation, checks and scheduling. **SQLite** records requirements, revisions, call reservations and results. New instructions invalidate outdated approvals. A failed check blocks completion.

For a repository with commits, the starting point is committed `HEAD`. Uncommitted edits stay outside the run. For an ordinary folder or a repository awaiting its first commit, Stratacode snapshots eligible files. Large changes and arbitrary binary edits are outside the text-edit workflow.

> [!IMPORTANT]
> **Local-first describes storage.** Selected providers and connected services can receive prompts, source excerpts, tool results and attachments. Checking MCP status can start configured servers. Connected services may charge separately. Disable agent access when you do not want automatic tool lookups.
>
> Worktrees separate file changes. Test scripts, Git hooks and local tools can still run with your Windows permissions. Use trusted projects and keep secrets out of instructions, screenshots and source excerpts.

The local database and worktrees can contain plaintext source and conversations. Use an absolute `STRATACODE_DATA_DIR` for a separate profile. Close Stratacode before backing up a profile and retain the original Git repository for linked worktrees.

## Development

```powershell
cargo fmt --check
cargo test --locked -j 1 -- --test-threads=1
cargo build --locked -j 1
```

For engine-only work, add `--no-default-features` to the test command. Node.js is needed for JavaScript checks and selected fixtures. The offline browser tests use Edge and `playwright-core` on the Node module path. Run the scripts in `tests` in PowerShell with `Get-ChildItem tests -Filter *.cjs | ForEach-Object { node $_.FullName }`. The workspace test simulates the desktop bridge, including dictation failure, without using a microphone.

<details>
<summary><strong>Run the integration tests with a pinned Git fixture</strong></summary>

Use an existing checkout of `octocat/Hello-World` at the commit below or create a disposable fixture in a fresh directory. Run these commands in a separate PowerShell session with live provider test switches unset.

```powershell
$commit = '7fd1a60b01f91b314f59955a4e4d4e80d8edf11d'
git clone --depth=1 --no-tags https://github.com/octocat/Hello-World.git .local/fixture
if ($LASTEXITCODE -ne 0) { throw 'Fixture clone failed' }
if ((git -C .local/fixture rev-parse HEAD) -ne $commit) { throw 'Unexpected fixture revision' }
$env:STRATACODE_FIXTURE = (Resolve-Path .local/fixture).Path
cargo test --locked -j 1 -- --include-ignored --test-threads=1
```

The tests clone the fixture into disposable workspaces. Tests that contact a live model require a separate opt-in.

</details>

Provider marks come from [Lobe Icons](ui/logos/LICENSE.txt). Trademarks belong to their respective owners.

[Work on Stratacode inside Stratacode](docs/self-development.md) · [Update the Windows icon](docs/icons.md)
