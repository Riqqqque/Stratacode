import type { AgentFeedbackMode } from "@t3tools/contracts";
import { astraWorkerInstructions, isAstra } from "./astraWorkers.ts";
import type { V2TurnStartParams__AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";

import {
  DELEGATION_COORDINATION,
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
} from "@t3tools/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface T3CodeToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  readonly localAstraWorkers?: boolean;
  readonly homeWidgets?: boolean;
}

const normalizeAvailability = (
  availability: boolean | T3CodeToolAvailability,
): T3CodeToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (tools: T3CodeToolAvailability): string =>
  [
    tools.browser ? T3_CODE_BROWSER_TOOL_INSTRUCTIONS : "",
    tools.device ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

// Keep routing and safety rules in the initial turn. Tool search supplies parameter schemas.
function codexRouting(tools: T3CodeToolAvailability): string {
  const children =
    tools.nativeSubagents === false
      ? "Use delegate_task for all children."
      : "Use spawn_agent then wait for same-provider children with native models and settings. Use delegate_task for other providers/models, custom settings, background work, worktrees, overflow or explicit requests.";
  return [
    "Ordinary coding needs no app tools. Try a missing tool by name once. Only use Workflow on request.",
    "Only when enabled for this turn, use consult_project_team for configured roles. Otherwise: " +
      children,
    DELEGATION_COORDINATION,
    'Before first delegate_task call orchestrator_capabilities. Repeat only after errors or user provider changes. Use target.options, isolation: "worktree". No shell/child checkout setup or silent fallback. Report unavailable models.',
    "Follow delegates’ next, never poll. Use task_cancel for replaced or unwanted children, never strata_thread_interrupt. Children never delegate unless asked. Fix small findings yourself.",
    "Fresh reviewers by default: include brief, findings and objections. Share accessible commits or patches across worktrees. Send remote reviewers the full local git diff --binary against their base plus new files. Continue via strata_thread_send or native follow-up if requested.",
    "Only explicit new threads: strata_thread_launch/create_threads. Without workspaceStrategy use project root. For worktrees honor requested or required local base, else remote/default with startFromOrigin:true, local default without remote.",
    "Read IDs with strata_thread_read before discussing. Cite exact thread link. Organize via strata_thread_organize. Remote: strata_environment_links, pass environmentId and remote threadId. Use strata_thread_handoff to continue there. To connect use strata_environment_link with user hint, never chat pairing codes.",
    "User-only secrets: request_secret, never chat or handoff. Try sudo -n first, then delivery:file and sudo -S -p '' <cmd> < \"$file\" with other input via file argument. Schedule via schedule_task without executing. Configure MCP via strata_mcp_server_update, never settings.json.",
    "Only for explicit Stratacode appearance or sidebar customization: strata_theme_read then strata_theme_set. Edit files for project or app source requests.",
    ...(tools.homeWidgets
      ? ["Personal phone Home Screen: strata_widget_set. Write widget code only for project apps."]
      : []),
    "Show requested visuals and comparison/trend charts with html_preview then html_render (HTML, original absolute image paths). No server or page writes to display results. Page writes only on request. For external images provide PNG files instead.",
    "Use web search/fetch for public pages. Browser tools only on current browser, tab, page or recording requests, never unasked verification. Close only tabs you opened unless requested or in use.",
  ].join("\n");
}

const codexPullRequests =
  "Immediately link PRs created, adopted or pushed (all stack URLs) via link_pull_request/link_pull_requests unless pull_request_create did it. Report failures. link_issue for taken/filed issues. Skip read-only links. Prefer pull_request_* and ci_logs/ci_rerun over CLI unless asked. Finish updates/pushes first. For monitoring or blocked work call watch_pull_request then end turn, even after prior unwatch. Never poll. unwatch_pull_request before handback. Children never watch, end with PR URL, head SHA, checks and reviews.";

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | T3CodeToolAvailability = true,
): Record<string, V2TurnStartParams__AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const tools = toolInstructions(availability);
  return {
    stratacode_orchestration_01: { kind: "application", value: codexRouting(availability) },
    ...(availability.localAstraWorkers && isAstra(runtime.model)
      ? {
          stratacode_worker_routing: {
            kind: "application" as const,
            value: astraWorkerInstructions(availability.nativeSubagents !== false),
          },
        }
      : {}),
    stratacode_runtime: {
      kind: "application",
      value: [
        buildRuntimeInstructions({ harness: "Codex", ...runtime, pullRequestLinking: false }),
        codexPullRequests,
      ].join("\n"),
    },
    ...(tools ? { stratacode_tools: { kind: "application", value: tools } } : {}),
  };
}
