import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ContextMenuSource } from "@t3tools/contracts";
import { ChevronDownIcon, PinIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { memo, type ReactNode, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { DropSide } from "./projectChatOrder";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const PROJECT_DRAG_TYPE = "application/x-t3-project-folder";

const FOLDER_DOT_CLASS_NAME = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-success",
  working: "bg-info",
} as const;

const FOLDER_DOT_LABEL = {
  attention: msg({ context: "project folder status, read after its name" })`, needs you`,
  failed: msg({ context: "project folder status, read after its name" })`, failed`,
  unread: msg({ context: "project folder status, read after its name" })`, done`,
  working: msg({ context: "project folder status, read after its name" })`, working`,
} as const;

function folderSection(group: SidebarProjectSnapshot) {
  return group.archived ? "archived" : group.pinned ? "pinned" : "open";
}

/** The folder's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

/** The header summarizes activity only while its chats are hidden. */
export const SidebarProjectFolderHeader = memo(function SidebarProjectFolderHeader(props: {
  group: SidebarProjectSnapshot;
  customIcon?: ReactNode;
  collapsed: boolean;
  count: number;
  hiddenThreads: readonly EnvironmentThreadShell[];
  onDragProject: ((key: string | null) => void) | undefined;
  draggedProject: SidebarProjectSnapshot | undefined;
  onDropProject: (group: SidebarProjectSnapshot, side: DropSide) => void;
  onToggle: (group: SidebarProjectSnapshot) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onOpenSettings: (group: SidebarProjectSnapshot) => void;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { group, collapsed, hiddenThreads } = props;
  const [dragOver, setDragOver] = useState<DropSide | null>(null);
  const sideAt = (element: HTMLElement, y: number): DropSide => {
    const rect = element.getBoundingClientRect();
    return y < rect.top + rect.height / 2 ? "before" : "after";
  };
  const [cutOffName, setCutOffName] = useState<string | null>(null);
  const canDrop =
    props.onDragProject &&
    props.draggedProject &&
    props.draggedProject !== group &&
    folderSection(props.draggedProject) === folderSection(group);
  if (dragOver && !canDrop) setDragOver(null);
  const rowId = sidebarFolderRowId(group.projectKey);
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const hasHiddenThreads = hiddenThreads.length > 0;
  const dot = hasHiddenThreads
    ? resolveSidebarFolderDot(
        hiddenThreads.map((thread) => ({
          ...thread,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            localLastVisitedAtById[
              scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
            ],
          ),
        })),
      )
    : null;
  return (
    <li
      data-testid="sidebar-project-folder"
      className="group/project-folder relative flex list-none items-center rounded-md pe-1 transition-colors hover:bg-sidebar-row-hover focus-within:bg-sidebar-row-hover"
    >
      <button
        type="button"
        data-sidebar-row={rowId}
        data-project-folder={group.projectKey}
        aria-expanded={!collapsed}
        draggable={!!props.onDragProject}
        onDragStart={(event) => {
          event.dataTransfer.setData(PROJECT_DRAG_TYPE, "");
          event.dataTransfer.effectAllowed = "move";
          props.onDragProject?.(group.projectKey);
        }}
        onDragEnd={() => props.onDragProject?.(null)}
        onDragOver={(event) => {
          if (!canDrop || !event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDragOver(sideAt(event.currentTarget, event.clientY));
        }}
        onDragLeave={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            event.currentTarget.contains(event.relatedTarget)
          )
            return;
          setDragOver(null);
        }}
        onDrop={(event) => {
          if (!canDrop || !event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return;
          event.preventDefault();
          setDragOver(null);
          props.onDropProject(group, sideAt(event.currentTarget, event.clientY));
        }}
        data-folder-drop={dragOver ?? undefined}
        onClick={() => props.onToggle(group)}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onContextMenu(
            group,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        className="flex h-[1.875rem] min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-(--sidebar-row-content-inset) pe-1 pointer-coarse:h-10 [&[draggable=true]]:cursor-grab text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70 data-[folder-drop=before]:shadow-[inset_0_2px_var(--primary)] data-[folder-drop=after]:shadow-[inset_0_-2px_var(--primary)]"
      >
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-sidebar-muted-foreground transition-transform motion-reduce:transition-none",
            collapsed && "-rotate-90 rtl:rotate-90",
          )}
        />
        {props.customIcon}
        <SharedTooltipTrigger
          render={
            <span
              ref={(name) => {
                if (name === null) return;
                return observeResize(name, () =>
                  setCutOffName(name.scrollWidth > name.clientWidth ? group.displayName : null),
                );
              }}
              className="min-w-0 truncate text-[0.83rem] font-semibold tracking-tight text-sidebar-foreground"
              dir={textDirection(group.displayName)}
            />
          }
          label={group.displayName}
          align="start"
          disabled={cutOffName !== group.displayName}
        >
          {group.displayName}
        </SharedTooltipTrigger>
        <span className="shrink-0 text-[0.675rem] tabular-nums text-sidebar-muted-foreground">
          {props.count}
        </span>
        {group.pinned ? (
          <PinIcon
            aria-label={gt`Pinned`}
            role="img"
            className="size-3 shrink-0 text-sidebar-muted-foreground"
          />
        ) : null}
        {dot ? (
          <span
            className={cn(
              "shrink-0 rounded-full",
              dot === "working" ? "sidebar-working-ring" : ["size-1.5", FOLDER_DOT_CLASS_NAME[dot]],
            )}
          >
            <span className="sr-only">{m(FOLDER_DOT_LABEL[dot])}</span>
          </span>
        ) : null}
      </button>
      <span className="flex shrink-0 items-center gap-0.5">
        <SharedTooltipTrigger
          render={
            <Button
              data-sidebar-action-for={rowId}
              size="icon-xs"
              variant="ghost-muted"
              className="pointer-events-none opacity-0 transition-opacity group-focus-within/project-folder:pointer-events-auto group-focus-within/project-folder:opacity-100 group-hover/project-folder:pointer-events-auto group-hover/project-folder:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
              aria-label={gt`Project settings for ${{ project: group.displayName }}`}
              onClick={() => props.onOpenSettings(group)}
            />
          }
          label={gt`Project settings`}
        >
          <SettingsIcon aria-hidden />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              data-sidebar-action-for={rowId}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`New thread in ${{ project: group.displayName }}`}
              onClick={() => props.onNewThread(group)}
            />
          }
          label={
            <>
              <T>
                New thread in <Var>{group.displayName}</Var>
              </T>
            </>
          }
        >
          <PlusIcon aria-hidden />
        </SharedTooltipTrigger>
      </span>
    </li>
  );
});
