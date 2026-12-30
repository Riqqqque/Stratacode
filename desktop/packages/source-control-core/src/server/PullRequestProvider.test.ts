import { assert, describe, it } from "@effect/vitest";

import { tailLogLines } from "./PullRequestProvider.ts";

describe("tailLogLines", () => {
  it("matches splitting the complete log before clipping, including surrogate boundaries", () => {
    const cap = 32_000;
    for (const text of [
      "",
      "one\r\ntwo\n\n",
      "head\n" + "x".repeat(cap),
      "abc\n".repeat(10_000) + "done\n",
      "x".repeat(cap + 1) + "\nlast\n",
      "head\n🚀" + "x".repeat(cap - 1),
      "head\n🚀" + "x".repeat(cap - 2),
    ]) {
      const all = text.replace(/\n$/, "").split("\n");
      for (const lines of [0, 1, 2, 20, 10_001, 50_000]) {
        const tail = all.slice(-lines).join("\n");
        const clipped = tail.slice(-cap);
        assert.deepStrictEqual(tailLogLines(text, lines), {
          log: clipped.replace(/^[\uDC00-\uDFFF]/, ""),
          truncated: all.length > lines || tail.length > cap,
        });
      }
    }
  });
});
