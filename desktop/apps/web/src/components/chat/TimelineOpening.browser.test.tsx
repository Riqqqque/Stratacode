import { type LegendListRef } from "@legendapp/list/react";
import { EnvironmentId, MessageId, RunId } from "@t3tools/contracts";
import { useRef, useState, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { act, render } from "../../../test/render";
import { MessagesTimeline } from "./MessagesTimeline";
import { useTimelineFollow } from "./useTimelineFollow";

type Props = ComponentProps<typeof MessagesTimeline>;
type Entry = Props["timelineEntries"][number];
const AT = "2026-03-17T19:12:28.000Z";
const RUN = RunId.make("run-live");

const body = (i: number) =>
  i % 5 === 0
    ? "```ts\n" + "const value = compute(12345);\n".repeat(30 + (i % 7) * 12) + "```"
    : i % 3 === 0
      ? "| a | b |\n|---|---|\n" + "| cell one | cell two |\n".repeat(20)
      : "Paragraph of reply text that wraps on a phone screen. ".repeat(6 + (i % 11) * 5);

function chat(name: string, from: number, to: number, live = false): Entry[] {
  return Array.from({ length: to - from }, (_, k) => {
    const i = from + k;
    const id = `${name}-${i}`;
    return {
      id: `entry-${id}`,
      kind: "message",
      createdAt: AT,
      message: {
        id: MessageId.make(id),
        role: i % 4 === 0 ? "user" : "assistant",
        text: i % 4 === 0 ? `Question ${i}` : body(i),
        runId: live && i > to - 4 ? RUN : null,
        createdAt: AT,
        updatedAt: AT,
        streaming: live && i === to - 1,
      },
    } as Entry;
  });
}

interface Phase {
  key: string;
  entries: Entry[];
  syncing?: boolean;
  working?: boolean;
  inset?: number;
  hasMore?: boolean;
  footer?: number;
}
const sim = {
  loads: 0,
  node: () => document.querySelector<HTMLElement>(".messages-timeline-scroll")!,
};

function Sim({ initial, earlier }: { initial: Phase; earlier?: (p: Phase) => Phase }) {
  const [phase, setPhase] = useState(initial);
  const [loading, setLoading] = useState(false);
  const listRef = useRef<LegendListRef | null>(null);
  const [anchor, setAnchor] = useState<{ threadKey: string | null; messageId: MessageId | null }>({
    threadKey: null,
    messageId: null,
  });
  const inset = phase.inset ?? 140;
  const follow = useTimelineFollow({
    legendListRef: listRef,
    composerTimelineInset: inset,
    routeThreadKey: phase.key,
    activeThreadKey: phase.key,
    isServerThread: true,
    serverProjection: null,
    threadStatus: phase.syncing ? "synchronizing" : "live",
    activeActivityRun: null,
    activeRunningTurnId: phase.working ? RUN : null,
    timelineEntries: phase.entries,
    timelineAnchorMessageId: anchor.messageId,
    setTimelineAnchor: setAnchor,
  });
  return (
    <MessagesTimeline
      isWorking={phase.working ?? false}
      syncing={phase.syncing ?? false}
      hideEmptyPlaceholder={phase.syncing ?? false}
      runningRunId={phase.working ? RUN : null}
      listRef={listRef}
      latestRun={null}
      turnDiffSummaries={[]}
      runs={[]}
      routeThreadKey={phase.key}
      displayThreadKey={phase.key}
      onOpenThread={() => {}}
      onForkFromRun={async () => {}}
      supportsConversationRollback={false}
      onRevertToTurnCount={() => {}}
      isRevertingCheckpoint={false}
      onImageExpand={() => {}}
      activeThreadEnvironmentId={EnvironmentId.make("environment-local")}
      markdownCwd={undefined}
      resolvedTheme="light"
      timestampFormat="locale"
      workspaceRoot={undefined}
      anchorMessageId={anchor.messageId}
      onAnchorReady={follow.onTimelineAnchorReadyStable}
      onAnchorSizeChanged={follow.onTimelineAnchorSizeChangedStable}
      contentInsetEndAdjustment={inset}
      emptyPlaceholderInset={0}
      liveFollowEnabled={follow.timelineLiveFollowEnabled}
      onIsAtEndChange={follow.onIsAtEndChangeStable}
      onViewportAttach={follow.attachTimelineViewport}
      onFooterGrow={follow.onTimelineFooterGrowStable}
      timelineEntries={phase.entries}
      footer={phase.footer ? <div style={{ height: phase.footer }}>status</div> : null}
      {...(phase.hasMore
        ? {
            historyControls: {
              hasMoreHistory: true,
              loading,
              error: null,
              gaps: [],
              onLoadEarlier: () => {
                sim.loads++;
                setLoading(true);
                setTimeout(() => {
                  setLoading(false);
                  if (earlier) setPhase(earlier);
                }, 60);
              },
            },
          }
        : {})}
    />
  );
}

async function open(initial: Phase, earlier?: (p: Phase) => Phase) {
  sim.loads = 0;
  const container = document.createElement("div");
  container.style.cssText = "height: 780px; width: 412px; display: flex; flex-direction: column;";
  return render(<Sim initial={initial} {...(earlier ? { earlier } : {})} />, { container });
}

const end = (node: HTMLElement) => node.scrollHeight - node.clientHeight - node.scrollTop;
const nextPaint = () =>
  act(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => {
          const painted = new MessageChannel();
          painted.port1.onmessage = () => resolve();
          painted.port2.postMessage(0);
        }),
      ),
  );
const openLongChat = async () => {
  const screen = await open(
    {
      key: `environment-local:opening-${Math.random().toString(36).slice(2)}`,
      entries: chat("A", 40, 80),
      hasMore: true,
    },
    (phase) => ({ ...phase, entries: chat("A", 20, 80) }),
  );
  await vi.waitFor(() => {
    expect(sim.node().scrollHeight).toBeGreaterThan(8_000);
    expect(end(sim.node())).toBeLessThanOrEqual(1);
  });
  // Past the opening, so older history may load.
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));
  return screen;
};

it("never shows the top of a followed chat when the list loses its place", async () => {
  await using _screen = await openLongChat();
  // What LegendList does when an update replaces rows it is still measuring.
  for (let round = 0; round < 3; round++) {
    sim.node().scrollTo({ top: 0, behavior: "instant" });
    await nextPaint();
    expect(end(sim.node())).toBeLessThanOrEqual(1);
  }
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
  expect(sim.loads).toBe(0);
});

it("still lets the reader scroll up and loads older turns there", async () => {
  await using _screen = await openLongChat();
  const node = sim.node();
  await act(() => {
    node.dispatchEvent(new WheelEvent("wheel", { deltaY: -900, bubbles: true }));
    node.scrollTop -= 3_000;
  });
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
  expect(end(node)).toBeGreaterThan(2_000);
  expect(sim.loads).toBe(0);
  await act(() => {
    node.dispatchEvent(new WheelEvent("wheel", { deltaY: -900, bubbles: true }));
    node.scrollTop = 200;
  });
  await vi.waitFor(() => expect(sim.loads).toBe(1));
  expect(end(node)).toBeGreaterThan(2_000);
});
