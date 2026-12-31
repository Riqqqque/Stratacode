// oxlint-disable-next-line effecttsgo/node-builtin-import -- Exercise the exact read-only query on an isolated schema.
import { DatabaseSync } from "node:sqlite";
import { assert, it } from "@effect/vitest";
import { databaseIsIdle } from "./WindowsRestart.ts";

it("defers restart for every nonterminal run, workflow, schedule and pending background task", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE orchestration_v2_projection_runs (status TEXT, payload_json TEXT);
      CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, deleted_at TEXT);
      CREATE TABLE orchestration_v2_projection_provider_threads (thread_id TEXT, payload_json TEXT);
      CREATE TABLE scheduled_tasks (last_run_status TEXT);
      CREATE TABLE workflow_runs (status TEXT);
      INSERT INTO orchestration_v2_projection_runs VALUES
        ('completed', '{}'), ('failed', '{}'), ('interrupted', '{}'),
        ('queued', '{"queueHeld":true}');
      INSERT INTO scheduled_tasks VALUES ('succeeded');
      INSERT INTO workflow_runs VALUES ('paused');
    `);
    assert.isTrue(databaseIsIdle(db));
    const inserts = [
      ...["queued", "preparing", "starting", "running", "waiting"].map(
        (status) => `INSERT INTO orchestration_v2_projection_runs VALUES ('${status}', '{}')`,
      ),
      "INSERT INTO scheduled_tasks VALUES ('running')",
      "INSERT INTO workflow_runs VALUES ('running')",
      "INSERT INTO workflow_runs VALUES ('waiting')",
      `INSERT INTO orchestration_v2_projection_provider_threads VALUES ('a', '{"pendingBackgroundTasks":[{"kind":"subagent"}]}')`,
      "INSERT INTO orchestration_v2_projection_provider_threads VALUES ('a', 'invalid')",
    ];
    for (let mask = 0; mask < 2 ** inserts.length; mask++) {
      db.exec("BEGIN");
      inserts.forEach((insert, bit) => {
        if (mask & (1 << bit)) db.exec(insert);
      });
      assert.equal(databaseIsIdle(db), mask === 0, "activity mask " + mask);
      db.exec("ROLLBACK");
    }
    assert.isTrue(databaseIsIdle(db));
    // Only a message explicitly held in the queue is safe to leave across a restart.
    for (const [status, payload] of [
      ["queued", '{"queueHeld":false}'],
      ["queued", "invalid"],
      ["running", '{"queueHeld":true}'],
      ["waiting", '{"queueHeld":true}'],
    ]) {
      db.exec("BEGIN");
      db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?)").run(
        status!,
        payload!,
      );
      assert.isFalse(databaseIsIdle(db), status + " " + payload);
      db.exec("ROLLBACK");
    }
  } finally {
    db.close();
  }
});
