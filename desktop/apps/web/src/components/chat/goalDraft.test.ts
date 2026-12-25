import { describe, expect, it } from "vite-plus/test";
import { goalDraft } from "./goalDraft";

describe("goal preflight", () => {
  for (const name of ["persistent", "overnight"]) {
    it(
      name + " warns on unsupported connections without silently sending or changing the goal",
      () => {
        const prompt = "Fix the issue\nand test";
        const original = "  /" + name + "  " + prompt + "   ";
        const result = goalDraft(original, "orchat-openrouter", false, 0);
        expect(result?.singleDraft).toBe(prompt);
        expect(result?.error).toContain("Switch");
        expect(
          goalDraft("/" + name + " off", "orchat-openrouter", false, 0)?.singleDraft,
        ).toBeNull();
        expect(goalDraft("/" + name + " /delete", "unknown", false, 0)?.singleDraft).toBeNull();
      },
    );
    it(
      name + " allows supported single targets and rejects fanout, missing goals and files",
      () => {
        const command = "/" + name + " fix";
        expect(goalDraft(command, "codex", false, 0)?.error).toBeNull();
        expect(goalDraft(command, "claudeAgent", false, 0)?.description).toContain("stop");
        expect(goalDraft(command, "opencode", false, 0)?.description).toContain("native");
        expect(goalDraft(command, "codex", true, 0)?.error).toContain("one model");
        expect(goalDraft(command, "codex", false, 1)?.error).toContain("attachments");
        expect(goalDraft("/" + name, "codex", false, 0)?.error).toContain("Add a task");
      },
    );
  }
  it("keeps normal text and valid controls available", () => {
    expect(goalDraft("explain /persistent", "codex", false, 0)).toBeNull();
    expect(goalDraft("/persistent off", "claudeAgent", false, 0)).toBeNull();
    expect(goalDraft("/overnight pause", "claudeAgent", false, 0)?.error).toContain("cannot pause");
    expect(goalDraft("/overnight resume", "codex", false, 0)).toBeNull();
    expect(goalDraft("/overnightly", "codex", false, 0)).toBeNull();
  });
});
