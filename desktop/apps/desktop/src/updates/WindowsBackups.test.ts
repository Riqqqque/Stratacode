import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, assert, beforeEach, it } from "@effect/vitest";
import { pruneWindowsBackups } from "./WindowsBackups.ts";

let parent: string;
let exe: string;
const dead = () => false;
const write = (file: string, text = "x") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const layout = (dir: string) => {
  for (const name of ["Stratacode.exe", "resources/app.asar", "resources/server.asar"])
    write(path.join(dir, name));
};
function stage(id: string, days: number, folder: "previous" | "Stratacode" = "previous") {
  const dir = path.join(parent, ".stratacode-update-" + id);
  layout(path.join(dir, folder));
  const log = path.join(dir, "update.log");
  write(log);
  const at = new Date(Date.now() - days * 86_400_000);
  fs.utimesSync(log, at, at);
  return dir;
}
const left = () =>
  fs
    .readdirSync(parent)
    .filter((name) => name.startsWith(".stratacode"))
    .map((name) => name.slice(-6))
    .sort();

beforeEach(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), "stratacode-prune-"));
  exe = path.join(parent, "app", "Stratacode.exe");
  layout(path.dirname(exe));
  write(path.join(parent, "unins000.exe"));
});
afterEach(() => fs.rmSync(parent, { recursive: true, force: true }));

it("keeps only the newest completed backup and never touches the app", async () => {
  stage("aaaaaa", 5);
  stage("bbbbbb", 0);
  stage("cccccc", 2);
  assert.equal(await pruneWindowsBackups(exe, dead), 2);
  assert.deepEqual(left(), ["bbbbbb"]);
  assert.isTrue(fs.existsSync(exe));
  assert.equal(await pruneWindowsBackups(exe, dead), 0);
});

it("removes abandoned downloads but keeps recent ones", async () => {
  stage("aaaaaa", 1);
  stage("bbbbbb", 3, "Stratacode");
  stage("cccccc", 0.5, "Stratacode");
  assert.equal(await pruneWindowsBackups(exe, dead), 1);
  assert.deepEqual(left(), ["aaaaaa", "cccccc"]);
});

it("does not count an incomplete copy as the backup to keep", async () => {
  stage("aaaaaa", 9);
  fs.rmSync(path.join(stage("bbbbbb", 2), "previous", "resources", "server.asar"));
  assert.equal(await pruneWindowsBackups(exe, dead), 1);
  assert.deepEqual(left(), ["aaaaaa"]);
});

it("leaves everything alone when there is no completed backup", async () => {
  stage("aaaaaa", 9, "Stratacode");
  assert.equal(await pruneWindowsBackups(exe, dead), 0);
  assert.deepEqual(left(), ["aaaaaa"]);
});

it("skips an update in progress and folders with unrecognized files", async () => {
  stage("aaaaaa", 0);
  write(path.join(stage("bbbbbb", 4, "Stratacode"), "ready"));
  write(path.join(stage("cccccc", 4), "notes.txt"));
  assert.equal(await pruneWindowsBackups(exe, () => true), 0);
  assert.deepEqual(left(), ["aaaaaa", "bbbbbb", "cccccc"]);
});

it("does not follow a link out of a backup", async () => {
  const outside = path.join(parent, "mine");
  write(path.join(outside, "keep.txt"));
  stage("aaaaaa", 0);
  fs.symlinkSync(outside, path.join(stage("bbbbbb", 4), "previous", "link"), "junction");
  assert.equal(await pruneWindowsBackups(exe, dead), 1);
  assert.isTrue(fs.existsSync(path.join(outside, "keep.txt")));
});

it("ignores portable copies, which can share their folder", async () => {
  fs.unlinkSync(path.join(parent, "unins000.exe"));
  stage("aaaaaa", 5);
  stage("bbbbbb", 0);
  assert.equal(await pruneWindowsBackups(exe, dead), 0);
  assert.deepEqual(left(), ["aaaaaa", "bbbbbb"]);
});
