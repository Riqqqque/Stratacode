/** Slash commands are recognized only at the start of a user-authored message. */
export function readStratacodeGoal(text: string) {
  const match = /^\/(persistent|overnight)(?:\s+([\s\S]*))?$/iu.exec(text.trim());
  if (!match) return null;
  const mode = match[1]!.toLowerCase() === "overnight" ? "overnight" : "persistent";
  const argument = (match[2] ?? "").trim();
  const verb = argument.toLowerCase();
  const control = ["off", "stop", "clear", "status", "pause", "resume", "on", "edit", ""].includes(
    verb,
  );
  return { mode, argument, verb, control } as const;
}

export const overnightPrefix = "Overnight task — ";
const overnightInstructions = [
  "Work unattended within the user's existing permissions, project instructions and budget. Keep the original requirements and incorporate follow-ups.",
  "Inspect existing work before making changes. Verify each requested result with appropriate checks. If a check fails, diagnose and try a materially different fix.",
  "Do not start paid services, publish, deploy or perform destructive actions without explicit authorization. If a required decision or permission is missing, finish independent work and report the blocker. Avoid repetitive attempts.",
  "Finish with a Morning report in this chat covering completed items, files changed, checks and outcomes, remaining risks or blockers and the next action. Distinguish observed results from assumptions.",
].join("\n");

export function overnightObjective(task: string) {
  return overnightPrefix + task + "\n\n" + overnightInstructions;
}

export function displayOvernightTask(objective: string) {
  if (!objective.startsWith(overnightPrefix)) return null;
  return objective
    .slice(overnightPrefix.length)
    .split("\n\n" + overnightInstructions)[0]!
    .trim();
}
