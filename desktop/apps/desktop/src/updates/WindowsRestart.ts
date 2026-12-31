/* oxlint-disable effecttsgo/node-builtin-import -- The primary Windows backend persists work in local SQLite. */
import { DatabaseSync } from "node:sqlite";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";

// Use the server's pending-work predicates (KeepAwake.hasProviderWork).
// Also defer for schedules, workflows and unawaited background work. One snapshot
// covers all local clients including the phone, without reading chat text into JS.
export function databaseIsIdle(db: DatabaseSync): boolean {
  const row = db
    .prepare(`
    SELECT (
      EXISTS (
        SELECT 1 FROM orchestration_v2_projection_runs
        WHERE status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
          -- A held message waits for the user to release it and survives a restart.
          AND NOT (status = 'queued' AND (CASE WHEN json_valid(payload_json)
               THEN json_extract(payload_json, '$.queueHeld') END) IS 1)
      )
      OR EXISTS (
        SELECT 1 FROM orchestration_v2_projection_provider_threads AS provider_thread
        WHERE (CASE WHEN json_valid(provider_thread.payload_json)
               THEN json_array_length(provider_thread.payload_json, '$.pendingBackgroundTasks') > 0
               ELSE 1 END)
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_threads AS owner
            WHERE owner.thread_id = provider_thread.thread_id AND owner.deleted_at IS NOT NULL
          )
      )
      OR EXISTS (SELECT 1 FROM scheduled_tasks WHERE last_run_status = 'running')
      OR EXISTS (SELECT 1 FROM workflow_runs WHERE status IN ('running', 'waiting'))
    ) AS busy
  `)
    .get();
  return row?.busy === 0;
}

export const canRestartWindows = Effect.fn("desktop.updates.canRestartWindows")(function* (
  pool: DesktopBackendPool.DesktopBackendPool["Service"],
  databasePath: string,
) {
  const instances = yield* pool.list;
  const primary = instances[0];
  if (instances.length !== 1 || primary?.id !== DesktopBackendPool.PRIMARY_INSTANCE_ID)
    return false;
  if (!(yield* primary.snapshot).ready) return false;
  const config = yield* primary.currentConfig;
  if (Option.isNone(config) || config.value.runningDistro !== undefined) return false;
  return yield* Effect.sync(() => {
    try {
      const db = new DatabaseSync(databasePath, { readOnly: true });
      try {
        db.exec("PRAGMA busy_timeout = 0");
        return databaseIsIdle(db);
      } finally {
        db.close();
      }
    } catch {
      // Missing, locked or changed schema. Never infer idle from an inspection failure.
      return false;
    }
  });
});
