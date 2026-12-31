// oxlint-disable effecttsgo/node-builtin-import -- Exercises the copy store on a real directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";

import { pruneKeptImages } from "./KeptImages.ts";

it("drops the images kept longest ago and leaves other files alone", async () => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-kept-images-"));
  try {
    const names = ["a", "b", "c"].map((letter) => `${letter.repeat(64)}.png`);
    for (const [index, name] of names.entries()) {
      const file = NodePath.join(directory, name);
      await NodeFSP.writeFile(file, new Uint8Array(100));
      const keptAt = new Date(1_700_000_000_000 + index * 60_000);
      await NodeFSP.utimes(file, keptAt, new Date(0));
    }
    await NodeFSP.writeFile(NodePath.join(directory, "notes.txt"), "mine");
    await pruneKeptImages(directory, 250);
    expect((await NodeFSP.readdir(directory)).sort()).toEqual([names[1], names[2], "notes.txt"]);
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});
