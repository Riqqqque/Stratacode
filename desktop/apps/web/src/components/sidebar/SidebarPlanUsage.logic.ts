import {
  PROVIDER_DISPLAY_NAMES,
  type EnvironmentId,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  planUsageWindows,
  providersWithLimits,
  remainingPercent,
  sortUsageWindows,
  usageLimitDisplayPercent,
  type LimitAccount,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";

type Presentation = LimitPresentations extends ReadonlyMap<EnvironmentId, infer P> ? P : never;
type Connections = ReadonlyMap<
  EnvironmentId,
  Presentation & { readonly connection: { readonly phase: string } }
>;

export interface SidebarPlan {
  key: string;
  title: string;
  checkedAt: string;
  windows: readonly ServerProviderUsageWindow[];
}

function publicLabel(value: string | undefined | null) {
  return value && !/@|:\/\/|[\r\n]/.test(value) ? value.trim() : "";
}

function planTitle(account: LimitAccount) {
  const provider =
    account.driver === "codex"
      ? "ChatGPT"
      : (PROVIDER_DISPLAY_NAMES[account.driver] ?? String(account.driver));
  const tier = publicLabel(account.plan).replace(/\s+subscription$/i, "");
  if (!tier || /^(?:api key|custom endpoint|subscription|oauth|authenticated)$/i.test(tier))
    return provider;
  return tier.toLowerCase().startsWith(provider.toLowerCase()) ? tier : provider + " " + tier;
}

function planWindows(account: LimitAccount, now: number) {
  const { driver, limits } = account;
  // Keep account percentages literal: pooled session values may include a weekly cap.
  const windows = planUsageWindows(driver, limits.windows).filter(
    ({ id }) =>
      !(driver === "codex" && id === "individual") &&
      !(driver === "claudeAgent" && id === "monthly_spend") &&
      !(driver === "opencode" && id.startsWith("budget_")),
  );
  if (driver !== "cursor") return sortUsageWindows(driver, windows);
  const pool = collectLimitPools([account], now)[0];
  if (!pool) return [];
  const ids = new Set(displayLimitWindows(pool).map((w) => w.id));
  return windows.filter((w) => ids.has(w.id));
}

export function sidebarPlans(connections: Connections, now: number) {
  const connected = new Map<EnvironmentId, Presentation>();
  let needsAccess = false;
  let failed = false;
  for (const [id, presentation] of connections) {
    const config = presentation.serverConfig;
    if (!config || presentation.connection.phase !== "connected") continue;
    const providers = providersWithLimits(config.providers).filter(
      (p) => p.auth.status !== "unauthenticated" && p.auth.type !== "apiKey",
    );
    const sources = config.usageLimitSources ?? [];
    needsAccess ||= providers.some((p) => p.usageLimits?.needsUsageAccess);
    failed ||=
      providers.some((p) => p.usageLimits?.unavailable?.reason === "probeFailed") ||
      sources.some((s) => !!s.error);
    connected.set(id, {
      entry: presentation.entry,
      serverConfig: {
        providers: providers.filter((p) => !p.usageLimits?.needsUsageAccess),
        usageLimitSources: sources.filter((s) => !s.error),
      },
    });
  }
  const plans: SidebarPlan[] = [];
  for (const account of collectLimitAccounts(connected)) {
    const windows = planWindows(account, now);
    if (!windows.length || account.limits.needsUsageAccess) continue;
    plans.push({
      key: account.key,
      title: planTitle(account),
      checkedAt: account.limits.checkedAt,
      windows,
    });
  }
  for (const source of collectHttpQuotaSources(connected)) {
    for (const account of source.quotaAccounts ?? []) {
      if (!account.windows.length) continue;
      plans.push({
        key: JSON.stringify([source.key, account.id]),
        title: publicLabel(account.label) || publicLabel(source.label),
        checkedAt: source.checkedAt,
        windows: account.windows,
      });
    }
  }
  const counts = new Map<string, number>();
  for (const plan of plans) counts.set(plan.title, (counts.get(plan.title) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const plan of plans) {
    if ((counts.get(plan.title) ?? 0) < 2) continue;
    const index = (seen.get(plan.title) ?? 0) + 1;
    seen.set(plan.title, index);
    plan.title += " · " + index;
  }
  return { plans, needsAccess, failed };
}

export function sidebarWindow(window: ServerProviderUsageWindow, now: number, showUsed: boolean) {
  if (
    !Number.isFinite(window.usedPercent) ||
    (window.resetsAt && Date.parse(window.resetsAt) <= now)
  )
    return null;
  const remaining = remainingPercent(window);
  return { remaining, percent: usageLimitDisplayPercent(remaining, showUsed) };
}
