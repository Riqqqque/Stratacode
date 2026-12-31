import * as nodeFs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { helperIsAlive, updateStages } from "./WindowsLaunch.ts";

const day = 24 * 60 * 60_000;
const known = new Set([
  "Stratacode",
  "previous",
  "update.log",
  "ready",
  "ready.interrupted",
  "relaunch",
  "reopen",
  "resumed",
  "failed",
  "keep-current",
  "superseded",
]);

// Electron presents .asar files as directories, so a recursive delete through the
// patched module fails partway. Plain Node, used by the tests, has no original-fs.
function unpatchedFs(): typeof nodeFs {
  if (!process.versions.electron) return nodeFs;
  return createRequire(import.meta.url)("original-fs") as typeof nodeFs;
}

/**
 * Every update keeps the replaced version beside the app, close to 1 GB each. Keep the
 * newest completed backup for a rollback and remove older ones and abandoned downloads.
 * Only the folder created by the installer qualifies. A portable copy can share its
 * parent with unrelated copies, whose backups look the same.
 */
export async function pruneWindowsBackups(
  executable: string,
  isAlive: (ready: string) => boolean = helperIsAlive,
): Promise<number> {
  const fs = unpatchedFs();
  const live = path.dirname(executable);
  if (
    path.basename(live).toLowerCase() !== "app" ||
    !fs.existsSync(path.join(path.dirname(live), "unins000.exe"))
  )
    return 0;
  const backups: Array<{ stage: string; at: number }> = [];
  const remove: string[] = [];
  for (const stage of updateStages(executable)) {
    try {
      // Anything unrecognized may belong to the user.
      if (fs.readdirSync(stage).some((name) => !known.has(name))) continue;
      const ready = path.join(stage, "ready");
      if (fs.existsSync(ready) && isAlive(ready)) continue;
      const log = path.join(stage, "update.log");
      const at = fs.statSync(fs.existsSync(log) ? log : stage).mtimeMs;
      const complete =
        !fs.existsSync(path.join(stage, "Stratacode")) &&
        ["Stratacode.exe", "resources/app.asar", "resources/server.asar"].every((name) =>
          fs.existsSync(path.join(stage, "previous", name)),
        );
      if (complete) backups.push({ stage, at });
      // A recent unfinished one may still be downloading, or be offered as a retry.
      else if (Date.now() - at > day) remove.push(stage);
    } catch {
      // Leave a folder that cannot be inspected.
    }
  }
  backups.sort((a, b) => b.at - a.at);
  // Without a backup to fall back on, an unfinished folder may hold the only spare copy.
  if (backups.length === 0) return 0;
  remove.push(...backups.slice(1).map(({ stage }) => stage));
  let removed = 0;
  for (const stage of remove) {
    try {
      await fs.promises.rm(stage, { recursive: true, force: true, maxRetries: 3 });
      removed++;
    } catch {
      // In use or protected. The next start tries again.
    }
  }
  return removed;
}
