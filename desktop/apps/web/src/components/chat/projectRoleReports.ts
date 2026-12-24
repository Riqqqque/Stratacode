import type { ThreadStructureTurnItem } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2Run, ThreadId } from "@t3tools/contracts";

type RoleNotice = Extract<ThreadStructureTurnItem, { type: "system_notice" }>;
type RunSummary = Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "threadId">;

export type ProjectRoleReport = Pick<RoleNotice, "id" | "status" | "message"> & {
  roleReport: NonNullable<RoleNotice["roleReport"]>;
};

export function projectRoleReports(
  threadId: ThreadId,
  projection: {
    readonly runs: ReadonlyArray<RunSummary>;
    readonly turnItems: ReadonlyArray<ThreadStructureTurnItem>;
  } | null,
): ProjectRoleReport[] {
  if (!projection) return [];
  let current: RunSummary | undefined;
  for (const run of projection.runs) {
    if (run.threadId !== threadId || run.status === "queued" || run.status === "rolled_back")
      continue;
    if (!current || run.ordinal > current.ordinal) current = run;
  }
  if (!current) return [];

  const results: ProjectRoleReport[] = [];
  for (const item of projection.turnItems) {
    if (
      item.type !== "system_notice" ||
      !item.roleReport ||
      item.threadId !== threadId ||
      item.runId !== current.id
    )
      continue;
    // A stopped run can outlive the last progress event written by a worker.
    const unsettled =
      item.status === "running" || item.status === "pending" || item.status === "waiting";
    const ended =
      current.status === "interrupted" ||
      current.status === "cancelled" ||
      current.status === "failed" ||
      current.status === "completed";
    results.push({
      id: item.id,
      status: unsettled && ended ? "interrupted" : item.status,
      message: unsettled && ended ? "" : item.message,
      roleReport: item.roleReport,
    });
  }
  return results.sort((a, b) =>
    a.roleReport.role === b.roleReport.role
      ? a.roleReport.index - b.roleReport.index
      : a.roleReport.role === "advisor"
        ? 1
        : -1,
  );
}
