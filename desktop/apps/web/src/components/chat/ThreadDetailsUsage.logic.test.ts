import {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderTurnId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type UsageLimitSourceSnapshot,
  UsageLimitSourceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  openRouterAgentUsage,
  poolSources,
  resolveThreadDetailsLimits,
} from "./ThreadDetailsUsage.logic";

describe("OpenRouter agent totals", () => {
  const row = {
    id: ProviderTurnId.make("turn-1"),
    status: "completed",
    model: "openrouter/meta/muse-ember-1.1",
    completedAt: null,
    turnTokenUsage: {
      usageStatus: "complete",
      usageScope: "main_agent",
      inputTokens: 100,
      cachedInputTokens: 80,
      outputTokens: 25,
      requestCount: 2,
      hasSubagents: true,
      providerCostUsd: 0.005,
      otherUsage: { inputTokens: 999, outputTokens: 200 },
    },
  } as const;
  const second = {
    ...row,
    id: ProviderTurnId.make("turn-2"),
    model: "openrouter/deepseek/test-model",
  };
  it("uses each completed provider turn once without counting cache or other agents twice", () => {
    expect(
      openRouterAgentUsage([
        row,
        row,
        second,
        { ...row, status: "running" },
        { ...second, model: "other" },
      ]),
    ).toMatchObject({
      turns: 2,
      input: 200,
      cached: 160,
      output: 50,
      requests: 4,
      usd: 0.01,
      latest: second,
    });
    expect(openRouterAgentUsage([{ ...row, status: "cancelled" }])).toBeNull();
  });
  it("preserves older token reports without implying a zero or partial cost", () => {
    const legacy = {
      ...row,
      turnTokenUsage: {
        usageStatus: "complete",
        usageScope: "main_agent",
        inputTokens: 1,
        outputTokens: 2,
        hasSubagents: false,
      },
    } as const;
    expect(openRouterAgentUsage([legacy, second])).toMatchObject({
      input: 101,
      output: 27,
      requests: null,
      usd: null,
      cached: null,
    });
    expect(
      openRouterAgentUsage([
        { ...row, turnTokenUsage: { ...row.turnTokenUsage, providerCostUsd: 0 } },
      ])?.usd,
    ).toBe(0);
    expect(
      openRouterAgentUsage([
        { ...row, turnTokenUsage: { ...row.turnTokenUsage, usageStatus: "partial" } },
        second,
      ]),
    ).toMatchObject({ input: null, output: null, usd: null });
  });
});

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("claudeAgent");

function limitsAt(usedPercent: number): ServerProviderUsageLimits {
  return {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: "2026-10-30T13:17:00.000Z",
      },
    ],
  };
}

const unsupported: ServerProviderUsageLimits = {
  checkedAt,
  windows: [],
  unavailable: { reason: "unsupported" },
};

function claudeInstance(usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId,
    driver: claude,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "http://127.0.0.1:8317",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

interface HubAccountInput {
  readonly id: string;
  readonly driver?: ProviderDriverKind;
  readonly models?: readonly string[];
  readonly limits: ServerProviderUsageLimits;
}

function hub(
  label: string,
  accounts: readonly HubAccountInput[],
  origin = "http://127.0.0.1:8317",
): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make(label),
    kind: "cliproxy",
    label,
    origin,
    checkedAt,
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: account.driver ?? claude,
      ...(account.models ? { models: account.models } : {}),
      usageLimits: account.limits,
    })),
  };
}

function shown(
  own: ServerProviderUsageLimits,
  sources: readonly UsageLimitSourceSnapshot[],
  model: string | null,
) {
  const resolved = resolveThreadDetailsLimits(
    instanceId,
    model,
    [claudeInstance(own)],
    sources,
    now,
  );
  if (resolved?.kind !== "pool") return resolved;
  return {
    kind: resolved.kind,
    rows: resolved.windows.map((window) => ({
      label: window.label,
      left: window.remainingPercent,
      accounts: window.members.length,
      from: poolSources(window),
    })),
  };
}

describe("resolveThreadDetailsLimits", () => {
  it("pools only the accounts the hub routes the model to, even of another driver", () => {
    const sources = [
      hub("Hub", [
        { id: "a.json", models: ["claude-opus-5-5"], limits: limitsAt(10) },
        { id: "c.json", driver: codex, models: ["gpt-5.6-sol"], limits: limitsAt(30) },
      ]),
    ];
    expect(shown(unsupported, sources, "gpt-5.6-sol[1m]")).toEqual({
      kind: "pool",
      rows: [{ label: "Session", left: 70, accounts: 1, from: { hubs: ["Hub"], signedIn: false } }],
    });
  });
});
