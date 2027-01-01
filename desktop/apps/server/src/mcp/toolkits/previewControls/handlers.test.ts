import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { vi } from "vitest";

import * as ServerConfig from "../../../config.ts";
import { braveRequest } from "../../../preview/BraveBridge.ts";
import * as Preview from "../../../preview/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import * as PreviewControlsHandlers from "./handlers.ts";
import { PreviewControlsToolkit } from "./tools.ts";

vi.mock("../../../preview/BraveBridge.ts", () => ({ braveRequest: vi.fn() }));

it.effect("preview and Brave controls require the caller's browser capability", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("preview-controls-thread");
    const makeScope = (
      capabilities: ReadonlyArray<McpInvocationContext.McpCapability>,
    ): McpInvocationContext.McpInvocationScope => ({
      environmentId: EnvironmentId.make("preview-controls-environment"),
      requestNamespace: "preview-controls-provider-session",
      thread: {
        threadId,
        providerSessionId: "preview-controls-provider-session",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(capabilities),
      issuedAt: 0,
    });
    const manager = yield* Preview.make.pipe(
      Effect.provide(
        Layer.merge(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-preview-controls-" }).pipe(
            Layer.provide(NodeServices.layer),
          ),
          NodeCrypto.layer,
        ),
      ),
    );
    const tab = yield* manager.open({ threadId, url: "http://localhost:3000" });
    const layerBase = Layer.mergeAll(
      PreviewAutomationBroker.layer.pipe(
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
      Layer.succeed(Preview.PreviewManager, manager),
      McpToolAccessTestkit.liveThreadsLayer,
    );
    const toolkit = yield* PreviewControlsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PreviewControlsHandlers.layer).pipe(
          Layer.provide(layerBase),
        ),
      ),
    );
    const call = <Name extends keyof typeof PreviewControlsToolkit.tools>(
      name: Name,
      params: Parameters<typeof toolkit.handle<Name>>[1],
      capabilities: ReadonlyArray<McpInvocationContext.McpCapability>,
    ) =>
      toolkit.handle(name, params).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
        Effect.provideService(McpInvocationContext.McpInvocationContext, makeScope(capabilities)),
        Effect.provide(layerBase),
      );

    for (const result of [
      yield* call("strata_preview_list", {}, []),
      yield* call("strata_preview_close", { tabId: tab.tabId }, []),
      yield* call("strata_brave", { action: "status" }, []),
      yield* call("strata_brave", { action: "click", selector: "e12345678-1" }, []),
      yield* call("strata_brave", { action: "open", url: "https://example.org" }, []),
    ]) {
      expect(result).toMatchObject({
        _tag: "PreviewAutomationUnavailableError",
        capability: "preview",
        threadId,
      });
    }
    expect((yield* manager.list({ threadId })).sessions).toEqual([tab]);

    for (const input of [
      { action: "status", tabId: 1 },
      { action: "open" },
      { action: "open", tabId: 1, url: "https://example.org" },
      { action: "open", url: "file:///index.html" },
      { action: "open", url: "javascript:void(0)" },
      { action: "open", url: "http://[bad" },
      { action: "open", url: "https://user@example.org" },
      { action: "open", url: "https://user:pass@example.org" },
      { action: "navigate", tabId: 1, url: "https://:pass@example.org" },
      { action: "navigate", url: "https://example.org" },
      { action: "navigate", tabId: 1 },
      { action: "activate" },
      { action: "close" },
      { action: "close", tabId: 1, url: "https://example.org" },
      { action: "snapshot", text: "extra" },
      { action: "click" },
      { action: "fill", selector: "e12345678-1" },
      { action: "type", text: "extra" },
      { action: "select", selector: "e12345678-1" },
      { action: "press" },
      { action: "scroll", delta: 0 },
    ] as const) {
      expect(yield* call("strata_brave", input, ["preview"])).toMatchObject({
        code: "invalid_request",
      });
    }
    expect(braveRequest).not.toHaveBeenCalled();
    const actions = [
      { action: "fill", tabId: 7, selector: "e12345678-1", text: "" },
      { action: "type", selector: "e12345678-2", text: "Hello" },
      { action: "select", selector: "e12345678-3", text: "Blue" },
      { action: "open", url: "https://example.org/@profile" },
      { action: "navigate", tabId: 7, url: "http://localhost:3000/" },
      { action: "activate", tabId: 7 },
      { action: "close", tabId: 7 },
    ] as const;
    for (const input of actions) {
      vi.mocked(braveRequest).mockResolvedValueOnce({ message: "Done." });
      expect(yield* call("strata_brave", input, ["preview"])).toEqual({ message: "Done." });
      expect(braveRequest).toHaveBeenLastCalledWith(threadId, input);
    }
    vi.mocked(braveRequest).mockRejectedValueOnce(new Error("private details"));
    const failure = yield* call("strata_brave", { action: "press", key: "Enter" }, ["preview"]);
    expect(failure).toMatchObject({ code: "orchestration_error" });
    expect(JSON.stringify(failure)).not.toContain("private details");
    expect(braveRequest).toHaveBeenCalledTimes(actions.length + 1);

    expect(yield* call("strata_preview_list", {}, ["preview"])).toMatchObject({
      sessions: [tab],
      nextCursor: null,
    });
    expect(yield* call("strata_preview_close", { tabId: tab.tabId }, ["preview"])).toEqual({});
    expect((yield* manager.list({ threadId })).sessions).toEqual([]);
  }),
);
