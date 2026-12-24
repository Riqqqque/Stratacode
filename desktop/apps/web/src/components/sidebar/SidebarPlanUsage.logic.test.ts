import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
  type UsageLimitSourceSnapshot,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { sidebarPlans, sidebarWindow } from "./SidebarPlanUsage.logic";

const checkedAt = "2026-09-03T12:00:00.000Z";
const now = Date.parse(checkedAt);
const session = {
  id: "primary",
  label: "Session",
  kind: "session",
  usedPercent: 32,
  resetsAt: "2026-09-03T13:00:00.000Z",
} as const;
const weekly = {
  ...session,
  id: "secondary",
  label: "Weekly",
  kind: "weekly",
  usedPercent: 100,
} as const;
const limits = { checkedAt, windows: [session, weekly] };
function provider(name = "codex", patch: Partial<ServerProvider> = {}): ServerProvider {
  return {
    driver: ProviderDriverKind.make(name),
    instanceId: ProviderInstanceId.make(name),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "private@example.org" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: limits,
    ...patch,
  };
}
function env(
  providers: ServerProvider[],
  usageLimitSources: UsageLimitSourceSnapshot[] = [],
  phase = "connected",
) {
  return {
    connection: { phase },
    entry: { target: { label: "Desktop" } },
    serverConfig: { providers, usageLimitSources },
  };
}
function report(...items: ReturnType<typeof env>[]) {
  return sidebarPlans(
    new Map(items.map((item, index) => [EnvironmentId.make("env" + index), item])),
    now,
  );
}
describe("sidebar subscription meters", () => {
  it("shows independent plans and literal provider percentages even when a different limit ran out", () => {
    const { plans } = report(
      env([
        provider("codex", {
          auth: { status: "authenticated", label: "ChatGPT Pro 500 Subscription" },
        }),
        provider("claudeAgent"),
        provider("antigravity"),
        provider("muse"),
      ]),
    );
    expect(plans).toHaveLength(4);
    expect(plans[0]?.title).toBe("ChatGPT Pro 500");
    expect(plans[1]?.title).toBe("Claude");
    expect(plans[0]?.windows.map((w) => sidebarWindow(w, now, false)?.percent)).toEqual([68, 0]);
    expect(sidebarWindow(session, now, true)).toEqual({ percent: 32, remaining: 68 });
    expect(sidebarWindow({ ...session, usedPercent: 0 }, now, false)?.percent).toBe(100);
  });
  it("never invents a balance after reset or from invalid input", () => {
    expect(sidebarWindow(session, Date.parse(session.resetsAt), false)).toBeNull();
    expect(sidebarWindow({ ...session, usedPercent: NaN }, now, true)).toBeNull();
  });
  it("keeps the newest connected copy of a login and separates other accounts without showing addresses", () => {
    const current = provider("codex", {
      usageLimits: { checkedAt: "2026-09-03T12:03:00.000Z", windows: [weekly] },
    });
    const alternate = provider("codex", {
      instanceId: ProviderInstanceId.make("second"),
      auth: { status: "authenticated", email: "b@example.org", label: "b@example.org" },
    });
    const { plans } = report(env([provider()]), env([current, alternate]));
    expect(plans.map((p) => p.title)).toEqual(["ChatGPT · 1", "ChatGPT · 2"]);
    expect(plans[0]?.windows).toEqual([weekly]);
    expect(JSON.stringify(plans)).not.toContain("@");
  });
  it("skips disconnected, logged-out, disabled and inaccessible sources", () => {
    const denied = provider("claudeAgent", { usageLimits: { ...limits, needsUsageAccess: true } });
    const offline = provider("codex", {
      usageLimits: { ...limits, unavailable: { reason: "probeFailed" } },
    });
    expect(
      report(
        env([provider()], [], "disconnected"),
        env([
          provider("cursor", { enabled: false }),
          denied,
          offline,
          provider("muse", { auth: { status: "unauthenticated" } }),
        ]),
      ),
    ).toEqual({ plans: [], needsAccess: true, failed: true });
  });
  it("excludes extra spend and API budgets from plan limits", () => {
    const spend = (id: string) => ({ ...session, id });
    const { plans } = report(
      env([
        provider("opencode", {
          usageLimits: { checkedAt, windows: [spend("budget_total"), spend("go_rolling")] },
        }),
        provider("claudeAgent", { usageLimits: { checkedAt, windows: [spend("monthly_spend")] } }),
        provider("codex", { usageLimits: { checkedAt, windows: [spend("individual")] } }),
        provider("other", { auth: { status: "authenticated", type: "apiKey" } }),
      ]),
    );
    expect(plans.flatMap((p) => p.windows.map((w) => w.id))).toEqual(["go_rolling"]);
  });
  it("includes HTTP quotas once per source and hides failed sources", () => {
    const source: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("s"),
      kind: "http",
      label: "Work",
      checkedAt,
      origin: "https://example.org",
      endpoint: "https://example.org/quota",
      accounts: [],
      quotaAccounts: [{ id: "a", label: "Plan", windows: [session] }],
    };
    expect(report(env([], [source]), env([], [source])).plans.map((p) => p.title)).toEqual([
      "Plan",
    ]);
    const local = { ...source, endpoint: "http://localhost" };
    expect(report(env([], [local]), env([], [local])).plans).toHaveLength(2);
    expect(report(env([], [{ ...source, error: "offline" }]))).toEqual({
      plans: [],
      failed: true,
      needsAccess: false,
    });
  });
});
