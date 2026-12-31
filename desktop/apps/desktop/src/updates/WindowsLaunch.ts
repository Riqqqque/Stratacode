import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { resumePortableInstall } from "./PortableInstall.ts";

const stageName = /^\.stratacode-update-[a-zA-Z0-9]{6}$/;
const release = /^\d+\.\d+\.\d+$/;

export function updateStages(executable: string): string[] {
  const parent = path.dirname(path.dirname(executable));
  try {
    return fs
      .readdirSync(parent)
      .filter((name) => stageName.test(name))
      .map((name) => path.join(parent, name))
      .filter((stage) => fs.lstatSync(stage).isDirectory());
  } catch {
    return [];
  }
}

function newer(version: string, current: string): boolean {
  if (!release.test(version) || !release.test(current)) return false;
  const a = version.split(".").map(Number);
  const b = current.split(".").map(Number);
  const index = a.findIndex((part, i) => part !== b[i]);
  return index !== -1 && a[index]! > b[index]!;
}

// The helper keeps the marker open without sharing writes. Windows releases it when
// the process ends for any reason, unlike a process ID that another app can reuse.
export function helperIsAlive(ready: string): boolean {
  try {
    fs.closeSync(fs.openSync(ready, "r+"));
    return false;
  } catch (error) {
    return ["EBUSY", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "");
  }
}

function readTransaction(stage: string, executable: string) {
  const ready = path.join(stage, "ready");
  const stat = fs.lstatSync(ready);
  if (!stat.isFile() || stat.size > 4096) return undefined;
  const signal: unknown = JSON.parse(fs.readFileSync(ready, "utf8"));
  // Markers without a proof come from older helpers. They never lock the file and
  // cannot be resumed, so a leftover one must not affect startup.
  if (
    !signal ||
    typeof signal !== "object" ||
    !("executable" in signal) ||
    typeof signal.executable !== "string" ||
    signal.executable.toLowerCase() !== executable.toLowerCase() ||
    !("version" in signal) ||
    typeof signal.version !== "string" ||
    !("proof" in signal) ||
    typeof signal.proof !== "string" ||
    !/^[0-9A-F]{64}$/.test(signal.proof)
  )
    return undefined;
  const next = path.join(stage, "Stratacode");
  if (
    !fs.lstatSync(next).isDirectory() ||
    !fs.lstatSync(path.join(next, "Stratacode.exe")).isFile()
  )
    return undefined;
  return { ready, version: signal.version, proof: signal.proof };
}

// Called synchronously after acquiring the single-instance lock. Old updater
// directories can contain backups, so a directory alone is never a signal.
export function handOffWindowsLaunch(
  executable: string,
  isAlive: (ready: string) => boolean = helperIsAlive,
): boolean {
  for (const stage of updateStages(executable)) {
    try {
      const transaction = readTransaction(stage, executable);
      if (!transaction || !isAlive(transaction.ready)) continue;
      const reopen = path.join(stage, "reopen");
      if (!fs.existsSync(reopen)) fs.writeFileSync(reopen, "1", { flag: "wx" });
      const request = fs.lstatSync(reopen);
      if (!request.isFile() || !fs.existsSync(transaction.ready)) continue;
      // A hung helper must not consume every subsequent launch.
      if (Date.now() - request.mtimeMs > 90_000) {
        fs.writeFileSync(path.join(stage, "keep-current"), "1", { flag: "wx" });
        continue;
      }
      return true;
    } catch {
      // A stale, unreadable or completed transaction must not prevent startup.
    }
  }
  return false;
}

/**
 * Update helpers before 0.5.15 reopened the app with their own minimal environment, so
 * terminals and provider CLIs lost APPDATA, PATHEXT and more. Explorer still has the
 * user's environment. Call before taking the single-instance lock.
 */
export function reopenWithUserEnvironment(
  executable: string,
  env: Readonly<Record<string, string | undefined>>,
  start: (command: string, env: Record<string, string | undefined>) => void = (command, clean) => {
    const child = spawn(command, [executable], { detached: true, stdio: "ignore", env: clean });
    child.on("error", () => {});
    child.unref();
  },
): boolean {
  const helper = (name: string) => /^SC_(STAGE|LIVE|SCRIPT|OWNER|ACTION|VERSION)$/i.test(name);
  const root = env.SystemRoot ?? env.SYSTEMROOT;
  if (!root || Object.keys(env).filter(helper).length < 6) return false;
  const explorer = path.join(root, "explorer.exe");
  if (!fs.existsSync(explorer)) return false;
  // Without the helper's variables the next start cannot repeat this.
  start(explorer, Object.fromEntries(Object.entries(env).filter(([name]) => !/^SC_/i.test(name))));
  return true;
}

/**
 * Windows ends the helper with the session, so shutting down with an update queued
 * used to discard it. Continue that verified update once, before any window opens.
 */
export function resumeWindowsUpdate(
  executable: string,
  currentVersion: string,
  resume: typeof resumePortableInstall = resumePortableInstall,
  isAlive: (ready: string) => boolean = helperIsAlive,
): boolean {
  for (const stage of updateStages(executable)) {
    try {
      const transaction = readTransaction(stage, executable);
      if (
        !transaction ||
        !newer(transaction.version, currentVersion) ||
        ["previous", "keep-current"].some((name) => fs.existsSync(path.join(stage, name))) ||
        isAlive(transaction.ready)
      )
        continue;
      // An exclusive marker limits this to one attempt. A failure falls back to a normal start.
      fs.writeFileSync(path.join(stage, "resumed"), "1", { flag: "wx" });
      fs.unlinkSync(transaction.ready);
      // Clear requests from before the shutdown. The new one must be recent.
      fs.rmSync(path.join(stage, "reopen"), { force: true });
      const { version, proof } = transaction;
      if (!resume({ stage, live: path.dirname(executable), version, proof })) continue;
      fs.writeFileSync(path.join(stage, "relaunch"), "1");
      return true;
    } catch {
      // Already attempted, locked or incomplete. The sidebar offers the update again.
    }
  }
  return false;
}

/** Whether an earlier swap to this version failed after the app closed. */
export function windowsUpdateFailed(executable: string, version: string): boolean {
  return updateStages(executable).some((stage) => {
    try {
      return fs.readFileSync(path.join(stage, "failed"), "utf8").trim() === version;
    } catch {
      return false;
    }
  });
}

/** A new attempt replaces the previous result. Leaves the staged files and logs alone. */
export function clearWindowsUpdateFailure(executable: string): void {
  for (const stage of updateStages(executable)) {
    try {
      fs.rmSync(path.join(stage, "failed"), { force: true });
    } catch {
      // Only affects the wording of the next offer.
    }
  }
}
