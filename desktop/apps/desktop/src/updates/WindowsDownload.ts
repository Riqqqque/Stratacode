import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { desktopDownloadPage, stableDesktopVersion } from "@t3tools/shared/cliRelease";
import { preparePortableInstall } from "./PortableInstall.ts";

export interface WindowsAsset {
  version: string;
  size: number;
  sha256: string;
}

async function openAsset(version: string, signal: AbortSignal) {
  let url = new URL(desktopDownloadPage("latest", version));
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await globalThis.fetch(url.href, {
      headers: { "User-Agent": "Stratacode-Updater", "Accept-Encoding": "identity" },
      credentials: "omit",
      redirect: "manual",
      signal,
    });
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) break;
    url = new URL(location, url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !["release-assets.githubusercontent.com", "objects.githubusercontent.com"].includes(
        url.hostname,
      )
    )
      break;
  }
  throw new Error("GitHub did not return the expected release archive.");
}

// The renderer never supplies a URL, a local path or a digest.
export async function stageWindowsRelease(
  asset: WindowsAsset,
  signal: AbortSignal,
  progress: (percent: number) => Promise<void>,
) {
  if (
    !stableDesktopVersion.test(asset.version) ||
    !/^[a-f0-9]{64}$/u.test(asset.sha256) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > 1024 ** 3
  ) {
    throw new Error("Invalid Windows release metadata.");
  }
  const dir = await mkdtemp(join(tmpdir(), "Stratacode-update-"));
  const archive = join(dir, "release.zip");
  try {
    const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)]);
    const response = await openAsset(asset.version, downloadSignal);
    if (
      response.headers.has("content-length") &&
      Number(response.headers.get("content-length")) !== asset.size
    ) {
      await response.body?.cancel();
      throw new Error("Unexpected release size.");
    }
    const hash = createHash("sha256");
    let bytes = 0;
    let last = 0;
    async function* chunks() {
      const reader = response.body!.getReader();
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > asset.size) throw new Error("Release exceeded the advertised size.");
          hash.update(chunk.value);
          yield chunk.value;
          const percent = Math.min(99, Math.floor((100 * bytes) / asset.size));
          if (percent > last) {
            last = percent;
            await progress(percent);
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    }
    await pipeline(chunks(), createWriteStream(archive, { flags: "wx" }), {
      signal: downloadSignal,
    });
    if (bytes !== asset.size || hash.digest("hex") !== asset.sha256) {
      throw new Error("The download did not match the release digest.");
    }
    signal.throwIfAborted();
    await progress(100);
    const prepared = await preparePortableInstall({
      archive,
      executable: process.execPath,
      version: asset.version,
      sha256: asset.sha256,
    });
    try {
      signal.throwIfAborted();
      await prepared.arm();
      return { requestRelaunch: prepared.requestRelaunch };
    } catch (error) {
      await prepared.discard();
      throw error;
    }
  } finally {
    await unlink(archive).catch(() => {});
    await rmdir(dir).catch(() => {});
  }
}
