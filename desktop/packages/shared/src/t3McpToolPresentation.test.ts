import { describe, expect, it } from "vite-plus/test";

import {
  T3_MCP_TOOL_NAMES,
  resolveT3McpSummaryAction,
  resolveT3McpToolId,
  resolveT3McpToolPresentation,
} from "./t3McpToolPresentation.ts";

describe("resolveT3McpToolPresentation", () => {
  it("recognizes every Stratacode tool across provider prefixes and completion suffixes", () => {
    for (const tool of T3_MCP_TOOL_NAMES) {
      const presentation = resolveT3McpToolPresentation(tool);
      for (const prefix of [
        "mcp__stratacode__",
        "mcp__t3_code__",
        "mcp__t3code__",
        "T3-code.",
        "t3code.",
        "stratacode-direct.",
        "mcp__t3_code_direct__",
        "t3_code/",
        "t3code:",
        "mcp_stratacode_",
        "Stratacode ",
        "stratacode · ",
      ]) {
        expect(resolveT3McpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveT3McpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("threads recorded before the rename", () => {
  it("presents old tool and server names as today's tools", () => {
    for (const name of [
      "t3_thread_read",
      "mcp__t3-code__t3_thread_read",
      "t3-code.t3_thread_read",
      "t3-code-direct.t3_thread_read",
      "t3-code-63abb5df2b188bdd_t3_thread_read",
      "strata-63abb5df2b188bdd_strata_thread_read",
    ]) {
      expect(resolveT3McpToolId(name), name).toBe("strata_thread_read");
      expect(resolveT3McpToolPresentation(name)?.displayName, name).toBe(
        "Read a Stratacode thread",
      );
    }
  });

  it("names no tool after the upstream project", () => {
    for (const tool of T3_MCP_TOOL_NAMES) {
      expect(tool).not.toMatch(/^t3/);
      expect(resolveT3McpToolPresentation(tool)?.displayName).not.toMatch(/\bT3\b/);
    }
  });
});

describe("resolveT3McpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveT3McpSummaryAction("mcp__stratacode__strata_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveT3McpSummaryAction("strata_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveT3McpSummaryAction("strata_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveT3McpSummaryAction("strata_thread_configure", {})).toBe("thread-configuration");
    expect(resolveT3McpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveT3McpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
