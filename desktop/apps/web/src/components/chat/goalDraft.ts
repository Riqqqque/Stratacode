import { readStratacodeGoal } from "@t3tools/contracts";

export function goalDraft(text: string, driver: string, multiple: boolean, attachments: number) {
  const parsed = readStratacodeGoal(text);
  if (!parsed) return null;
  const { mode, verb, argument, control } = parsed;
  const singleDraft = !multiple && !control && !argument.startsWith("/") ? argument : null;
  const blocked = (error: string) => ({ error, singleDraft, description: null });
  if (multiple) return blocked("Choose one model for a persistent goal.");
  if (!["codex", "claudeAgent", "opencode"].includes(driver))
    return blocked(
      "This provider has no persistent goals. Switch to Codex or Claude Code, or use a regular prompt.",
    );
  if (attachments) return blocked("Send attachments in a separate message before setting a goal.");
  if (driver === "claudeAgent" && (verb === "pause" || verb === "resume"))
    return blocked(
      "Claude Code supports stopping a goal with /persistent off, but cannot pause or resume it.",
    );
  if (!argument || verb === "on" || verb === "edit")
    return blocked(
      "Add a task after /" + mode + " or type /" + mode + " status to check progress.",
    );
  if (control) return null;
  const hint =
    mode === "overnight"
      ? "Starts now. Keep the host awake and Stratacode running. Check this chat for the morning report. Use /overnight off to stop."
      : "Runs until completed, blocked or stopped. Use /persistent off to stop.";
  return {
    error: null,
    singleDraft: null,
    description:
      hint +
      (driver === "opencode" ? " Requires native OpenCode goals." : "") +
      " Provider usage applies.",
  };
}
