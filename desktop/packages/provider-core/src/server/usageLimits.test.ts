import { describe, expect, it } from "vite-plus/test";

import { applyUsageLimitsUpdate, resolveUsageLimitsAfterProbe } from "./usageLimits.ts";

const checkedAt = "2026-09-03T12:00:00.000Z";
const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 20,
  windowDurationMins: 10_080,
} as const;
const published = { checkedAt, windows: [session, weekly] };

describe("applyUsageLimitsUpdate", () => {
  it("returns the published object itself when no window moved", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [
          { ...weekly },
          { id: "five_hour", kind: "session", label: "Session", usedPercent: 40 },
        ],
      },
    });
    expect(next).toBe(published);
    const scoped = { checkedAt, windows: [{ ...weekly, modelIds: ["opencode/a"] }] };
    const providerScoped = { checkedAt, windows: [{ ...weekly, providerIds: ["opencode"] }] };
    expect(
      applyUsageLimitsUpdate({
        previous: providerScoped,
        checkedAt,
        update: { windows: [{ ...weekly, providerIds: ["console-custom"] }] },
      })?.windows[0]?.providerIds,
    ).toEqual(["console-custom"]);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/a"] }] },
      }),
    ).toBe(scoped);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/b"] }] },
      })?.windows[0]?.modelIds,
    ).toEqual(["opencode/b"]);
  });

  it("upserts by id and keeps the reset a percent-only update omits", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 55 }],
      },
    });
    expect(next).not.toBe(published);
    expect(next).toEqual({
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [{ ...session, usedPercent: 55 }, weekly],
    });
  });
});

describe("several sessions reporting one allowance after a reset", () => {
  const before = { ...session, usedPercent: 100 };
  const after = { ...session, usedPercent: 0, resetsAt: "2026-09-03T17:00:00.000Z" };
  const at = (second: number) => `2026-09-03T12:00:${String(second).padStart(2, "0")}.000Z`;
  const apply = (previous: typeof published, window: object, second: number) =>
    applyUsageLimitsUpdate({
      previous,
      checkedAt: at(second),
      update: { windows: [window as typeof session] },
    }) as typeof published;

  it("does not flip back when a session still reports the earlier period", () => {
    let limits = apply({ checkedAt, windows: [before, weekly] }, after, 1);
    expect(limits.windows[0]).toEqual(after);
    const reset = limits;
    for (let second = 2; second < 20; second += 2) {
      limits = apply(limits, before, second);
      limits = apply(limits, after, second + 1);
    }
    expect(limits).toBe(reset);
    expect(apply(limits, { ...after, usedPercent: 3 }, 30).windows[0]?.usedPercent).toBe(3);
  });

  it("ignores a lagging session's lower usage and rounded reset times", () => {
    const limits = { checkedAt, windows: [{ ...session, usedPercent: 42 }, weekly] };
    expect(apply(limits, { ...session, usedPercent: 40 }, 1)).toBe(limits);
    const rounded = { ...session, usedPercent: 41, resetsAt: "2026-09-03T14:00:31.000Z" };
    expect(apply(limits, rounded, 1)).toBe(limits);
  });

  it("holds a refill that keeps the reset time against sessions that missed it", () => {
    const refilled = { ...before, usedPercent: 0 };
    const probed = resolveUsageLimitsAfterProbe({
      published: { checkedAt, windows: [before, weekly] },
      probed: { checkedAt: at(5), windows: [refilled, weekly] },
    }) as typeof published;
    expect(apply(probed, before, 6)).toBe(probed);
    expect(apply(probed, { ...before, usedPercent: 4 }, 7).windows[0]?.usedPercent).toBe(4);
  });

  it("accepts a different plan's window", () => {
    const monthly = { ...session, kind: "monthly", windowDurationMins: 43_200, usedPercent: 1 };
    expect(apply(published, monthly, 1).windows.some(({ usedPercent }) => usedPercent === 1)).toBe(
      true,
    );
  });
});

describe("resolveUsageLimitsAfterProbe", () => {
  it("uses read order for windows while taking metadata from the successful probe", () => {
    const live = {
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [
        { ...session, usedPercent: 95 },
        { ...weekly, usedPercent: 70 },
      ],
      resetCredits: { availableCount: 2 },
      externalUsage: { label: "Old dashboard", url: "https://example.com/old" },
    };
    const probed = {
      ...published,
      windows: [{ ...session, usedPercent: 0 }],
      resetCredits: { availableCount: 1 },
      externalUsage: { label: "Usage dashboard", url: "https://example.com/usage" },
    };

    expect(resolveUsageLimitsAfterProbe({ published: live, probed })).toEqual({
      ...probed,
      checkedAt: live.checkedAt,
      windows: live.windows,
    });

    const sameTime = { ...probed, checkedAt: live.checkedAt };
    const newer = { ...probed, checkedAt: "2026-09-03T12:00:06.000Z" };
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: sameTime })).toEqual(sameTime);
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: newer })).toEqual(newer);
  });

  it("keeps the last good windows through a failed probe but not an unsupported one", () => {
    const failed = { checkedAt, windows: [], unavailable: { reason: "probeFailed" as const } };
    const unsupported = { checkedAt, windows: [], unavailable: { reason: "unsupported" as const } };
    expect(resolveUsageLimitsAfterProbe({ published, probed: failed })).toBe(published);
    expect(resolveUsageLimitsAfterProbe({ published, probed: unsupported })).toBe(unsupported);
    expect(resolveUsageLimitsAfterProbe({ published: undefined, probed: failed })).toBe(failed);
  });
});
