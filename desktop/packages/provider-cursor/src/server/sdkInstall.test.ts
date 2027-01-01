import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { cliArchiveTarCommand } from "@t3tools/shared/cliRelease";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { cursorSdkPackages, installCursorSdk, type CursorSdkPackage } from "./sdkInstall.ts";

let root: string;
beforeEach(() => {
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cursor-sdk-install-"));
});
afterEach(() => NodeFS.rmSync(root, { recursive: true, force: true }));

/** Packs a package the way npm does, with everything under `package/`. */
function pack(name: string, source: string): { pkg: CursorSdkPackage; data: Buffer } {
  const work = NodeFS.mkdtempSync(NodePath.join(root, "pack-"));
  NodeFS.mkdirSync(NodePath.join(work, "package"));
  NodeFS.writeFileSync(
    NodePath.join(work, "package", "package.json"),
    JSON.stringify({ name, version: "1.0.0", main: "index.js" }),
  );
  NodeFS.writeFileSync(NodePath.join(work, "package", "index.js"), source);
  const archive = NodePath.join(work, "out.tgz");
  NodeChildProcess.execFileSync(cliArchiveTarCommand(process.platform, process.env), [
    "-czf",
    archive,
    "-C",
    work,
    "package",
  ]);
  const data = NodeFS.readFileSync(archive);
  const integrity = `sha512-${NodeCrypto.createHash("sha512").update(data).digest("base64")}`;
  return { pkg: { name, version: "1.0.0", integrity }, data };
}

const respond = (data: Buffer, status = 200) => new Response(new Uint8Array(data), { status });

describe("Cursor SDK install", () => {
  it("pins the same packages as the lockfile on every supported platform", () => {
    const lock = NodeFS.readFileSync(
      NodePath.join(import.meta.dirname, "../../../../pnpm-lock.yaml"),
      "utf8",
    );
    for (const [platform, arch] of [
      ["win32", "x64"],
      ["darwin", "arm64"],
      ["darwin", "x64"],
      ["linux", "arm64"],
      ["linux", "x64"],
    ] as const) {
      const packages = cursorSdkPackages(platform, arch)!;
      expect(packages).toHaveLength(5);
      for (const { name, version, integrity } of packages) {
        const key = name.startsWith("@") ? `'${name}@${version}'` : `${name}@${version}`;
        expect(lock).toMatch(
          new RegExp(
            `\\n  ${RegExp.escape(key)}:\\r?\\n    resolution: \\{integrity: ${RegExp.escape(integrity)}\\}`,
          ),
        );
      }
    }
    expect(cursorSdkPackages("win32", "arm64")).toBeNull();
  });

  it("installs verified packages side by side so the SDK can load them", async () => {
    const sdk = pack("@cursor/sdk", 'module.exports = require("helper") + 1;');
    const helper = pack("helper", "module.exports = 41;");
    const urls: string[] = [];
    const directory = NodePath.join(root, "state", "cursor-sdk", "1.0.0");
    await installCursorSdk({
      directory,
      packages: [sdk.pkg, helper.pkg],
      fetch: async (url) => {
        urls.push(url);
        return respond(url.includes("helper") ? helper.data : sdk.data);
      },
    });
    expect(urls.toSorted()).toEqual([
      "https://registry.npmjs.org/@cursor/sdk/-/sdk-1.0.0.tgz",
      "https://registry.npmjs.org/helper/-/helper-1.0.0.tgz",
    ]);
    const load = NodeModule.createRequire(NodePath.join(directory, "package.json"));
    expect(load("@cursor/sdk")).toBe(42);
    expect(NodeFS.readdirSync(NodePath.dirname(directory))).toEqual(["1.0.0"]);
  });

  it.each([
    ["a changed download", async () => respond(Buffer.from("changed")), /security check/],
    ["a refused download", async () => respond(Buffer.alloc(0), 503), /Could not download/],
    [
      "no connection",
      async () => {
        throw new TypeError("fetch failed");
      },
      /Could not download/,
    ],
  ])("leaves nothing behind after %s", async (_name, fetchPackage, message) => {
    const directory = NodePath.join(root, "cursor-sdk", "1.0.0");
    const { pkg } = pack("@cursor/sdk", "");
    await expect(
      installCursorSdk({ directory, packages: [pkg], fetch: fetchPackage }),
    ).rejects.toThrow(message);
    expect(NodeFS.readdirSync(NodePath.dirname(directory))).toEqual([]);
  });

  it("explains a folder it cannot write to", async () => {
    NodeFS.writeFileSync(NodePath.join(root, "cursor-sdk"), "a file, not a folder");
    await expect(
      installCursorSdk({ directory: NodePath.join(root, "cursor-sdk", "1.0.0"), packages: [] }),
    ).rejects.toThrow(/folder permissions/);
  });

  it.runIf(process.platform === "win32")("waits for a scanner to release new files", async () => {
    const { pkg, data } = pack("@cursor/sdk", "module.exports = 1;");
    const directory = NodePath.join(root, "cursor-sdk", "1.0.0");
    const installing = installCursorSdk({
      directory,
      packages: [pkg],
      fetch: async () => {
        // An open handle inside the staged folder blocks its rename, as a scanner does.
        const stage = NodeFS.readdirSync(NodePath.dirname(directory))[0]!;
        const held = NodePath.join(NodePath.dirname(directory), stage, "held");
        NodeFS.writeFileSync(held, "");
        const handle = NodeFS.openSync(held, "r");
        setTimeout(() => NodeFS.closeSync(handle), 1_200);
        return respond(data);
      },
    });
    await installing;
    expect(NodeFS.existsSync(NodePath.join(directory, "node_modules/@cursor/sdk/index.js"))).toBe(
      true,
    );
  });
});
