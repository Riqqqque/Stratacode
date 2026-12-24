import {
  ClientServerSettingsPatch,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  decodeSparseServerSettings,
  encodeSparseServerSettings,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as Schema from "effect/Schema";
import { assert, it } from "vite-plus/test";
import { projectAgentContext } from "./projectAgentContext.ts";

const project = ProjectId.make("a");
const other = ProjectId.make("b");
const instanceId = ProviderInstanceId.make("codex");
const decodePatch = Schema.decodeUnknownSync(ClientServerSettingsPatch);
const preferences = {
  projectMasterInstruction: "Run focused tests.",
  seniorAdvisorModelSelection: { instanceId, model: "advisor-model" },
  subagentModelSelection: { instanceId, model: "worker-model" },
  preferredSubagentLimit: 4,
};

it("preserves project preferences across settings transport without changing model or permissions", () => {
  const saved = applyServerSettingsPatch(
    DEFAULT_SERVER_SETTINGS,
    decodePatch({ projectSettingsOverrides: { [project]: preferences } }),
  );
  const restored = decodeSparseServerSettings(encodeSparseServerSettings(saved));
  const { settings } = resolveProjectSettings(restored, project);
  assert.deepEqual(settings.defaultModelSelection, DEFAULT_SERVER_SETTINGS.defaultModelSelection);
  assert.equal(settings.defaultRuntimeMode, DEFAULT_SERVER_SETTINGS.defaultRuntimeMode);
  const context = projectAgentContext(settings, project, false);
  assert.equal(context.length, 1);
  const text = context[0]?.text ?? "";
  assert.include(text, preferences.projectMasterInstruction);
  assert.equal(settings.seniorAdvisorModelSelection?.model, "advisor-model");
  assert.notInclude(text, "advisor-model");
  assert.equal(settings.subagentModelSelection?.model, "worker-model");
  assert.notInclude(text, "worker-model");
  assert.equal(settings.preferredSubagentLimit, 4);
  assert.isFalse(settings.projectTeamEnabled);
  assert.deepEqual(projectAgentContext(settings, null, false), []);
  assert.deepEqual(
    projectAgentContext(resolveProjectSettings(restored, other).settings, other, false),
    [],
  );
  assert.deepEqual(projectAgentContext(settings, project, true), [
    { key: "stratacode_project", text: "Master instruction for this project:\nRun focused tests." },
  ]);
  const reset = applyServerSettingsPatch(restored, {
    projectSettingsOverrides: { [project]: null },
  });
  assert.deepEqual(
    projectAgentContext(resolveProjectSettings(reset, project).settings, project, false),
    [],
  );
});

it("does not recommend disabled providers", () => {
  const saved = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    projectSettingsOverrides: {
      [project]: { ...preferences, providerInstances: { [instanceId]: { enabled: false } } },
    },
  });
  const { settings } = resolveProjectSettings(saved, project);
  assert.isNull(settings.seniorAdvisorModelSelection);
  assert.isNull(settings.subagentModelSelection);
});

it("rejects invalid concurrency or oversized instructions", () => {
  for (const value of [0, -1, 1.5, 201]) {
    assert.throws(() =>
      decodePatch({ projectSettingsOverrides: { [project]: { preferredSubagentLimit: value } } }),
    );
  }
  assert.throws(() =>
    decodePatch({
      projectSettingsOverrides: { [project]: { projectMasterInstruction: "x".repeat(12001) } },
    }),
  );
});
