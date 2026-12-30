import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { assert, it } from "@effect/vitest";
import { handOffWindowsLaunch } from "./WindowsLaunch.ts";

it("hands a rapid reopen only to the live helper for this exact application", () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "stratacode-swap-"));
  try {
    const exe = path.join(parent, "app", "Stratacode.exe");
    const stage = fs.mkdtempSync(path.join(parent, ".stratacode-update-"));
    const ready = path.join(stage, "ready");
    const reopen = path.join(stage, "reopen");
    const next = path.join(stage, "Stratacode", "Stratacode.exe");
    fs.mkdirSync(path.dirname(next));
    fs.writeFileSync(next, "new");
    for (const data of [
      "1",
      "{",
      JSON.stringify({ helper: -1, executable: exe }),
      JSON.stringify({ helper: process.pid, executable: exe + ".other" }),
      JSON.stringify({ helper: 2147483647, executable: exe }),
    ]) {
      fs.writeFileSync(ready, data);
      assert.isFalse(handOffWindowsLaunch(exe));
      assert.isFalse(fs.existsSync(reopen));
    }
    fs.writeFileSync(ready, JSON.stringify({ helper: process.pid, executable: exe }));
    assert.isTrue(handOffWindowsLaunch(exe));
    assert.isTrue(handOffWindowsLaunch(exe));
    assert.equal(fs.readFileSync(reopen, "utf8"), "1");
    const stale = new Date(Date.now() - 100_000);
    fs.utimesSync(reopen, stale, stale);
    assert.isFalse(handOffWindowsLaunch(exe));
    assert.equal(fs.readFileSync(path.join(stage, "keep-current"), "utf8"), "1");
    assert.isFalse(handOffWindowsLaunch(exe));
    fs.unlinkSync(next);
    assert.isFalse(handOffWindowsLaunch(exe));
    fs.unlinkSync(ready);
    assert.isFalse(handOffWindowsLaunch(exe));
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
