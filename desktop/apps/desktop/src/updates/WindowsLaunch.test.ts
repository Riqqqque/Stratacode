import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { afterEach, assert, beforeEach, it, vi } from "@effect/vitest";
import {
  clearWindowsUpdateFailure,
  handOffWindowsLaunch,
  reopenWithUserEnvironment,
  resumeWindowsUpdate,
  windowsUpdateFailed,
} from "./WindowsLaunch.ts";

const proof = "A".repeat(64);
const alive = () => true;
const dead = () => false;
let parent: string;
let exe: string;
let stage: string;
const at = (name: string) => path.join(stage, name);
const mark = (data: object = {}) =>
  fs.writeFileSync(
    at("ready"),
    JSON.stringify({ helper: 1, executable: exe, version: "1.2.4", proof, ...data }),
  );

beforeEach(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), "stratacode-swap-"));
  exe = path.join(parent, "app", "Stratacode.exe");
  stage = fs.mkdtempSync(path.join(parent, ".stratacode-update-"));
  fs.mkdirSync(at("Stratacode"));
  fs.writeFileSync(path.join(at("Stratacode"), "Stratacode.exe"), "new");
});
afterEach(() => fs.rmSync(parent, { recursive: true, force: true }));

it("hands a rapid reopen only to the live helper for this exact application", () => {
  for (const data of ["1", "{", JSON.stringify({ helper: process.pid, executable: exe })]) {
    fs.writeFileSync(at("ready"), data);
    assert.isFalse(handOffWindowsLaunch(exe, alive));
  }
  mark({ executable: exe + ".other" });
  assert.isFalse(handOffWindowsLaunch(exe, alive));
  mark();
  assert.isFalse(handOffWindowsLaunch(exe, dead));
  // No process holds the marker, so the real check must also treat it as abandoned.
  assert.isFalse(handOffWindowsLaunch(exe));
  assert.isFalse(fs.existsSync(at("reopen")));

  assert.isTrue(handOffWindowsLaunch(exe, alive));
  assert.isTrue(handOffWindowsLaunch(exe, alive));
  assert.equal(fs.readFileSync(at("reopen"), "utf8"), "1");
  const stale = new Date(Date.now() - 100_000);
  fs.utimesSync(at("reopen"), stale, stale);
  assert.isFalse(handOffWindowsLaunch(exe, alive));
  assert.equal(fs.readFileSync(at("keep-current"), "utf8"), "1");
  assert.isFalse(handOffWindowsLaunch(exe, alive));
  fs.unlinkSync(at("ready"));
  assert.isFalse(handOffWindowsLaunch(exe, alive));
});

it("continues an update interrupted by shutdown exactly once", () => {
  mark();
  fs.writeFileSync(at("reopen"), "1");
  const resume = vi.fn(() => true);
  assert.isTrue(resumeWindowsUpdate(exe, "1.2.3", resume, dead));
  assert.deepEqual(resume.mock.calls, [
    [{ stage, live: path.dirname(exe), version: "1.2.4", proof }],
  ] as never);
  assert.isTrue(fs.existsSync(at("relaunch")));
  assert.isFalse(fs.existsSync(at("ready")));
  assert.isFalse(fs.existsSync(at("reopen")));
  // A second interruption must open the current version instead of looping.
  mark();
  assert.isFalse(resumeWindowsUpdate(exe, "1.2.3", resume, dead));
  assert.equal(resume.mock.calls.length, 1);
});

it("starts normally when the interrupted update cannot be continued", () => {
  mark();
  assert.isFalse(resumeWindowsUpdate(exe, "1.2.3", () => false, dead));
  assert.isFalse(fs.existsSync(at("relaunch")));
});

for (const [label, version, prepare, isAlive] of [
  ["a live helper", "1.2.3", () => mark(), alive],
  ["the same version", "1.2.4", () => mark(), dead],
  ["a newer app", "1.10.0", () => mark(), dead],
  ["an invalid proof", "1.2.3", () => mark({ proof: "nope" }), dead],
  ["an older helper format", "1.2.3", () => mark({ proof: undefined }), dead],
  ["a completed swap", "1.2.3", () => (mark(), fs.mkdirSync(at("previous"))), dead],
  ["a declined swap", "1.2.3", () => (mark(), fs.writeFileSync(at("keep-current"), "1")), dead],
] as const) {
  it("does not resume " + label, () => {
    prepare();
    const resume = vi.fn(() => true);
    assert.isFalse(resumeWindowsUpdate(exe, version, resume, isAlive));
    assert.equal(resume.mock.calls.length, 0);
    assert.isTrue(fs.existsSync(at("ready")));
  });
}

it("remembers a failed swap for that version until the next attempt", () => {
  assert.isFalse(windowsUpdateFailed(exe, "1.2.4"));
  fs.writeFileSync(at("failed"), "1.2.4");
  assert.isTrue(windowsUpdateFailed(exe, "1.2.4"));
  assert.isFalse(windowsUpdateFailed(exe, "1.2.5"));
  clearWindowsUpdateFailure(exe);
  assert.isFalse(windowsUpdateFailed(exe, "1.2.4"));
  assert.isTrue(fs.existsSync(at("Stratacode")));
});

it("reopens through Explorer once when an older helper passed on its environment", () => {
  fs.writeFileSync(path.join(parent, "explorer.exe"), "");
  const names = ["SC_STAGE", "SC_LIVE", "SC_SCRIPT", "SC_OWNER", "SC_ACTION", "SC_VERSION"];
  const env = Object.fromEntries([...names, "SC_PROOF"].map((name) => [name, "x"]));
  const start = vi.fn();
  assert.isTrue(reopenWithUserEnvironment(exe, { SYSTEMROOT: parent, TEMP: "t", ...env }, start));
  assert.deepEqual(start.mock.calls, [
    [path.join(parent, "explorer.exe"), { SYSTEMROOT: parent, TEMP: "t" }],
  ]);
  // The environment it passes on must never trigger another reopen.
  assert.isFalse(reopenWithUserEnvironment(exe, start.mock.calls[0]![1], start));
  assert.isFalse(reopenWithUserEnvironment(exe, { SYSTEMROOT: parent, SC_STAGE: "x" }, start));
  assert.isFalse(reopenWithUserEnvironment(exe, { SYSTEMROOT: exe, ...env }, start));
  assert.equal(start.mock.calls.length, 1);
});
