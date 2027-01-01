// Public desktop builds cannot redistribute @cursor/sdk, so the host fetches the official packages
// from npm the first time Grok Build needs them.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeTimers from "node:timers/promises";
import * as NodeUtil from "node:util";

import { cliArchiveTarCommand } from "@t3tools/shared/cliRelease";

const SDK_VERSION = "1.5.5";
const REGISTRY = "https://registry.npmjs.org";
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
export const CURSOR_SDK_DIRECTORY_ENV = "STRATACODE_CURSOR_SDK_DIR";

export interface CursorSdkPackage {
  readonly name: string;
  readonly version: string;
  /** From pnpm-lock.yaml; sdkInstall.test.ts keeps the two in step. */
  readonly integrity: string;
}

const COMMON_PACKAGES: ReadonlyArray<CursorSdkPackage> = [
  {
    name: "@cursor/sdk",
    version: SDK_VERSION,
    integrity:
      "sha512-V2lMLr9RJYcOoes94o7w00b52fO8EZJVJDs4vb22nNjizQVt1Dgj93qMdYLUy2ING4Ls5UAtTUWkxREhssjvJA==",
  },
  {
    name: "@statsig/js-client",
    version: "3.31.0",
    integrity:
      "sha512-LFa5E0LjT6sTfZv3sNGoyRLSZ1078+agdgOA+Vm1ecjG+KbSOfBLTW7hMwimrJ29slRwbYDzbtKaPJo/R37N2g==",
  },
  {
    name: "@statsig/client-core",
    version: "3.31.0",
    integrity:
      "sha512-SuxQD6TmVszPG7FoMKwTk/uyBuVFk7XnxI3T/E0uyb7PL7GNjONtfsoh+NqBBVUJVse0CUeSFfgJPoZy1ZOslQ==",
  },
  {
    name: "zod",
    version: "4.6.7",
    integrity:
      "sha512-g8W2D2kU6a8untc053fX1uVBKzM7yqAxW/3zwk83+6RyF2+SKOuV+c0wBDhUwzV1PaGapmZH+rmcUzPf+3CGwg==",
  },
];

const PLATFORM_INTEGRITY: Readonly<Record<string, string>> = {
  "darwin-arm64":
    "sha512-orJJ1j6mvCMylOijWil0TeRarGacPHriBzlmw7wXqtYiCA6T/oAfnF2m1OLuwDVP8oDRgDcZj+NwlgstFmVXdw==",
  "darwin-x64":
    "sha512-M6kOazyQmZI/mjbFC35GejyW/smtd1vmTBhViFUjjigYU4MdUd0wfdm41ELSLO9JoRh4WsWZ+TYUIwMFokgImg==",
  "linux-arm64":
    "sha512-3AK6jO1p2fYWr11zKs/gwHF/BlQ4tRt5lFFFCXJCUl5TtqjpE7PuDMx1WPYnvUYZKHZ74ELhMJr/yv+qWbUetw==",
  "linux-x64":
    "sha512-F4Lf/AjZUiM01RR3OieIgRVGdprXNYzO5ZpNImQYETaR38FeUFS+CLmntvpJDgGTCR3/a7YOIWeVcP1Ag1HECw==",
  "win32-x64":
    "sha512-XyyDjB48Pq5Y78Albq7uNSL43uUI+7AYY141wsnYsVT67p1YZvJmJvErQq9MCEGQDtSMPCbIDVf1uqTzYo2TeQ==",
};

/** Every package the SDK needs on this platform, or null where Cursor publishes none. */
export function cursorSdkPackages(
  platform: string,
  arch: string,
): ReadonlyArray<CursorSdkPackage> | null {
  const integrity = PLATFORM_INTEGRITY[`${platform}-${arch}`];
  return integrity === undefined
    ? null
    : [
        ...COMMON_PACKAGES,
        { name: `@cursor/sdk-${platform}-${arch}`, version: SDK_VERSION, integrity },
      ];
}

export class CursorSdkInstallError extends Error {
  override readonly name = "CursorSdkInstallError";
}

export interface CursorSdkInstallOptions {
  readonly directory: string;
  readonly packages: ReadonlyArray<CursorSdkPackage>;
  readonly fetch?: (url: string, init: { readonly signal: AbortSignal }) => Promise<Response>;
}

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

async function downloadPackage(
  pkg: CursorSdkPackage,
  signal: AbortSignal,
  fetchPackage: NonNullable<CursorSdkInstallOptions["fetch"]>,
): Promise<Buffer> {
  const url = `${REGISTRY}/${pkg.name}/-/${pkg.name.split("/").at(-1)}-${pkg.version}.tgz`;
  let data: Buffer;
  try {
    const response = await fetchPackage(url, { signal });
    if (!response.ok) throw new Error(`${pkg.name} returned HTTP ${response.status}`);
    data = Buffer.from(await response.arrayBuffer());
  } catch (cause) {
    throw new CursorSdkInstallError(
      "Could not download Grok Build support from npm. Check the connection on this computer, then try again.",
      { cause },
    );
  }
  const digest = NodeCrypto.createHash("sha512").update(data).digest("base64");
  if (`sha512-${digest}` !== pkg.integrity) {
    throw new CursorSdkInstallError(
      "The Grok Build support download did not pass its security check, so it was not installed. Try again.",
    );
  }
  return data;
}

/** Windows virus scanners hold new files open for a moment, which blocks renaming their folder. */
async function renameWhenUnlocked(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await NodeFS.promises.rename(from, to);
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code ?? "";
      if (attempt >= 20 || hasCursorSdk(to) || !["EPERM", "EACCES", "EBUSY"].includes(code)) {
        throw cause;
      }
      await NodeTimers.setTimeout(500);
    }
  }
}

/** Installs into a sibling folder and renames it, so `directory` only ever holds a whole install. */
export async function installCursorSdk(options: CursorSdkInstallOptions): Promise<void> {
  let staging: string | undefined;
  try {
    await NodeFS.promises.mkdir(NodePath.dirname(options.directory), { recursive: true });
    const stage = await NodeFS.promises.mkdtemp(`${options.directory}.part-`);
    staging = stage;
    const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
    const fetchPackage = options.fetch ?? fetch;
    const tar = cliArchiveTarCommand(process.platform, process.env);
    await Promise.all(
      options.packages.map(async (pkg, index) => {
        const data = await downloadPackage(pkg, signal, fetchPackage);
        const archive = NodePath.join(stage, `${index}.tgz`);
        const target = NodePath.join(stage, "node_modules", ...pkg.name.split("/"));
        await NodeFS.promises.mkdir(target, { recursive: true });
        await NodeFS.promises.writeFile(archive, data);
        await execFile(tar, ["-xzf", archive, "-C", target, "--strip-components=1"], {
          windowsHide: true,
        });
        await NodeFS.promises.rm(archive);
      }),
    );
    try {
      await renameWhenUnlocked(stage, options.directory);
    } catch (cause) {
      // Another Stratacode server sharing this folder finished first.
      if (!hasCursorSdk(options.directory)) throw cause;
    }
  } catch (cause) {
    if (cause instanceof CursorSdkInstallError) throw cause;
    throw new CursorSdkInstallError(
      "Could not install Grok Build support. Check free disk space and folder permissions, then try again.",
      { cause },
    );
  } finally {
    if (staging !== undefined) {
      await NodeFS.promises
        .rm(staging, { recursive: true, force: true, maxRetries: 5 })
        .catch(() => undefined);
    }
  }
}

const hasCursorSdk = (directory: string) =>
  NodeFS.existsSync(NodePath.join(directory, "node_modules", "@cursor", "sdk", "package.json"));

const requireBundled = NodeModule.createRequire(import.meta.url);
let bundled: boolean | undefined;
function isBundled(): boolean {
  if (bundled === undefined) {
    try {
      requireBundled.resolve("@cursor/sdk");
      bundled = true;
    } catch {
      bundled = false;
    }
  }
  return bundled;
}

// The server sets this at provider start; its SDK worker process receives it in the environment.
let directory = process.env[CURSOR_SDK_DIRECTORY_ENV];
let installing: Promise<void> | undefined;

export function setCursorSdkStateDirectory(stateDir: string): void {
  directory = NodePath.join(stateDir, "cursor-sdk", SDK_VERSION);
}

/** Whether the next `ensureCursorSdk` has to download. */
export const needsCursorSdkInstall = () =>
  !isBundled() && !(directory !== undefined && hasCursorSdk(directory));

/** Makes the SDK loadable and returns the environment its worker process needs. */
export async function ensureCursorSdk(): Promise<Record<string, string>> {
  if (isBundled()) return {};
  const target = directory;
  const packages = cursorSdkPackages(process.platform, process.arch);
  if (target === undefined || packages === null) {
    throw new CursorSdkInstallError("Grok Build is not available on this computer.");
  }
  if (!hasCursorSdk(target)) {
    installing ??= installCursorSdk({ directory: target, packages }).finally(() => {
      installing = undefined;
    });
    await installing;
  }
  return { [CURSOR_SDK_DIRECTORY_ENV]: target };
}

/** Resolves the bundled SDK, or the copy `ensureCursorSdk` installed. */
export function cursorSdkRequire(): NodeJS.Require {
  if (isBundled() || directory === undefined) return requireBundled;
  return NodeModule.createRequire(NodePath.join(directory, "package.json"));
}
