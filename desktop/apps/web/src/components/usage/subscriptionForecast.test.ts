import { describe, expect, it } from "vite-plus/test";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { forecastLabel, subscriptionForecast } from "./subscriptionForecast";

const minute = 60_000;
const hour = 60 * minute;
const now = Date.parse("2026-11-22T02:00:00Z");
const iso = (time: number) => new Date(time).toISOString();
const session: ServerProviderUsageWindow = {
  id: "session",
  kind: "session",
  label: "Session",
  usedPercent: 50,
  windowDurationMins: 300,
  resetsAt: iso(now + 3 * hour),
};
const read = (patch: Partial<ServerProviderUsageWindow>, at = now, checked = now) =>
  subscriptionForecast({ ...session, ...patch }, iso(checked), at);

describe("subscription forecasts", () => {
  it("projects a 5-hour session from when the provider measured it, even as the UI clock ticks", () => {
    const first = read({});
    expect(first).toEqual({ kind: "earlyLimit", at: now + 2 * hour });
    expect(read({}, now + 10 * minute)).toEqual(first);
    expect(forecastLabel(first, now + 10 * minute)).toContain("1h 50m");
  });
  it("estimates remaining quota independently for a weekly window", () => {
    expect(
      read({
        kind: "weekly",
        windowDurationMins: 7 * 24 * 60,
        resetsAt: iso(now + 84 * hour),
        usedPercent: 30,
      }),
    ).toEqual({ kind: "remaining", percent: 40 });
    expect(read({ usedPercent: 39.7 })).toEqual({ kind: "nearReset" });
    expect(read({ usedPercent: 40.4 })).toEqual({ kind: "nearReset" });
  });
  it("stops projecting stale, already-reset, future and overdue observations", () => {
    expect(read({}, now + 16 * minute)?.kind).toBe("stale");
    expect(read({ resetsAt: iso(now) })?.kind).toBe("stale");
    expect(read({ resetsAt: iso(now + 6 * hour) })?.kind).toBe("stale");
    expect(read({}, now, now + 2 * minute)?.kind).toBe("stale");
    expect(read({ usedPercent: 99 }, now + 5 * minute)?.kind).toBe("stale");
    expect(read({}, now, now + 30_000)?.kind).toBe("earlyLimit");
  });
  it("avoids projections when data is sparse and distinguishes an exhausted allowance", () => {
    expect(read({ resetsAt: iso(now + 298 * minute) })?.kind).toBe("early");
    expect(read({ usedPercent: 0 })?.kind).toBe("early");
    expect(read({ usedPercent: 1 })?.kind).toBe("early");
    expect(read({ usedPercent: 100 })?.kind).toBe("spent");
    expect(forecastLabel(read({ usedPercent: 99 }), now)).toContain("under 5 min");
  });
  it("never fabricates missing duration or reset metadata, including weekly suppression of session bars", () => {
    expect(read({ windowDurationMins: 0 })).toBeNull();
    expect(read({ resetsAt: "invalid" })).toBeNull();
    expect(read({ usedPercent: NaN })).toBeNull();
    expect(read({ usedPercent: -1 })).toBeNull();
    expect(read({ usedPercent: 101 })).toBeNull();
    const { windowDurationMins: _duration, ...suppressed } = session;
    expect(subscriptionForecast({ ...suppressed, usedPercent: 100 }, iso(now), now)).toBeNull();
    expect(forecastLabel(null, now)).toBeNull();
  });
});
