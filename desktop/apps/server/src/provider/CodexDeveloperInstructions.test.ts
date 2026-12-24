import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([{ browser: true, device: true }])(
      "keeps every entry within Codex's per-entry cap with tools %j",
      (availability) => {
        const context = buildCodexAdditionalContext(runtime, availability);

        for (const [key, entry] of Object.entries(context)) {
          // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
          const bytes = Buffer.byteLength(entry.value, "utf8");
          const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
          NodeAssert.ok(
            bytes <= limit,
            `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
          );
        }
      },
    );
  });
});

it("retains routing, privacy and tool availability in every Codex configuration", () => {
  const modes = [true, false];
  let cases = 0;
  for (const browser of modes)
    for (const device of modes)
      for (const nativeSubagents of modes)
        for (const homeWidgets of modes)
          for (const agentFeedback of ["off", "auto", "on-request"] as const) {
            const context = buildCodexAdditionalContext(
              { model: "selected-model", reasoningEffort: "xhigh", agentFeedback },
              { browser, device, nativeSubagents, homeWidgets },
            );
            const entries = Object.values(context);
            for (const entry of entries) {
              NodeAssert.equal(entry.kind, "application");
              NodeAssert.ok(
                Buffer.byteLength(entry.value) <= CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
              );
            }
            const text = entries.map((e) => e.value).join("\n");
            for (const name of [
              "selected-model",
              "xhigh",
              "consult_project_team",
              "orchestrator_capabilities",
              "delegate_task",
              "task_cancel",
              "t3_thread_launch",
              "t3_thread_send",
              "t3_thread_read",
              "t3_thread_handoff",
              "t3_environment_link",
              "request_secret",
              "never chat",
              "schedule_task",
              "without executing",
              "t3_mcp_server_update",
              "t3_theme_set",
              "html_preview",
              "html_render",
              "link_pull_request",
              "watch_pull_request",
              "link_issue",
              "never poll",
              "silent fallback",
              "never unasked verification",
            ])
              NodeAssert.ok(text.includes(name), name);
            NodeAssert.equal(text.includes("device_open"), device);
            NodeAssert.equal(text.includes("preview_open"), browser);
            NodeAssert.equal(text.includes("spawn_agent"), nativeSubagents);
            NodeAssert.equal(text.includes("t3_widget_set"), homeWidgets);
            NodeAssert.equal(text.includes("t3_feedback"), agentFeedback !== "off");
            cases++;
          }
  NodeAssert.equal(cases, 48);
});
