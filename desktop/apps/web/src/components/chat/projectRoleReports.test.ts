import { RunId, ThreadId, TurnItemId, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { projectRoleReports } from "./projectRoleReports";

const threadId = ThreadId.make("example");
const other = ThreadId.make("elsewhere");
const run = { id: RunId.make("initial"), threadId, ordinal: 1, status: "running" } as const;
const next = { ...run, id: RunId.make("later"), ordinal: 2 };
const notice = {
  type: "system_notice",
  id: TurnItemId.make("first"),
  threadId,
  runId: run.id,
  ordinal: 1,
  status: "completed",
  title: null,
  message: "Done",
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  parentItemId: null,
  nativeItemRef: null,
  startedAt: null,
  completedAt: null,
  updatedAt: DateTime.makeUnsafe(0),
} as const satisfies OrchestrationV2TurnItem;
const worker = {
  ...notice,
  roleReport: { role: "worker", index: 1, model: "selected", instanceId: "service" },
} as const;

describe("project role reports", () => {
  it("ignores drafts, unrelated notices, and reports from another thread", () => {
    expect(projectRoleReports(threadId, null)).toEqual([]);
    expect(
      projectRoleReports(threadId, {
        runs: [run],
        turnItems: [notice, { ...worker, threadId: other }],
      }),
    ).toEqual([]);
  });

  it("keeps the active report while a future turn is queued, then clears it on a new run", () => {
    expect(
      projectRoleReports(threadId, {
        runs: [run, { ...next, status: "queued" }],
        turnItems: [worker],
      }),
    ).toHaveLength(1);
    expect(
      projectRoleReports(threadId, {
        runs: [next, { ...run, status: "completed" }],
        turnItems: [worker],
      }),
    ).toEqual([]);
    expect(
      projectRoleReports(threadId, {
        runs: [{ ...run, status: "rolled_back" }],
        turnItems: [worker],
      }),
    ).toEqual([]);
  });

  it("orders the worker rows by number and preserves independently reported model and usage", () => {
    const advisor = {
      ...notice,
      id: TurnItemId.make("advisor"),
      roleReport: {
        ...worker.roleReport,
        role: "advisor",
        reportedModel: "provider-result",
        usage: { inputTokens: 140, cachedInputTokens: 100, outputTokens: 32 },
        report: "Check the path.",
      },
    } as const;
    const second = {
      ...worker,
      id: TurnItemId.make("second"),
      roleReport: { ...worker.roleReport, index: 2 },
    };
    const reports = projectRoleReports(threadId, {
      runs: [{ ...run, status: "completed" }],
      turnItems: [advisor, second, worker],
    });
    expect(reports.map((item) => item.id)).toEqual([worker.id, second.id, advisor.id]);
    expect(reports[0]?.roleReport.reportedModel).toBeUndefined();
    expect(reports[2]?.roleReport).toEqual(advisor.roleReport);
  });

  it("keeps completed work and failures while clearing stale progress after an interrupted run", () => {
    const pending = {
      ...worker,
      id: TurnItemId.make("pending"),
      status: "running",
      message: "Working…",
    } as const;
    const failed = {
      ...worker,
      id: TurnItemId.make("failed"),
      status: "failed",
      message: "Unavailable",
    } as const;
    expect(projectRoleReports(threadId, { runs: [run], turnItems: [pending] })[0]?.status).toBe(
      "running",
    );
    const stopped = projectRoleReports(threadId, {
      runs: [{ ...run, status: "cancelled" }],
      turnItems: [pending, worker, failed],
    });
    expect(stopped.map((item) => [item.status, item.message])).toEqual([
      ["interrupted", ""],
      ["completed", "Done"],
      ["failed", "Unavailable"],
    ]);
  });
});
