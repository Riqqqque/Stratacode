import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Command } from "effect/cli";

import { makeCli } from "../binCli.ts";
import { resolveFeedbackSubject } from "./FeedbackReport.ts";

const listedPaths = (command: Command.Command.Any, prefix: string): ReadonlyArray<string> => {
  const path = prefix === "" ? command.name : `${prefix} ${command.name}`;
  return [
    path,
    ...command.subcommands.flatMap((group) =>
      group.commands
        .filter((child) => !child.unlisted)
        .flatMap((child) => listedPaths(child, path)),
    ),
  ];
};

describe("resolveFeedbackSubject", () => {
  it.effect("keeps every listed stratacode command as the subject", () =>
    Effect.gen(function* () {
      const paths = listedPaths(yield* makeCli({ cloudEnabled: true }), "");
      expect(paths).toContain("stratacode thread send");
      expect(paths.filter((path) => resolveFeedbackSubject(path, []) !== path)).toEqual([]);
    }),
  );

  it("resolves an unlisted Stratacode tool under single- or double-underscore prefixes", () => {
    const tools = ["strata_feedback", "tool_search", "tool_call"];
    for (const [name, subject] of [
      ["mcp_stratacode_tool_search", "tool_search"],
      ["stratacode_strata_feedback", "strata_feedback"],
      ["stratacode-direct.tool_call", "tool_call"],
      ["mcp_stratacode_not_a_tool", "general"],
      ["stratacode-thread_1_not_a_tool", "general"],
    ] as const) {
      expect(resolveFeedbackSubject(name, tools), name).toBe(subject);
    }
  });
});
