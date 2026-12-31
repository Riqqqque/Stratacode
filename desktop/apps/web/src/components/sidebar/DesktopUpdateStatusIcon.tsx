import { RefreshIcon } from "~/components/ui/refresh-icon";
import { cn } from "~/lib/utils";
import { CheckIcon, CircleArrowUpIcon, DownloadIcon, RotateCwIcon } from "lucide-react";
import type { AnimationEventHandler } from "react";

const DOWNLOAD_PROGRESS_RADIUS = 14;
const DOWNLOAD_PROGRESS_CIRCUMFERENCE = 2 * Math.PI * DOWNLOAD_PROGRESS_RADIUS;

export type DesktopUpdateStatusIconState =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "everything";

function normalizeDesktopUpdateDownloadPercent(percent: number | null): number {
  if (percent === null || !Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, percent));
}

export function shouldShowDesktopUpdateCheckIcon({
  isAnimationLatched,
  isChecking,
  prefersReducedMotion,
}: {
  readonly isAnimationLatched: boolean;
  readonly isChecking: boolean;
  readonly prefersReducedMotion: boolean;
}): boolean {
  return isChecking || (isAnimationLatched && !prefersReducedMotion);
}

export function shouldContinueDesktopUpdateCheckAnimation({
  isChecking,
  prefersReducedMotion,
}: {
  readonly isChecking: boolean;
  readonly prefersReducedMotion: boolean;
}): boolean {
  return isChecking && !prefersReducedMotion;
}

function DesktopUpdateAvailableIcon() {
  return (
    <span className="relative grid size-4 place-items-center">
      <DownloadIcon className="size-4" />
      <span
        aria-hidden="true"
        className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-current ring-2 ring-sidebar-control-surface"
      />
    </span>
  );
}

function DesktopUpdateDownloadingIcon({
  percent,
  verifying,
  className,
}: {
  readonly percent: number | null;
  readonly verifying: boolean;
  readonly className: string | undefined;
}) {
  const normalizedPercent = verifying ? 25 : normalizeDesktopUpdateDownloadPercent(percent);
  const progressOffset = DOWNLOAD_PROGRESS_CIRCUMFERENCE * (1 - normalizedPercent / 100);

  return (
    <span className={cn("relative grid size-8 shrink-0 place-items-center", className)}>
      {/* Buttons pull their icons in with a negative margin, which would shift an
          absolutely positioned ring away from the arrow. */}
      <svg
        aria-hidden="true"
        data-update-ring={verifying ? "verifying" : "progress"}
        className={cn(
          "pointer-events-none absolute inset-0 m-0! size-full",
          verifying ? "motion-safe:animate-spin" : "-rotate-90",
        )}
        viewBox="0 0 32 32"
      >
        <circle
          cx="16"
          cy="16"
          r={DOWNLOAD_PROGRESS_RADIUS}
          fill="none"
          className="stroke-current/22"
          strokeWidth="1.5"
        />
        <circle
          cx="16"
          cy="16"
          r={DOWNLOAD_PROGRESS_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeDasharray={DOWNLOAD_PROGRESS_CIRCUMFERENCE}
          strokeDashoffset={progressOffset}
          strokeLinecap="round"
          strokeWidth="1.5"
          className={cn(
            "transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none",
            // Without motion a partial arc looks stuck, so show the finished download.
            verifying && "motion-reduce:[stroke-dashoffset:0]",
          )}
        />
      </svg>
      <DownloadIcon className="size-4 m-0!" />
    </span>
  );
}

function DesktopUpdateDownloadedIcon() {
  return (
    <span className="relative grid size-4 place-items-center">
      {/* Start the arc (lucide's first path) 15 units in, past the stretch that runs under the
          badge, so it ends in its own round cap about 2px from the badge. Covering it with a
          ring instead left its tip peeking out and painted the ring over the button surface. */}
      <RotateCwIcon className="size-4 [&>path:first-child]:[stroke-dasharray:100] [&>path:first-child]:[stroke-dashoffset:-15]" />
      <span className="absolute -right-1 -bottom-1 grid size-2.5 place-items-center rounded-full bg-foreground text-background">
        <CheckIcon className="size-2" strokeWidth={3} />
      </span>
    </span>
  );
}

export function DesktopUpdateStatusIcon({
  className,
  verifying = false,
  downloadPercent,
  isCheckAnimating,
  onCheckAnimationIteration,
  status,
}: {
  /** Sizes the progress ring to the button around it. */
  readonly className?: string;
  /** The download finished and its files are being checked. */
  readonly verifying?: boolean;
  readonly downloadPercent?: number | null;
  readonly isCheckAnimating?: boolean;
  readonly onCheckAnimationIteration?: AnimationEventHandler<SVGSVGElement>;
  readonly status: DesktopUpdateStatusIconState;
}) {
  if (status === "available") return <DesktopUpdateAvailableIcon />;
  if (status === "downloading") {
    return (
      <DesktopUpdateDownloadingIcon
        className={className}
        percent={downloadPercent ?? null}
        verifying={verifying}
      />
    );
  }
  if (status === "downloaded") return <DesktopUpdateDownloadedIcon />;
  if (status === "everything") return <CircleArrowUpIcon className="size-4" />;

  return (
    <RefreshIcon
      className="size-4"
      refreshing={status === "checking" && isCheckAnimating === true}
      onAnimationIteration={onCheckAnimationIteration}
    />
  );
}
