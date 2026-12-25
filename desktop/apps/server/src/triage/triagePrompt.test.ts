import { assert, it } from "@effect/vitest";

import { TRIAGE_PLAYBOOK } from "./triagePrompt.ts";

it("keeps diagnosis and issue reporting on the Stratacode repository", () => {
  assert.include(TRIAGE_PLAYBOOK, "support engineer for Stratacode");
  assert.include(TRIAGE_PLAYBOOK, "https://github.com/Riqqqque/Stratacode/issues/new");
  assert.notInclude(TRIAGE_PLAYBOOK, "pingdotgg/t3code");
  assert.notInclude(TRIAGE_PLAYBOOK, "T3 Code");
  assert.include(TRIAGE_PLAYBOOK, "get explicit approval before posting");
});
