import { overnightObjective, readStratacodeGoal } from "@t3tools/contracts";

/** Keep native goals on the same thread, permission policy and model as ordinary turns.
 * Never pass an unsupported slash command through as a billable prompt. */
export function persistentCommand(
  text: string,
  attachmentCount: number,
  driver: string | undefined,
) {
  const match = readStratacodeGoal(text);
  if (!match) return null;
  if (attachmentCount !== 0) {
    return { error: "Send attachments separately, then use /persistent with a text goal." };
  }
  if (driver !== "codex" && driver !== "claudeAgent" && driver !== "opencode") {
    return {
      error:
        "This connection has no controllable persistent goals. Choose Codex, Claude Code or a goal-capable OpenCode connection. No automatic retries were started.",
    };
  }
  const { argument, mode, verb } = match;
  switch (verb) {
    case "off":
    case "clear":
    case "stop":
      return { text: "/goal clear" };
    case "pause":
    case "resume":
      return driver === "claudeAgent"
        ? {
            error:
              "Claude cannot pause or resume goals. Use /persistent off, then set a new goal when ready.",
          }
        : { text: "/goal " + argument.toLowerCase() };
    case "status":
    case "":
      return { text: "/goal" };
    case "on":
    case "edit":
      return {
        error:
          "Add the objective after /persistent, for example /persistent Fix the failing tests.",
      };
    default:
      return { text: "/goal " + (mode === "overnight" ? overnightObjective(argument) : argument) };
  }
}
