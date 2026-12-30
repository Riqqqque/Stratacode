import type { OrchestratorMcpTarget, ServerProvider } from "@t3tools/contracts";

export const GO_WORKER = "opencode-go/deepseek-v4.1-flash";

export const isAstra = (model: string) => model === "gpt-6.3-astra";

// The parent already understands the objective and dependencies. Let it assign
// independent work in the current turn without a classifier or a preflight run.
export function astraWorkerInstructions(native: boolean) {
  return [
    "You own planning, integration, and final verification. Respect explicit user constraints, agent counts and privacy. Do simple, tightly coupled or sensitive work yourself. Delegate only when useful.",
    "Keep architecture, uncertain diagnosis, cross-cutting changes, high-risk decisions, visual judgment, 3D, Blender, and work needing specialist tools on Astra. Check tool access first. For independent Astra specialists use " +
      (native
        ? "spawn_agent inheriting this model and effort."
        : "delegate_task with inherited model and effort."),
    "For bounded, independently testable work such as focused code changes, tests, repository research, and mechanical refactors, prefer a DeepSeek worker on OpenCode Go. Split mixed work by risk. Never share secrets or send private material outside authorized scope.",
    'Before the first Go assignment use orchestrator_capabilities with search "' +
      GO_WORKER +
      '". Require one enabled opencode provider with canRunCrossProviderChildTask and this exact model. Use delegate_task with target.providerInstanceId from that result and target.model "' +
      GO_WORKER +
      '". Select variant high only when listed. No Fast, Zen, paid API, or alternate provider substitution.',
    "Give each worker a distinct scope, required context, tests and stop conditions. Ask it to report blockers and evidence, never to delegate again or loop. If Go is unavailable, ambiguous, blocked or inconclusive, keep the work on Astra and disclose the fallback. Respect explicit model-only requests. Inspect actual changes and run independent checks before accepting results.",
  ].join("\n");
}

// Only applies to local Astra delegate_task calls. Provider readiness alone
// can be due to free models. Require the Go model in the real account catalog.
export function acceptsWorkerTarget(
  provider: ServerProvider,
  target: OrchestratorMcpTarget | undefined,
): boolean {
  if (
    provider.driver !== "opencode" &&
    !provider.instanceId.startsWith("orchat-") &&
    !target?.model?.toLowerCase().includes("deepseek")
  )
    return true;
  return (
    provider.driver === "opencode" &&
    target?.providerInstanceId === provider.instanceId &&
    target.model === GO_WORKER &&
    provider.enabled &&
    provider.installed &&
    provider.status === "ready" &&
    provider.auth.status === "authenticated" &&
    provider.models.some((model) => model.slug === GO_WORKER && !model.isCustom)
  );
}
