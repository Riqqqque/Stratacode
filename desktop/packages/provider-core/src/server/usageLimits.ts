import type {
  ProviderUsageLimitsUpdate,
  ServerProvider,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { planUsageWindows } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

const WINDOW_KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

export function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

function sortWindows(
  windows: Iterable<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  return [...windows].toSorted(
    (left, right) =>
      WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind] ||
      left.id.localeCompare(right.id),
  );
}

export function makeUsageLimits(input: {
  readonly checkedAt: string;
  readonly windows: Iterable<ServerProviderUsageWindow>;
}): ServerProviderUsageLimits {
  return { checkedAt: input.checkedAt, windows: sortWindows(input.windows) };
}

export function makeUnavailableUsageLimits(input: {
  readonly checkedAt: string;
  readonly reason: "unsupported" | "probeFailed";
  readonly message?: string;
}): ServerProviderUsageLimits {
  return {
    checkedAt: input.checkedAt,
    windows: [],
    unavailable: {
      reason: input.reason,
      ...(input.message ? { message: input.message } : {}),
    },
  };
}

// A token tick advances the display timestamp for the whole snapshot. Keep
// the actual probe and window times server-side, including across metadata refreshes.
const probes = new WeakMap<
  ServerProviderUsageLimits["windows"],
  ServerProviderUsageLimits | null
>();
const updateTimes = new WeakMap<ServerProviderUsageWindow, string>();
// A usage or health check can omit the workspace id. Its windows are fresh, but
// the retained id still dates from the last probe that supplied it.
const retainedWorkspaceTime = new WeakMap<ServerProviderUsageLimits["windows"], string>();
// A fallback credential can report its own limits after a workspace confirmed no budgets.
export const workspaceUsage = new WeakMap<ServerProviderUsageLimits, ServerProviderUsageLimits>();

export type UsageReport = ServerProvider & { readonly partial?: boolean };

// A probe can confirm a streamed refill without changing any displayed field.
export function usageProbeTime(provider: ServerProvider, field: "usage" | "workspace" = "usage") {
  const limits = provider.usageLimits;
  if (!limits) return;
  const original = probes.get(limits.windows);
  const probe = original === undefined ? limits : original;
  if (!probe) return;
  return field === "workspace"
    ? (retainedWorkspaceTime.get(probe.windows) ?? probe.checkedAt)
    : probe.checkedAt;
}

export function usageReports(provider: ServerProvider): UsageReport[] {
  const limits = provider.usageLimits;
  if (!limits) return [provider];
  const probe = probes.get(limits.windows);
  if (probe === undefined) return [provider];
  const reports: UsageReport[] = probe ? [{ ...provider, usageLimits: probe }] : [];
  for (const [checkedAt, windows] of Map.groupBy(
    planUsageWindows(provider.driver, limits.windows),
    (w) => updateTimes.get(w),
  )) {
    if (checkedAt && (!probe || checkedAt > probe.checkedAt))
      reports.push({ ...provider, partial: true, usageLimits: { checkedAt, windows } });
  }
  return reports;
}

// Running sessions repeat the limits they last saw, so several chats report different periods of
// one window in turn. Codex rounds reset times, hence the tolerance.
const SAME_PERIOD_MS = 2 * 60_000;
const RETIRED_PERIOD_MS = 30 * 60_000;
interface RetiredPeriod {
  readonly resetsAt: number;
  readonly usedPercent: number;
  readonly at: number;
}
// What a window showed before it was reset; a lagging session keeps reporting it.
const retiredPeriods = new WeakMap<ServerProviderUsageWindow, RetiredPeriod>();

const resetTime = (window: ServerProviderUsageWindow) => {
  const time = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  return Number.isFinite(time) ? time : undefined;
};

function trackRetiredPeriod(
  previous: ServerProviderUsageWindow | undefined,
  next: ServerProviderUsageWindow,
  checkedAt: string,
) {
  if (previous === undefined || previous === next) return;
  const resetsAt = resetTime(previous);
  const retired =
    next.usedPercent < previous.usedPercent && resetsAt !== undefined
      ? { resetsAt, usedPercent: previous.usedPercent, at: Date.parse(checkedAt) }
      : retiredPeriods.get(previous);
  if (retired) retiredPeriods.set(next, retired);
}

/** Whether a live update describes an earlier state of the window than the published one. */
function isOutdatedReport(
  existing: ServerProviderUsageWindow,
  report: ServerProviderUsageWindow,
  checkedAt: string,
): boolean {
  if (existing.kind === "other" || existing.kind !== report.kind) return false;
  if (
    existing.windowDurationMins !== undefined &&
    report.windowDurationMins !== undefined &&
    existing.windowDurationMins !== report.windowDurationMins
  )
    return false;
  const reported = resetTime(report);
  if (reported === undefined) return false;
  const retired = retiredPeriods.get(existing);
  if (
    retired &&
    Date.parse(checkedAt) - retired.at < RETIRED_PERIOD_MS &&
    reported <= retired.resetsAt + SAME_PERIOD_MS &&
    report.usedPercent >= retired.usedPercent
  )
    return true;
  const current = resetTime(existing);
  if (current === undefined) return false;
  if (reported < current - SAME_PERIOD_MS) return true;
  // Usage only grows within a period. A refill that keeps the reset time comes from a full read.
  return reported <= current + SAME_PERIOD_MS && report.usedPercent < existing.usedPercent;
}

export function applyUsageLimitsUpdate(input: {
  readonly previous: ServerProviderUsageLimits | undefined;
  readonly update: ProviderUsageLimitsUpdate;
  readonly checkedAt: string;
}): ServerProviderUsageLimits | undefined {
  const { previous, update } = input;
  if (update.windows.length === 0 || previous?.unavailable?.reason === "unsupported") {
    return previous;
  }
  const merged = new Map(previous?.windows.map((window) => [window.id, window] as const));
  // Codex repeats unchanged limits on token ticks; avoid allocating snapshots for no-ops.
  let changed = false;
  for (const window of update.windows) {
    const existing = merged.get(window.id);
    if (existing !== undefined && isOutdatedReport(existing, window, input.checkedAt)) continue;
    const next: ServerProviderUsageWindow = {
      ...window,
      usedPercent: clampPercent(window.usedPercent),
      ...(window.resetsAt === undefined && existing?.resetsAt !== undefined
        ? { resetsAt: existing.resetsAt }
        : {}),
      ...(window.windowDurationMins === undefined && existing?.windowDurationMins !== undefined
        ? { windowDurationMins: existing.windowDurationMins }
        : {}),
    };
    if (existing === undefined || !usageWindowEquals(existing, next)) {
      updateTimes.set(next, input.checkedAt);
      trackRetiredPeriod(existing, next, input.checkedAt);
      merged.set(window.id, next);
      changed = true;
    }
  }
  if (!changed && previous !== undefined) {
    return previous;
  }
  const unavailable =
    previous === undefined ? { reason: "probeFailed" as const } : previous.unavailable;
  const limits = makeUsageLimits({ checkedAt: input.checkedAt, windows: merged.values() });
  const probe = previous && probes.get(previous.windows);
  probes.set(limits.windows, probe === undefined ? (previous ?? null) : probe);
  return {
    ...limits,
    ...(previous?.resetCredits !== undefined ? { resetCredits: previous.resetCredits } : {}),
    ...(previous?.zeroSpendCap ? { zeroSpendCap: true } : {}),
    ...(unavailable !== undefined ? { unavailable } : {}),
  };
}

function usageWindowEquals(a: ServerProviderUsageWindow, b: ServerProviderUsageWindow): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.label === b.label &&
    a.usedPercent === b.usedPercent &&
    (a.modelIds === b.modelIds ||
      (a.modelIds !== undefined &&
        b.modelIds !== undefined &&
        a.modelIds.length === b.modelIds.length &&
        a.modelIds.every((id, index) => id === b.modelIds?.[index]))) &&
    (a.providerIds === b.providerIds ||
      (a.providerIds !== undefined &&
        b.providerIds !== undefined &&
        a.providerIds.length === b.providerIds.length &&
        a.providerIds.every((id, index) => id === b.providerIds?.[index]))) &&
    a.resetsAt === b.resetsAt &&
    a.windowDurationMins === b.windowDurationMins
  );
}

export function resolveUsageLimitsAfterProbe(input: {
  readonly published: ServerProviderUsageLimits | undefined;
  readonly probed: ServerProviderUsageLimits | undefined;
  readonly retainedWorkspace?: ServerProvider | undefined;
}): ServerProviderUsageLimits | undefined {
  const { published, probed, retainedWorkspace } = input;
  if (probed && retainedWorkspace?.auth.workspaceId) {
    retainedWorkspaceTime.set(
      probed.windows,
      usageProbeTime(retainedWorkspace, "workspace") ?? retainedWorkspace.checkedAt,
    );
  }
  if (!published) return probed;
  for (const window of probed?.windows ?? []) {
    trackRetiredPeriod(
      published.windows.find(({ id }) => id === window.id),
      window,
      probed!.checkedAt,
    );
  }
  const previous = probes.get(published.windows);
  if (
    published.unavailable &&
    (published.unavailable.reason !== "probeFailed" || previous === undefined)
  )
    return probed;
  if (probed?.unavailable?.reason === "probeFailed") return published;
  if (
    probed &&
    !probed.unavailable &&
    !probed.needsUsageAccess &&
    Date.parse(published.checkedAt) > Date.parse(probed.checkedAt)
  ) {
    // A tick during a probe only supersedes the windows it updated.
    if (
      previous !== undefined &&
      (!previous || previous.unavailable || previous.checkedAt < probed.checkedAt)
    ) {
      const merged = new Map(probed.windows.map((window) => [window.id, window]));
      for (const window of published.windows) {
        if ((updateTimes.get(window) ?? "") > probed.checkedAt) merged.set(window.id, window);
      }
      const windows = sortWindows(merged.values());
      probes.set(windows, probed);
      return { ...probed, checkedAt: published.checkedAt, windows };
    }
    return { ...probed, checkedAt: published.checkedAt, windows: published.windows };
  }
  return probed;
}

/** What a provider reports when its limits need the user's usage access first. */
const needsUsageAccessLimits: Effect.Effect<ServerProviderUsageLimits> = Effect.map(
  DateTime.now,
  (now) => ({ checkedAt: DateTime.formatIso(now), windows: [], needsUsageAccess: true }),
);

/** Runs a limits read that opens the provider's own sign-in files only once the user allows usage access. */
export const withUsageAccess = <E, R>(
  usageAccess: Effect.Effect<boolean>,
  read: Effect.Effect<ServerProviderUsageLimits, E, R>,
): Effect.Effect<ServerProviderUsageLimits, E, R> =>
  Effect.flatMap(usageAccess, (allowed) => (allowed ? read : needsUsageAccessLimits));
