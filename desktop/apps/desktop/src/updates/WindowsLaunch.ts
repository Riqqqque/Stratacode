import * as fs from "node:fs";
import * as path from "node:path";

// Called synchronously after acquiring the single-instance lock. Old updater
// directories can contain backups, so a directory alone is never a signal.
export function handOffWindowsLaunch(executable: string): boolean {
  const parent = path.dirname(path.dirname(executable));
  let names: string[];
  try {
    names = fs.readdirSync(parent);
  } catch {
    return false;
  }
  for (const name of names) {
    if (!/^\.stratacode-update-[a-zA-Z0-9]{6}$/.test(name)) continue;
    const stage = path.join(parent, name);
    const ready = path.join(stage, "ready");
    try {
      if (!fs.lstatSync(stage).isDirectory()) continue;
      const stat = fs.lstatSync(ready);
      if (!stat.isFile() || stat.size > 4096) continue;
      const signal: unknown = JSON.parse(fs.readFileSync(ready, "utf8"));
      if (
        !signal ||
        typeof signal !== "object" ||
        !("helper" in signal) ||
        typeof signal.helper !== "number" ||
        !Number.isSafeInteger(signal.helper) ||
        signal.helper <= 0 ||
        !("executable" in signal) ||
        typeof signal.executable !== "string" ||
        signal.executable.toLowerCase() !== executable.toLowerCase()
      )
        continue;
      process.kill(signal.helper, 0);
      const next = path.join(stage, "Stratacode");
      if (
        !fs.lstatSync(next).isDirectory() ||
        !fs.lstatSync(path.join(next, "Stratacode.exe")).isFile()
      )
        continue;
      const reopen = path.join(stage, "reopen");
      if (!fs.existsSync(reopen)) fs.writeFileSync(reopen, "1", { flag: "wx" });
      const request = fs.lstatSync(reopen);
      if (!request.isFile() || !fs.existsSync(ready)) continue;
      // A hung helper or recycled PID must not consume every subsequent launch.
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
