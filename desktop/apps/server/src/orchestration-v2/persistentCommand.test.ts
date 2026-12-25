import { displayOvernightTask, parseGoalCommand } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { persistentCommand } from "./persistentCommand.ts";

describe("persistent mode", () => {
  for (const driver of ["codex", "claudeAgent", "opencode"]) {
    it(`sets one verifiable overnight goal with a morning report on ${driver}`, () => {
      const task = "Repair the import\nPreserve existing files 🗂";
      const command = persistentCommand(" /overnight " + task, 0, driver);
      const goal = parseGoalCommand({ text: command?.text ?? "" });
      if (goal?.type !== "set") throw Error("not a goal");
      expect(displayOvernightTask(goal.objective)).toBe(task);
      expect(goal.objective).toContain("Morning report");
      expect(goal.objective).toContain("Verify each requested result");
      expect(persistentCommand("/overnight off", 0, driver)).toEqual({ text: "/goal clear" });
      expect(persistentCommand("/overnight status", 0, driver)).toEqual({ text: "/goal" });
    });
    it(`delivers the exact objective and clears it on ${driver}`, () => {
      const goal = "Repair the import\nVerify the exported file";
      const resolve = (text: string) =>
        parseGoalCommand({ text: persistentCommand(text, 0, driver)?.text ?? "" });
      expect(resolve(" /persistent " + goal)).toEqual({ type: "set", objective: goal });
      expect(resolve("/persistent OFF")).toEqual({ type: "clear" });
      expect(resolve("/persistent status")).toEqual({ type: "show" });
      expect(resolve("/persistent")).toEqual({ type: "show" });
      expect(persistentCommand("/persistent off", 1, driver)?.error).toContain("attachments");
    });
  }
  it("keeps unsupported controls out of the model prompt", () => {
    for (const driver of [undefined, "antigravity", "orchat-openrouter"]) {
      expect(persistentCommand("/persistent solve", 0, driver)?.error).toContain(
        "No automatic retries",
      );
    }
    for (const verb of ["pause", "resume"]) {
      expect(persistentCommand("/persistent " + verb, 0, "claudeAgent")?.error).toContain("Claude");
      expect(persistentCommand("/persistent " + verb, 0, "codex")?.text).toBe("/goal " + verb);
    }
  });
  it("leaves ordinary messages alone", () => {
    expect(persistentCommand("please /overnight test", 0, "claudeAgent")).toBeNull();
    expect(displayOvernightTask("Regular goal")).toBeNull();
    expect(persistentCommand("Explain /persistent", 0, "codex")).toBeNull();
    expect(persistentCommand("/persistent-file", 0, "codex")).toBeNull();
  });
});
