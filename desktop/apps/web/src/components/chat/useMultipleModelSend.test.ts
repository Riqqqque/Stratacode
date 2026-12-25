import { beforeEach, expect, it, vi } from "vite-plus/test";
import { useMultipleModelSend } from "./useMultipleModelSend";

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  toast: vi.fn(),
  restore: vi.fn(),
  setSelections: vi.fn(),
  error: vi.fn(),
  started: 0,
}));

vi.mock("gt-react", () => ({
  useMessages: () => (message: unknown) => message,
  msg: (message: unknown) => message,
  plural: () => "",
  part: () => "",
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../../state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => mocks.dispatch,
}));
vi.mock("../../state/threads", () => ({ threadEnvironment: { startTurn: {} } }));
vi.mock("../../rpc/atomRegistry", () => ({
  appAtomRegistry: { get: () => null, set: mocks.setSelections },
}));
vi.mock("../../composerDraftStore", () => ({
  useComposerDraftStore: Object.assign(() => () => {}, {
    getState: () => ({ getComposerDraft: () => null }),
  }),
}));
vi.mock("../../lib/attachmentUploadQueue", () => ({ releaseDraftAttachments: vi.fn() }));
vi.mock("../../lib/draftThreadGroup", () => ({ draftSendGroup: () => undefined }));
vi.mock("../../threadRoutes", () => ({ buildThreadRouteParams: vi.fn() }));
vi.mock("../../composer-logic", () => ({ collapseExpandedComposerCursor: () => 0 }));
vi.mock("~/lib/utils", () => ({ newMessageId: () => "msg-" + ++mocks.started }));
vi.mock("../ui/toast", () => ({
  stackedThreadToast: (value: unknown) => value,
  toastManager: { add: mocks.toast },
}));
vi.mock("../ChatView.logic", () => ({
  boundAttachmentIds: () => [],
  deriveComposerSendTitle: () => "Competition",
  withMessageContext: ({ text }: { text: string }) => ({ text }),
}));
vi.mock("./chatViewSend", () => ({
  draftFanoutSelectionsAtom: () => "selections",
  draftSendState: () => ({
    sendInFlight: { current: true },
    uncertainSubmissions: { current: new Map() },
  }),
  startFanoutThread: async ({
    model,
    start,
  }: {
    model: string;
    start: (id: string) => Promise<{ _tag: string }>;
  }) => (await start("thread-" + model))._tag === "Success",
  restoreComposerDraft: mocks.restore,
}));

const selected = [
  { instanceId: "provider-a", model: "first" },
  { instanceId: "provider-b", model: "second" },
];
const success = { _tag: "Success" };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.started = 0;
  mocks.dispatch.mockResolvedValue(success);
});

function send(prompt = "/compete fix it") {
  const run = useMultipleModelSend({
    routeThreadKey: "draft",
    currentRouteThreadKeyRef: { current: "draft" },
    runtimeMode: "approval-required",
    environmentId: "env",
    promptRef: { current: prompt },
    composerRef: { current: { resetCursorState: vi.fn() } },
    setThreadError: mocks.error,
    resetLocalDispatch: vi.fn(),
  } as unknown as Parameters<typeof useMultipleModelSend>[0]);
  return run({
    threadId: "draft",
    project: { id: "p", workspaceRoot: "repo" },
    branch: "main",
    selections: selected,
    targets: selected.map((selection) => ({ selection, text: "Implement independently." })),
    sendSnapshot: { draftText: prompt, messageText: prompt, attachments: [] },
    attachmentsPromise: Promise.resolve([]),
    draftChangedDuringPreparation: () => false,
    readFileBlockReason: () => null,
    buildOutgoingMessageContext: () => undefined,
    isCurrentSend: () => true,
  } as unknown as Parameters<typeof run>[0]);
}

it("isolates every candidate and queues the first model exactly once even if it starts last", async () => {
  let ready!: () => void;
  const delayed = new Promise<void>((resolve) => {
    ready = resolve;
  });
  mocks.dispatch.mockImplementationOnce(async () => {
    await delayed;
    return success;
  });
  const done = send();
  await vi.waitFor(() => expect(mocks.dispatch).toHaveBeenCalledTimes(2));
  ready();
  await done;
  const calls = mocks.dispatch.mock.calls.map(([request]) => request.input);
  expect(calls).toHaveLength(3);
  for (const [i, model] of selected.entries()) {
    expect(calls[i]).toMatchObject({
      threadId: "thread-" + model.model,
      modelSelection: model,
      runtimeMode: "approval-required",
      bootstrap: {
        prepareWorktree: { projectCwd: "repo", baseBranch: "main", requireWorktree: true },
      },
    });
  }
  expect(calls[2]).toMatchObject({
    threadId: "thread-first",
    modelSelection: selected[0],
    runtimeMode: "approval-required",
    dispatchMode: "queue",
    message: { attachments: [], text: expect.stringContaining("thread-second") },
  });
  expect(calls[2].bootstrap).toBeUndefined();
});

it("does not review an ordinary multiple-model send", async () => {
  await send("plain request");
  expect(mocks.dispatch).toHaveBeenCalledTimes(2);
});

it("restores only the unconfirmed model and skips the review", async () => {
  mocks.dispatch.mockResolvedValueOnce({ _tag: "Failure" });
  await send();
  expect(mocks.dispatch).toHaveBeenCalledTimes(2);
  expect(mocks.setSelections).toHaveBeenCalledWith("selections", [selected[0]]);
  expect(mocks.restore).toHaveBeenCalledTimes(1);
});

it("does not replay candidates when the review response is lost", async () => {
  mocks.dispatch
    .mockResolvedValueOnce(success)
    .mockResolvedValueOnce(success)
    .mockRejectedValueOnce(new Error("lost"));
  await send();
  expect(mocks.dispatch).toHaveBeenCalledTimes(3);
  expect(mocks.toast).toHaveBeenCalledWith(
    expect.objectContaining({ type: "warning", title: "Comparison could not be confirmed" }),
  );
  expect(mocks.restore).not.toHaveBeenCalled();
});
