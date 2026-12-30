// oxlint-disable effecttsgo/node-builtin-import -- The generated extension executes in Pi's own Node runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { assert, describe, expect, it } from "@effect/vitest";
import { PI_T3_MCP_EXTENSION_SOURCE } from "./mcpExtensionSource.ts";

type Message = {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>;
};
type Reader = {
  readonly name: string;
  execute: (id: string, args: Record<string, unknown>) => Promise<Message>;
};
type Handler = (
  event: { messages: ReadonlyArray<Message> },
  ctx: { model: { provider: string; id: string } },
) => { messages: ReadonlyArray<Message> } | undefined;

async function harness(managed = true) {
  const env = {
    T3_PI_MANAGED_OPENROUTER: managed ? "1" : undefined,
    T3_PI_MCP_EXTENSION_PATH: "/fixture/bridge.ts",
  };
  const tools = new Map<string, Reader>();
  const handlers: Handler[] = [];
  const session = { enabled: true, owner: env.T3_PI_MCP_EXTENSION_PATH };
  const source = NodeModule.stripTypeScriptTypes(
    PI_T3_MCP_EXTENSION_SOURCE.replace(/^import .*;$/gm, "").replace(
      "export default async function",
      "async function",
    ),
  );
  await NodeVM.runInNewContext(source + "\nt3McpExtension(pi)", {
    NodeCrypto,
    NodePath,
    Buffer,
    Type: { Unsafe: (schema: unknown) => schema },
    process: { env, argv: [] },
    pi: {
      registerTool: (tool: Reader) => tools.set(tool.name, tool),
      on: (name: string, handler: Handler) => {
        if (name === "context") handlers.push(handler);
      },
      registerCommand: () => {},
      getActiveTools: () => (session.enabled ? [...tools.keys()] : []),
      getAllTools: () =>
        [...tools.keys()].map((name) => ({ name, sourceInfo: { path: session.owner } })),
    },
  });
  return {
    session,
    reader: tools.get("stratacode_output"),
    project: (
      messages: ReadonlyArray<Message>,
      id = "meta/muse-ember-1.1",
      provider = "openrouter",
    ) =>
      handlers.reduce(
        (current, handler) =>
          handler({ messages: current }, { model: { id, provider } })?.messages ?? current,
        messages,
      ),
  };
}
function sample(text: string, command = "git grep feature", id = "call-1") {
  return [
    {
      role: "assistant",
      content: [{ type: "toolCall", name: "bash", id, arguments: { command } }],
    },
    {
      role: "toolResult",
      toolName: "bash",
      toolCallId: id,
      isError: false,
      content: [{ type: "text", text }],
    },
  ];
}
const original = "prefix\n" + "xy".repeat(10000) + "need this" + "z".repeat(18000) + "\nsuffix";
const getText = (m: Message) => m.content[0]!.text!;
const getId = (m: Message) => getText(m).match(/id:"([0-9a-f]+)"/)?.[1];
describe("Managed Pi inspection output", () => {
  it("keeps Pi-clipped grep results visible even when repeated", async () => {
    const { project } = await harness();
    const text = "x".repeat(46826) + "\n[Showing lines 55-240 of 240 (50.0KB limit). Full output: file]";
    const messages = [...sample(text), ...sample(text, "git grep feature", "again")];
    expect(project(messages)).toBe(messages);
  });

  it("preserves the exact provider prefix on append, restores after restart and serves originals", async () => {
    const { reader, project } = await harness();
    const initial = sample(original);
    const first = project(initial);
    assert.isBelow(getText(first[1]!).length, original.length);
    assert.equal(getText(initial[1]!), original);
    const id = getId(first[1]!);
    assert.isString(id);
    const next = project([...initial, ...sample(original, "git show file", "call-2")]);
    assert.deepEqual(next.slice(0, 2), first);
    assert.include(getText(next[3]!), "Exact repeat");
    assert.equal(getId(next[3]!), id);
    const restored = await harness();
    assert.deepEqual(restored.project(initial, "deepseek/deepseek-v4.1-flash-1214"), first);
    const content = async (offset: number) =>
      getText(await reader!.execute("tool", { id, offset }))
        .split("\n")
        .slice(1)
        .join("\n");
    assert.equal((await content(0)) + (await content(16384)) + (await content(32768)), original);
    assert.include(
      getText(await restored.reader!.execute("tool", { id, find: "need this", length: 9 })),
      "need this",
    );
    await expect(reader!.execute("tool", { id, offset: -1 })).rejects.toThrow("Invalid range");
    project([]);
    await expect(reader!.execute("tool", { id })).rejects.toThrow("No such excerpt");
  });
  it("reconstructs paged output across threshold, UTF-16 and newline boundaries", async () => {
    const { reader, project } = await harness();
    for (const length of [4095, 4096, 16383, 16384, 16385, 32769, 51353]) {
      const text =
        "x".repeat(Math.min(length, 6143)) +
        "😀\r\n".repeat(Math.ceil(Math.max(0, length - 6143) / 4));
      const originalText = text.slice(0, length);
      const input = sample(originalText);
      const projected = project(input);
      if (length <= 16384) {
        assert.equal(projected, input);
        continue;
      }
      const id = getId(projected[1]!);
      const recovered: string[] = [];
      let offset = 0;
      while (offset < originalText.length) {
        const page = getText(await reader!.execute("tool", { id, offset, length: 6144 }));
        const body = page.slice(page.indexOf("\n") + 1);
        assert.isAbove(body.length, 0);
        offset += body.length;
        if (offset < originalText.length) {
          assert.notMatch(body, /[\uD800-\uDBFF]$/);
          assert.include(page, "next offset " + offset);
        }
        recovered.push(body);
      }
      assert.equal(recovered.join(""), originalText);
    }
  });
  it("recognizes inspection pipelines and indexes omitted locations while preserving diagnostics", async () => {
    const { project } = await harness();
    const text =
      original + "\nsrc/game.ts:123:throw new Error(x)\nsrc/game.ts:245:map(Error)\n" + original;
    const command =
      "cd src && git grep -n 'Error|Exception' | head -n 200; echo split; git show HEAD:game.ts | sed -n '1,50p'";
    const result = project(sample(text, command));
    assert.include(getText(result[1]!), "src/game.ts:123…245");
    for (const diagnostic of [
      "[WARNING] something",
      "path:88: error E1234",
      "sh: not found",
      "Traceback (most recent call last)",
      "1 test failed",
    ]) {
      const input = sample(text + "\n" + diagnostic, command);
      assert.equal(project(input), input);
    }
  });
  it("passes through unsupported, disabled or shadowed tools and never summarizes diagnostic or mixed results", async () => {
    const { project, session } = await harness();
    const messages = sample(original);
    assert.equal(project(messages, "different/model"), messages);
    assert.equal(project(messages, "deepseek/test", "other"), messages);
    assert.equal((await harness(false)).project(messages), messages);
    session.enabled = false;
    assert.equal(project(messages), messages);
    session.enabled = true;
    session.owner = "/another/tool.ts";
    assert.equal(project(messages), messages);
    session.owner = "/fixture/bridge.ts";
    for (const pair of [
      sample(original + "\nfatal: bad"),
      sample(original, "npm test"),
      sample(original, "git grep x && npm test"),
      sample("short"),
    ]) {
      assert.equal(project(pair), pair);
    }
    const multi = [
      messages[0]!,
      { ...messages[1]!, content: [...messages[1]!.content, { type: "image", data: "test" }] },
    ];
    assert.equal(project(multi), multi);
    const failed = [messages[0]!, { ...messages[1]!, isError: true }];
    assert.equal(project(failed), failed);
  });
});
