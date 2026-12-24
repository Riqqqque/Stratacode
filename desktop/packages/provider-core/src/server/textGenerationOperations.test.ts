import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { decodeJsonReply, fromRunner } from "./textGenerationOperations.ts";

describe("generateRole", () => {
  const instanceId = ProviderInstanceId.make("test");
  const input = {
    cwd: "/",
    prompt: "Check prerequisites.",
    modelSelection: { instanceId, model: "exact" },
  };
  it("passes the selection unchanged and only accepts transport-supplied metadata", async () => {
    const service = fromRunner("test", (request) => {
      expect(request.modelSelection).toBe(input.modelSelection);
      expect(request.operation).toBe("generateRole");
      expect(request.prompt).toContain('one string field named "report"');
      return decodeJsonReply(
        request,
        "test",
        '{"report":" Ready. ","reportedModel":"spoof","usage":{}}',
      );
    });
    expect(await Effect.runPromise(service.generateRole(input))).toEqual({ report: "Ready." });
  });
  it("rejects blank reports", async () => {
    const service = fromRunner("test", (request) =>
      decodeJsonReply(request, "test", '{"report":" "}'),
    );
    await expect(Effect.runPromise(service.generateRole(input))).rejects.toThrow(/empty report/);
  });
  it.each(["default", "auto", ""])("does not launch a role with alias %s", async (model) => {
    const service = fromRunner("test", () => Effect.die("runner should not start"));
    await expect(
      Effect.runPromise(service.generateRole({ ...input, modelSelection: { instanceId, model } })),
    ).rejects.toThrow(/specific model/);
  });
});

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});
