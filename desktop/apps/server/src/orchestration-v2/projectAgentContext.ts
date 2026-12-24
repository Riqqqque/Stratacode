import type { ProjectId, ServerSettings } from "@t3tools/contracts";

/** The master instruction is user context. Only the dispatcher may start team roles. */
export function projectAgentContext(
  settings: ServerSettings,
  projectId: ProjectId | null,
  _delegated: boolean,
) {
  const master = settings.projectMasterInstruction?.trim();
  return projectId !== null && master
    ? [{ key: "stratacode_project", text: "Master instruction for this project:\n" + master }]
    : [];
}
