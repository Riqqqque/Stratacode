import {
  DESKTOP_RELEASE_REPOSITORY,
  WINDOWS_RELEASE_ASSET,
  desktopDownloadPage,
  stableDesktopVersion,
} from "@t3tools/shared/cliRelease";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const endpoint = `https://api.github.com/repos/${DESKTOP_RELEASE_REPOSITORY}/releases/latest`;
const maxBytes = 512 * 1024;
const decodeRelease = Schema.decodeUnknownOption(
  Schema.Struct({
    draft: Schema.Boolean,
    prerelease: Schema.Boolean,
    tag_name: Schema.String,
    assets: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        state: Schema.String,
        size: Schema.Number,
        browser_download_url: Schema.String,
      }),
    ),
  }),
);

export function windowsReleaseVersion(value: unknown): string | undefined {
  const release = decodeRelease(value);
  if (Option.isNone(release)) return undefined;
  const { tag_name: tag, assets, draft, prerelease } = release.value;
  const version = tag.slice(1);
  if (draft || prerelease || !tag.startsWith("v") || !stableDesktopVersion.test(version)) {
    return undefined;
  }
  // Derive the target from the published version. No feed-controlled URLs enter the shell.
  const target = desktopDownloadPage("latest", version);
  return assets.some(
    (asset) =>
      asset.name === WINDOWS_RELEASE_ASSET &&
      asset.state === "uploaded" &&
      asset.size > 0 &&
      asset.browser_download_url === target,
  )
    ? version
    : undefined;
}

export const checkWindowsRelease = Effect.tryPromise({
  try: async (signal) => {
    const response = await globalThis.fetch(endpoint, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Stratacode-Updater" },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      if (response.status === 403 || response.status === 429) {
        return { error: "GitHub limited update checks. Try again later." } as const;
      }
      if (response.status === 404) {
        return { error: "No public Stratacode release was found. Try again later." } as const;
      }
      throw new Error("Release check failed");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maxBytes) throw new Error("Release metadata too large");
        text += decoder.decode(chunk.value, { stream: true });
      }
    } finally {
      await reader.cancel();
    }
    const version = windowsReleaseVersion(JSON.parse(text + decoder.decode()));
    return version === undefined
      ? ({
          error: "The latest release has no verified Windows ZIP link. Check again later.",
        } as const)
      : ({ version } as const);
  },
  catch: () =>
    "Could not reach GitHub to check for Stratacode updates. Check your connection and retry.",
}).pipe(Effect.catch((error) => Effect.succeed({ error })));
