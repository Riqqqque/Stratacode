import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { stageWindowsRelease } from "./WindowsDownload.ts";

const mock = vi.hoisted(() => ({
  arm: vi.fn(),
  discard: vi.fn(),
  requestRelaunch: vi.fn(),
  prepare: vi.fn(),
}));
vi.mock("./PortableInstall.ts", () => ({ preparePortableInstall: mock.prepare }));
const asset = {
  version: "0.5.11",
  size: 3,
  sha256: createHash("sha256").update("abc").digest("hex"),
};
function setup() {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  mock.prepare.mockResolvedValue(mock);
  const controller = new AbortController();
  const progress = vi.fn(async (_p: number) => {});
  return {
    fetch,
    progress,
    controller,
    start: () => stageWindowsRelease(asset, controller.signal, progress),
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
it("arms once after a verified redirect and leaves restart to the idle check", async () => {
  const { fetch, start, progress } = setup();
  fetch
    .mockResolvedValueOnce(Response.redirect("https://release-assets.githubusercontent.com/file"))
    .mockResolvedValueOnce(new Response("abc"));
  const update = await start();
  expect(progress.mock.calls.flat()).toEqual([99, 100]);
  expect(mock.arm).toHaveBeenCalledTimes(1);
  expect(mock.requestRelaunch).not.toHaveBeenCalled();
  await update.requestRelaunch();
  expect(mock.requestRelaunch).toHaveBeenCalledTimes(1);
});
for (const [label, response] of [
  ["missing bytes", new Response("ab")],
  ["extra bytes", new Response("abcd")],
  ["wrong digest", new Response("def")],
  ["wrong header", new Response("abc", { headers: { "content-length": "9" } })],
  ["unexpected redirect", Response.redirect("https://example.org/file")],
  ["offline", new Response(null, { status: 503 })],
] as const) {
  it("refuses " + label, async () => {
    const { fetch, start } = setup();
    fetch.mockResolvedValueOnce(response);
    await expect(start()).rejects.toThrow();
    expect(mock.prepare).not.toHaveBeenCalled();
  });
}
it("discards a cancelled preparation without arming", async () => {
  const { fetch, start, controller } = setup();
  fetch.mockResolvedValueOnce(new Response("abc"));
  mock.prepare.mockImplementationOnce(async () => {
    controller.abort();
    return mock;
  });
  await expect(start()).rejects.toThrow();
  expect(mock.arm).not.toHaveBeenCalled();
  expect(mock.discard).toHaveBeenCalledTimes(1);
});
it("discards the stage if the helper cannot start", async () => {
  const { fetch, start } = setup();
  fetch.mockResolvedValueOnce(new Response("abc"));
  mock.arm.mockRejectedValueOnce(new Error("failed"));
  await expect(start()).rejects.toThrow("failed");
  expect(mock.discard).toHaveBeenCalledTimes(1);
});
