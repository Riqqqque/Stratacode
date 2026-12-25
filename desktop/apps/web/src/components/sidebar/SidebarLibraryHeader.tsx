import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowDownAZIcon,
  ArrowDownWideNarrowIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";

import { useScratchProject } from "../../hooks/useScratchProject";
import { useSidebarMobile } from "../ui/sidebar";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export function SidebarLibraryHeader(props: {
  title: string;
  action: string;
  onAdd: () => void;
  tooltip?: string;
  disabled?: boolean;
  projects?:
    | {
        alphabetical: boolean;
        toggleOrder: () => void;
        expanded: boolean;
        toggleAll: () => void;
      }
    | undefined;
}) {
  const gt = useGT();
  const { projects } = props;
  return (
    <li
      data-thread-selection-safe
      data-sidebar-library=""
      className="flex h-8 list-none items-center ps-(--sidebar-row-content-inset) pe-0.5"
    >
      <h2 className="me-auto text-[0.675rem] font-semibold uppercase tracking-[0.11em] text-sidebar-muted-foreground">
        {props.title}
      </h2>
      {projects ? (
        <>
          <SidebarHeaderIconButton
            label={
              projects.alphabetical ? gt`Restore project order` : gt`Sort projects alphabetically`
            }
            onClick={projects.toggleOrder}
            aria-pressed={projects.alphabetical}
          >
            {projects.alphabetical ? (
              <ArrowDownAZIcon aria-hidden />
            ) : (
              <ArrowDownWideNarrowIcon aria-hidden />
            )}
          </SidebarHeaderIconButton>
          <SidebarHeaderIconButton
            label={projects.expanded ? gt`Collapse all projects` : gt`Expand all projects`}
            onClick={projects.toggleAll}
          >
            {projects.expanded ? (
              <ChevronsDownUpIcon aria-hidden />
            ) : (
              <ChevronsUpDownIcon aria-hidden />
            )}
          </SidebarHeaderIconButton>
        </>
      ) : null}
      <SidebarHeaderIconButton
        label={props.action}
        tooltip={props.tooltip ?? props.action}
        aria-disabled={props.disabled ?? false}
        className={props.disabled ? "cursor-default opacity-50" : undefined}
        onClick={props.onAdd}
      >
        <PlusIcon aria-hidden />
      </SidebarHeaderIconButton>
    </li>
  );
}

export function SidebarChatsHeader(props: {
  activeEnvironmentId: EnvironmentId | null;
  connectedEnvironmentIds: readonly EnvironmentId[];
  environmentLabelById: ReadonlyMap<EnvironmentId, string>;
}) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [starting, setStarting] = useState(false);
  const { scratchEnvironmentId, scratchWorkspaceRootFor, startScratchThread } = useScratchProject();
  const available = props.connectedEnvironmentIds.filter(
    (id) => scratchWorkspaceRootFor(id) !== null,
  );
  const preferred = scratchEnvironmentId(props.activeEnvironmentId);
  const target =
    preferred && available.includes(preferred)
      ? preferred
      : props.activeEnvironmentId && available.includes(props.activeEnvironmentId)
        ? props.activeEnvironmentId
        : available.length === 1
          ? available[0]
          : null;
  const environment = target && props.environmentLabelById.get(target);
  return (
    <SidebarLibraryHeader
      title={gt`Chats`}
      action={gt`New chat without a project`}
      tooltip={
        !target
          ? available.length > 1
            ? gt`Filter to one environment to start a chat here`
            : gt`Connect to an environment that supports chats without a project`
          : environment
            ? gt`New chat without a project on ${{ environment }}`
            : gt`New chat without a project`
      }
      disabled={!target || starting}
      onAdd={() => {
        if (!target || starting) return;
        setStarting(true);
        if (isMobile) setOpenMobile(false);
        void startScratchThread(target).finally(() => setStarting(false));
      }}
    />
  );
}
