import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { braveRequest } from "../../../preview/BraveBridge.ts";
import * as Preview from "../../../preview/Manager.ts";
import { requireThreadMcpCapability } from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { PreviewControlsToolkit } from "./tools.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";

const isWebUrl = (url: string) => {
  if (!/^https?:\/\/[^/?#@\\\s]+(?:[/?#]|$)/iu.test(url) || /[\\\r\n\t]/u.test(url)) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
};

const access = Effect.gen(function* () {
  const scope = yield* requireThreadMcpCapability("preview");
  return { scope, manager: yield* Preview.PreviewManager };
});
export const layer = McpToolAccess.toLayer(PreviewControlsToolkit, {
  strata_brave: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* requireThreadMcpCapability("preview");
      const { action, selector, text, key, delta, tabId, url } = input;
      const needsText = action === "fill" || action === "type" || action === "select";
      const needsTab = action === "navigate" || action === "activate" || action === "close";
      const noTab = action === "status" || action === "list" || action === "open";
      if (url !== undefined && !isWebUrl(url)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Use an absolute HTTP or HTTPS URL without embedded credentials.",
        });
      }
      if (
        (noTab && tabId !== undefined) ||
        (needsTab && tabId === undefined) ||
        (action === "open" || action === "navigate") !== (url !== undefined) ||
        (action === "click" || needsText) !== (selector !== undefined) ||
        needsText !== (text !== undefined) ||
        (action === "press") !== (key !== undefined) ||
        (action === "scroll") !== (delta !== undefined) ||
        delta === 0
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Pass only the fields for this Brave action. Use a nonzero delta to scroll.",
        });
      }
      return yield* Effect.tryPromise({
        try: () => braveRequest(scope.thread.threadId, input),
        catch: () =>
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Brave did not confirm the result. Check status and the tab before retrying.",
          }),
      });
    }),
  ),
  strata_preview_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, manager } = yield* access;
      const result = yield* manager.list({ threadId: scope.thread.threadId });
      const start = input.cursor ?? 0;
      const end = start + (input.limit ?? 20);
      return {
        ...result,
        sessions: result.sessions.slice(start, end),
        nextCursor: end < result.sessions.length ? end : null,
      };
    }),
  ),
  strata_preview_close: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, manager } = yield* access;
      const { sessions } = yield* manager.list({ threadId: scope.thread.threadId });
      if (
        sessions.some((session) => session.tabId === input.tabId && session.runtime === "server")
      ) {
        const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
        yield* broker.invoke({ scope, operation: "close", input: {}, tabId: input.tabId });
        return {};
      }
      yield* manager
        .close({ threadId: scope.thread.threadId, tabId: input.tabId })
        .pipe(Effect.mapError(unavailable));
      return {};
    }),
  ),
});
