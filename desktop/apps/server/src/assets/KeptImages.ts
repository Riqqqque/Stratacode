// oxlint-disable effecttsgo/node-builtin-import -- Copies come from the already validated descriptor.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import { HEADER_IMAGE_EXTENSIONS, openMediaFile } from "./MediaFile.ts";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const PRUNE_EVERY = 50;
const KEPT_NAME = /^[0-9a-f]{64}\.(?:png|jpe?g|gif|webp)$/;

let writesUntilPrune = 0;

// Optional, as run execution is: without a state directory nothing is kept.
const keptDirectory = Effect.map(Effect.serviceOption(ServerConfig.ServerConfig), (config) =>
  Option.isNone(config) ? null : NodePath.join(config.value.stateDir, "message-images"),
);

/**
 * Names the copy of an image by the thread that shows it, so one thread cannot read another's.
 * Null for a file type that is not kept.
 */
export const keptImageName = Effect.fnUntraced(function* (threadId: string, filePath: string) {
  const extension = NodePath.extname(filePath).toLowerCase();
  if (!HEADER_IMAGE_EXTENSIONS.has(extension)) return null;
  const resolved = NodePath.resolve(filePath);
  const key = (yield* HostProcess.Platform) === "win32" ? resolved.toLowerCase() : resolved;
  return NodeCrypto.createHash("sha256").update(`${threadId}\0${key}`).digest("hex") + extension;
});

/** Removes the copies kept longest ago once they exceed the total. */
export async function pruneKeptImages(directory: string, maxTotalBytes = MAX_TOTAL_BYTES) {
  const files = [];
  for (const name of await NodeFSP.readdir(directory)) {
    if (!KEPT_NAME.test(name)) continue;
    const file = NodePath.join(directory, name);
    const info = await NodeFSP.stat(file).catch(() => null);
    if (info?.isFile()) files.push({ file, size: info.size, keptAt: info.atimeMs });
  }
  files.sort((a, b) => b.keptAt - a.keptAt);
  let total = 0;
  for (const { file, size } of files) {
    total += size;
    if (total > maxTotalBytes) await NodeFSP.rm(file, { force: true });
  }
}

/**
 * Agents replace and delete the screenshots they show, so a message keeps its own copy.
 * `canonicalFile` is read through the validated open; a failure only loses the copy.
 */
export const keepImage = Effect.fn("KeptImages.keep")(
  function* (input: {
    readonly threadId: string;
    readonly requestedPath: string;
    readonly canonicalFile: string;
  }) {
    const name = yield* keptImageName(input.threadId, input.requestedPath);
    if (name === null) return;
    const directory = yield* keptDirectory;
    if (directory === null) return;
    const file = yield* openMediaFile(input.canonicalFile);
    if (file === null || file.info.size === 0n || file.info.size > BigInt(MAX_IMAGE_BYTES)) return;
    yield* Effect.tryPromise(async () => {
      const target = NodePath.join(directory, name);
      const modified = Number(file.info.mtimeMs);
      const existing = await NodeFSP.stat(target).catch(() => null);
      if (
        existing?.size === Number(file.info.size) &&
        Math.abs(existing.mtimeMs - modified) < 1_000
      )
        return;
      const bytes = await file.handle.readFile();
      // A writer can still be filling the file; the next request keeps the finished one.
      if (bytes.length !== Number(file.info.size)) return;
      await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
      const pending = `${target}.${NodeCrypto.randomUUID()}.tmp`;
      try {
        await NodeFSP.writeFile(pending, bytes, { flag: "wx", mode: 0o600 });
        await NodeFSP.utimes(pending, new Date(), new Date(modified));
        await NodeFSP.rename(pending, target);
      } finally {
        await NodeFSP.rm(pending, { force: true });
      }
      if (--writesUntilPrune < 0) {
        writesUntilPrune = PRUNE_EVERY;
        await pruneKeptImages(directory);
      }
    });
  },
  (effect) => effect.pipe(Effect.scoped, Effect.ignore),
);

/** The kept copy's path, or null. Names come from {@link keptImageName}. */
export const findKeptImage = Effect.fn("KeptImages.find")(function* (name: string) {
  const directory = yield* keptDirectory;
  if (directory === null || !KEPT_NAME.test(name)) return null;
  const file = NodePath.join(directory, name);
  return yield* Effect.promise(() =>
    NodeFSP.lstat(file).then(
      (info) => (info.isFile() ? file : null),
      () => null,
    ),
  );
});
