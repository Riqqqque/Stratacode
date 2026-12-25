import {
  CommandId,
  MessageId,
  resolveProjectProviderInstanceEnabled,
  type OrchestrationV2Command,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { exhaustedUsageWindow, subscriptionPair } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { ProjectionLimitRecoveryCandidate } from "./ProjectionStore.ts";

// A user-supplied command ID is never authority to bypass the normal reset timer.
export const SubscriptionFallbackAttempt = Context.Reference<
  | {
      readonly id: CommandId;
      readonly getProviders: Effect.Effect<ReadonlyArray<ServerProvider>>;
    }
  | undefined
>("stratacode/subscription-fallback", { defaultValue: () => undefined });

const FRESH_MS = 5 * 60_000;
type Dispatch = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;

export function subscriptionFallbackCommand(
  thread: ProjectionLimitRecoveryCandidate,
  settings: ServerSettings,
  now: number,
): Dispatch | null {
  const route = settings.subscriptionFallback;
  const target = settings.fallbackModelSelection;
  if (
    !route ||
    !target ||
    route.target !== target.instanceId ||
    route.model !== target.model ||
    route.source !== settings.defaultModelSelection?.instanceId ||
    route.source !== thread.providerInstanceId ||
    route.source === route.target ||
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    thread.latestRunCompletedAt == null ||
    !thread.usageLimitResetAt ||
    !(Date.parse(thread.usageLimitResetAt) > now) ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null ||
    thread.limitRecovery?.runId === thread.latestRunId ||
    (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > now)
  )
    return null;
  const completed = DateTime.toEpochMillis(thread.latestRunCompletedAt);
  if (completed < route.enabledAt || completed > now || now - completed > FRESH_MS) return null;
  const id = `subscription-fallback:${thread.id}:${thread.latestRunId}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(id),
    messageId: MessageId.make(id),
    threadId: thread.id,
    usageLimitContinuationOfRunId: thread.latestRunId,
    text: "The previous subscription reached its limit. Continue the same task using the transferred context. Check existing work first. Do not repeat completed actions or external side effects. Ask if the prior result is uncertain.",
    attachments: [],
    modelSelection: target,
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

export function subscriptionDestinationReady(
  providers: readonly ServerProvider[],
  settings: ServerSettings,
  now: number,
) {
  const route = settings.subscriptionFallback;
  if (!route) return false;
  const source = providers.find((p) => p.instanceId === route.source);
  const target = providers.find((p) => p.instanceId === route.target);
  if (!source || !target || !subscriptionPair(source, target, route.model)) return false;
  const limits = target.usageLimits;
  if (
    !limits ||
    limits.needsUsageAccess ||
    limits.unavailable ||
    exhaustedUsageWindow(target, now, route.model)
  )
    return false;
  const fresh = (stamp: string) => Date.parse(stamp) <= now && Date.parse(stamp) >= now - FRESH_MS;
  if (!fresh(source.checkedAt) || !fresh(target.checkedAt) || !fresh(limits.checkedAt))
    return false;
  const ids = target.driver === "codex" ? ["primary", "secondary"] : ["five_hour", "seven_day"];
  const windows = limits.windows.filter((w) => ids.includes(w.id));
  return (
    windows.length > 0 &&
    windows.every(
      (w) =>
        w.usedPercent >= 0 && w.usedPercent < 100 && (!w.resetsAt || Date.parse(w.resetsAt) > now),
    )
  );
}

/** Recheck the actual failed run under the thread lock, after provider refresh. */
export function maySwitchSubscription(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "messages" | "runs" | "providerThreads"
  >,
  run: OrchestrationV2Run,
  settings: ServerSettings,
  command: Dispatch,
) {
  const { thread } = projection;
  const route = settings.subscriptionFallback;
  const message = projection.messages.find((m) => m.id === run.userMessageId);
  return (
    !!route &&
    route.source === run.providerInstanceId &&
    settings.defaultModelSelection?.instanceId === route.source &&
    settings.defaultModelSelection.model === run.modelSelection.model &&
    thread.modelSelection.model === run.modelSelection.model &&
    command.modelSelection?.instanceId === route.target &&
    command.modelSelection.model === route.model &&
    settings.fallbackModelSelection?.instanceId === route.target &&
    settings.fallbackModelSelection.model === route.model &&
    resolveProjectProviderInstanceEnabled(settings, thread.projectId, route.target) &&
    DateTime.toEpochMillis(run.requestedAt) >= route.enabledAt &&
    !thread.workflowRun &&
    !thread.linkOrigin &&
    !thread.delegatedFrom &&
    !thread.lineage.sideChat &&
    thread.lineage.relationshipToParent !== "subagent" &&
    !run.usageLimitContinuationOfRunId &&
    !run.restartContinuationOfRunId &&
    !run.manualContinuationOfRunId &&
    !run.delegatedTaskId &&
    !run.delegatedCompletion &&
    message?.createdBy === "user" &&
    (message.creationSource === "web" || message.creationSource === "mobile") &&
    !message.scheduledTaskId &&
    !message.senderThreadId &&
    !message.context?.guest &&
    !message.text.trimStart().startsWith("/") &&
    !message.attachments.length &&
    !projection.runs.some((r) => r.ordinal > run.ordinal || r.status === "queued") &&
    !projection.providerThreads.some((t) => t.goal?.status === "active")
  );
}
