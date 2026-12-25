import { describe, expect, it } from "@effect/vitest";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  ThreadId,
  RunId,
  ServerSettings,
  ServerSettingsPatch,
  type ServerProvider,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { nativeSubscription } from "@t3tools/shared/usageLimits";
import type { ProjectionLimitRecoveryCandidate } from "./ProjectionStore.ts";
import { ProjectionStoreV2 } from "./ProjectionStore.ts";
import { ThreadManagementService } from "./ThreadManagementService.ts";
import { OrchestratorV2 } from "./Orchestrator.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { Scheduler } from "../scheduling/Scheduler.ts";
import * as Settings from "../serverSettings.ts";
import * as Worker from "./UsageLimitRecoveryWorker.ts";
import {
  SubscriptionFallbackAttempt,
  subscriptionFallbackCommand,
  subscriptionDestinationReady,
  maySwitchSubscription,
} from "./subscriptionFallback.ts";

const now = Date.parse("2026-10-19T12:00:00.000Z");
const stamp = new Date(now).toISOString();
const source = ProviderInstanceId.make("codex");
const target = ProviderInstanceId.make("claudeAgent");
const route = { source, target, model: "opus", enabledAt: now - 30000 };
const preferences = {
  ...DEFAULT_SERVER_SETTINGS,
  defaultModelSelection: { instanceId: source, model: "gpt" },
  fallbackModelSelection: { instanceId: target, model: "opus" },
  subscriptionFallback: route,
};
const thread: ProjectionLimitRecoveryCandidate = {
  id: ThreadId.make("chat"),
  providerInstanceId: source,
  status: "failed",
  lastErrorClass: "usage_limit",
  usageLimitResetAt: new Date(now + 10000).toISOString(),
  latestRunId: RunId.make("first"),
  latestRunCompletedAt: DateTime.makeUnsafe(now - 1000),
  updatedAt: DateTime.makeUnsafe(now),
  archivedAt: null,
  settledOverride: null,
  pendingRuntimeRequest: null,
  limitRecovery: null,
  snoozedUntil: null,
};
const base = {
  enabled: true,
  installed: true,
  status: "ready",
  checkedAt: stamp,
  models: [{ slug: "opus", isCustom: false }],
};
const codex = {
  ...base,
  instanceId: source,
  driver: "codex",
  auth: { status: "authenticated", type: "chatgpt" },
} as unknown as ServerProvider;
const claude = {
  ...base,
  instanceId: target,
  driver: "claudeAgent",
  auth: { status: "authenticated", type: "claude_max_5x_subscription" },
  usageLimits: { checkedAt: stamp, windows: [{ id: "five_hour", usedPercent: 20 }] },
} as unknown as ServerProvider;
describe("subscription fallback", () => {
  it("rechecks the billing method before selecting a backup in a new chat", () => {
    const exhausted = {
      ...codex,
      usageLimits: { checkedAt: stamp, windows: [{ id: "primary", usedPercent: 100 }] },
    } as unknown as ServerProvider;
    const select = (backup: ServerProvider) =>
      resolveNewThreadModelSelection({
        defaultSelection: preferences.defaultModelSelection,
        fallbackSelection: preferences.fallbackModelSelection,
        settings: preferences,
        providers: [exhausted, backup],
        now,
      }).selection;
    expect(select(claude)).toEqual(preferences.fallbackModelSelection);
    expect(select({ ...claude, auth: { ...claude.auth, type: "apiKey" } })).toEqual(
      preferences.defaultModelSelection,
    );
  });
  for (const hasAccess of [true, false]) {
    it.effect(
      `a live worker checks the backup and dispatches once only for a subscription (eligible: ${hasAccess})`,
      () =>
        Effect.gen(function* () {
          yield* TestClock.setTime(now);
          const attempts: string[] = [];
          const probes: string[] = [];
          const drivers = [
            codex,
            hasAccess ? claude : { ...claude, auth: { ...claude.auth, type: "apiKey" } },
          ];
          const scheduler = new Map<string, Effect.Effect<void>>();
          const services = Layer.mergeAll(
            Settings.layerTest(preferences),
            Layer.succeed(Scheduler, {
              register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
                Effect.gen(function* () {
                  const context = yield* Effect.context<R>();
                  scheduler.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
                }),
            }),
            Layer.succeed(ProviderRegistry, {
              getProviders: Effect.succeed(drivers),
              refreshInstance: (id: string) =>
                Effect.sync(() => {
                  probes.push(id);
                  return drivers;
                }),
              refreshUsageLimits: () => Effect.void,
            } as unknown as ProviderRegistry["Service"]),
            Layer.succeed(ProjectionStoreV2, {
              getLimitRecoveryCandidates: ({ autoResume }: { autoResume: boolean }) =>
                Effect.succeed(autoResume ? [{ ...thread, latestRunModel: "gpt" }] : []),
              getLimitRecoveryWakeAt: () => Effect.succeed(null),
            } as unknown as ProjectionStoreV2["Service"]),
            Layer.succeed(OrchestratorV2, {
              streamDomainEvents: Stream.empty,
            } as unknown as OrchestratorV2["Service"]),
            Layer.succeed(ThreadManagementService, {
              dispatch: (command: Parameters<ThreadManagementService["Service"]["dispatch"]>[0]) =>
                Effect.gen(function* () {
                  const permission = yield* SubscriptionFallbackAttempt;
                  expect(permission?.id).toEqual(command.commandId);
                  expect(command).toMatchObject({
                    type: "message.dispatch",
                    threadId: thread.id,
                    usageLimitContinuationOfRunId: thread.latestRunId,
                    modelSelection: preferences.fallbackModelSelection,
                  });
                  attempts.push(command.commandId);
                  return { sequence: 1, storedEvents: [] };
                }),
            } as unknown as ThreadManagementService["Service"]),
          );
          yield* Layer.build(Worker.layer.pipe(Layer.provide(services)));
          const sweep = scheduler.get("usage-limit-recovery")!;
          yield* sweep;
          yield* sweep;
          expect(probes).toEqual([source, target]);
          expect(attempts).toHaveLength(hasAccess ? 1 : 0);
        }),
    );
  }
  it("persists an explicit opt-in and defaults off", () => {
    expect(DEFAULT_SERVER_SETTINGS.subscriptionFallback).toBeNull();
    const patch = Schema.decodeUnknownSync(ServerSettingsPatch)({ subscriptionFallback: route });
    expect(Schema.decodeUnknownSync(ServerSettings)(patch).subscriptionFallback).toEqual(route);
    expect(subscriptionFallbackCommand(thread, DEFAULT_SERVER_SETTINGS, now)).toBeNull();
  });
  it("dispatches a stable one-way continuation without replaying the original instructions", () => {
    const cmd = subscriptionFallbackCommand(thread, preferences, now);
    expect(cmd?.modelSelection).toEqual(preferences.fallbackModelSelection);
    expect(cmd?.usageLimitContinuationOfRunId).toEqual(thread.latestRunId);
    expect(cmd?.commandId).toEqual(
      subscriptionFallbackCommand(thread, preferences, now + 300)?.commandId,
    );
    expect(
      subscriptionFallbackCommand({ ...thread, providerInstanceId: target }, preferences, now),
    ).toBeNull();
    expect(
      subscriptionFallbackCommand(
        thread,
        { ...preferences, fallbackModelSelection: { instanceId: target, model: "other" } },
        now,
      ),
    ).toBeNull();
  });
  it("does not wake cancelled, settled, snoozed, old, expired, uncertain or already armed work", () => {
    for (const change of [
      { status: "cancelled" },
      { lastErrorClass: "other" },
      { usageLimitResetAt: "invalid" },
      { usageLimitResetAt: stamp },
      { latestRunCompletedAt: DateTime.makeUnsafe(now - 600000) },
      { settledOverride: "settled" },
      { archivedAt: DateTime.makeUnsafe(now) },
      { snoozedUntil: DateTime.makeUnsafe(now + 10000) },
      { pendingRuntimeRequest: {} },
      { limitRecovery: { runId: thread.latestRunId } },
    ])
      expect(
        subscriptionFallbackCommand(
          { ...thread, ...change } as ProjectionLimitRecoveryCandidate,
          preferences,
          now,
        ),
      ).toBeNull();
  });
  it("accepts only authenticated native subscriptions and fresh remaining plan usage", () => {
    expect(subscriptionDestinationReady([codex, claude], preferences, now)).toBe(true);
    for (const type of ["apiKey", "bedrock", "vertex", "unknown", "customEndpoint", ""]) {
      expect(nativeSubscription({ ...claude, auth: { ...claude.auth, type } })).toBe(false);
    }
    for (const patch of [
      { driver: "pi" },
      { auth: { ...claude.auth, endpoint: "custom" } },
      { auth: { ...claude.auth, status: "unknown" } },
      { usageLimits: undefined },
      { models: [] },
      { status: "warning" },
      { enabled: false },
      { usageLimits: { checkedAt: stamp, windows: [{ id: "monthly_spend", usedPercent: 3 }] } },
      { usageLimits: { checkedAt: stamp, windows: [{ id: "five_hour", usedPercent: 100 }] } },
      { usageLimits: { ...claude.usageLimits, unavailable: { reason: "probeFailed" } } },
    ])
      expect(
        subscriptionDestinationReady(
          [codex, { ...claude, ...patch } as ServerProvider],
          preferences,
          now,
        ),
      ).toBe(false);
    expect(subscriptionDestinationReady([codex, claude], preferences, now + 300001)).toBe(false);
  });
  it("rechecks the actual message, run, queue and route under lock", () => {
    const command = subscriptionFallbackCommand(thread, preferences, now)!;
    const run = {
      id: thread.latestRunId,
      providerInstanceId: source,
      userMessageId: "u",
      requestedAt: DateTime.makeUnsafe(now - 10000),
      modelSelection: preferences.defaultModelSelection,
      ordinal: 1,
      status: "failed",
    } as OrchestrationV2Run;
    const message = {
      id: "u",
      createdBy: "user",
      creationSource: "web",
      text: "Fix tests",
      attachments: [],
    };
    const p = {
      thread: { ...thread, modelSelection: preferences.defaultModelSelection, lineage: {} },
      runs: [run],
      messages: [message],
      providerThreads: [],
    } as unknown as OrchestrationV2ThreadProjection;
    expect(maySwitchSubscription(p, run, preferences, command)).toBe(true);
    expect(
      maySwitchSubscription(
        p,
        { ...run, usageLimitContinuationOfRunId: run.id },
        preferences,
        command,
      ),
    ).toBe(false);
    expect(
      maySwitchSubscription(
        { ...p, runs: [run, { ...run, status: "queued" }] },
        run,
        preferences,
        command,
      ),
    ).toBe(false);
    expect(
      maySwitchSubscription(p, run, { ...preferences, subscriptionFallback: null }, command),
    ).toBe(false);
    for (const change of [
      { createdBy: "agent" },
      { scheduledTaskId: "s" },
      { text: "/persistent fix tests" },
      { attachments: [{}] },
      { context: { guest: {} } },
    ]) {
      const projection = {
        ...p,
        messages: [{ ...message, ...change }],
      } as unknown as OrchestrationV2ThreadProjection;
      expect(maySwitchSubscription(projection, run, preferences, command)).toBe(false);
    }
  });
});
