import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { mSource, msg, type M } from "gt-react";

const MINUTE = 60_000;

/** Project a single allowance from its own reset cycle. Sampling time matters:
 * an old reading must never look healthier just because the clock advanced. */
export function subscriptionForecast(
  window: ServerProviderUsageWindow,
  checkedAt: string,
  now: number,
) {
  const reset = Date.parse(window.resetsAt ?? "");
  const duration = (window.windowDurationMins ?? 0) * MINUTE;
  const sample = Date.parse(checkedAt);
  const used = window.usedPercent;
  if (
    !Number.isFinite(reset) ||
    !Number.isSafeInteger(duration) ||
    duration <= 0 ||
    !Number.isFinite(used) ||
    used < 0 ||
    used > 100
  )
    return null;
  const age = now - sample;
  const elapsed = sample - (reset - duration);
  // UI clock ticks are truncated to the minute. Allow that much skew only.
  if (
    !Number.isFinite(age) ||
    age < -MINUTE ||
    age > 15 * MINUTE ||
    reset <= Math.max(now, sample) ||
    elapsed < 0
  )
    return { kind: "stale" } as const;
  if (used === 100) return { kind: "spent" } as const;
  // A small initial burst or one rounded percentage point is a poor predictor.
  if (elapsed < Math.max(15 * MINUTE, duration * 0.05) || used < 2) {
    return { kind: "early" } as const;
  }
  const projected = (used * duration) / elapsed;
  // Within a half-point of even pace the reported percentage may round either way.
  if (Math.abs(used - (100 * elapsed) / duration) <= 0.5) return { kind: "nearReset" } as const;
  if (projected < 100) {
    return { kind: "remaining", percent: Math.round(100 - projected) } as const;
  }
  const at = sample + ((100 - used) * elapsed) / used;
  if (at <= now) return { kind: "stale" } as const;
  return { kind: "earlyLimit", at } as const;
}

export function compactLimitTime(remaining: number, m: M = mSource) {
  if (remaining < 5 * MINUTE) return m(msg("<5m"));
  const step = remaining >= 24 * 60 * MINUTE ? 60 * MINUTE : 5 * MINUTE;
  return formatDuration(Math.max(step, Math.round(remaining / step) * step), m);
}

export function forecastLabel(
  forecast: ReturnType<typeof subscriptionForecast>,
  now: number,
  m: M = mSource,
) {
  switch (forecast?.kind) {
    case "earlyLimit": {
      const remaining = forecast.at - now;
      const time = compactLimitTime(remaining, m);
      return remaining < 5 * MINUTE
        ? m(msg("At this pace, limit in under 5 min"))
        : m(msg`At this pace, limit in about ${{ time }}`);
    }
    case "remaining":
      return m(msg`At this pace, about ${{ percent: forecast.percent }}% left at reset`);
    case "nearReset":
      return m(msg("At this pace, limit near reset"));
    case "stale":
      return m(msg("Refresh usage for a new estimate"));
    case "early":
      return m(msg("Too little usage history this cycle"));
    case "spent":
      return m(msg("Limit reached"));
    default:
      return null;
  }
}
