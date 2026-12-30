import {
  AuthSettingsWriteScope,
  openRouterChatEnabled,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useEnvironmentsWithScope } from "../../state/session";
import { OpenRouterMeter } from "./OpenRouterMeter";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { environmentIdsKey, refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, Clock3Icon, GaugeIcon } from "lucide-react";
import { memo, useEffect, useEffectEvent, type ReactNode } from "react";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { useSidebarForecasts } from "../usage/useSidebarForecasts";
import {
  compactLimitTime,
  forecastLabel,
  subscriptionForecast,
} from "../usage/subscriptionForecast";
import { sidebarPlans, sidebarWindow, type SidebarPlan } from "./SidebarPlanUsage.logic";

function PlanRow({
  plan,
  now,
  showUsed,
  onOpen,
}: {
  plan: SidebarPlan;
  now: number;
  showUsed: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const stale = now - Date.parse(plan.checkedAt) > 15 * 60_000;
  const title = plan.title || gt`Usage limits`;
  const unit = showUsed
    ? gt({ context: "consumed usage" })`Used`
    : gt({ context: "remaining usage" })`Left`;
  const rows = plan.windows.map((window) => {
    const value = sidebarWindow(window, now, showUsed);
    const reset =
      value && window.resetsAt
        ? [
            formatResetsIn(window, now, m),
            formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m),
          ].join(" · ")
        : null;
    const forecast = subscriptionForecast(window, plan.checkedAt, now);
    return { window, value, reset, forecast, estimate: forecastLabel(forecast, now, m) };
  });
  const [showForecasts] = useSidebarForecasts();
  const checked = new Date(plan.checkedAt).toLocaleString(undefined, {
    dateStyle: "short",
    timeStyle: "short",
  });
  return (
    <SharedTooltipTrigger
      side="right"
      align="end"
      label={
        <span className="flex max-w-72 flex-col gap-1 text-xs">
          <span className="font-medium">
            {title} · {unit}
          </span>
          {rows.map(({ window, value, reset, estimate }) => (
            <span key={window.id}>
              {window.label} · {value ? value.percent + "%" : gt`Refresh limits`}
              {reset ? " · " + reset : ""}
              {estimate && value ? <span className="block opacity-80">{estimate}</span> : null}
            </span>
          ))}
          {rows.some(({ forecast }) => forecast?.kind === "earlyLimit") ? (
            <span className="opacity-80">{gt`Estimated time until you run out at your average pace since the last reset. Slowing down extends it.`}</span>
          ) : null}
          <span className="opacity-75">
            {gt`Usage limits`} · {checked}
          </span>
        </span>
      }
      render={
        <button
          type="button"
          data-testid="sidebar-plan"
          onClick={onOpen}
          className="group/plan flex w-full min-w-0 flex-col gap-1.5 rounded-xl px-2.5 py-2 text-left transition-colors duration-150 hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex w-full min-w-0 items-center gap-1.5">
            <span className="truncate text-xs font-medium text-sidebar-foreground">{title}</span>
            {stale ? (
              <span className="flex shrink-0 items-center gap-1 text-3xs text-warning">
                <Clock3Icon aria-hidden className="size-3" />
                {new Date(plan.checkedAt).toLocaleTimeString(undefined, {
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </span>
            ) : null}
            <span className="ms-auto shrink-0 text-2xs text-muted-foreground">{unit}</span>
            <ChevronRightIcon
              aria-hidden
              className="size-3 shrink-0 text-muted-foreground transition-transform group-hover/plan:translate-x-0.5 motion-reduce:transition-none"
            />
          </span>
          {rows.map(({ window, value, forecast, estimate }) => (
            <span
              key={window.id}
              className="grid w-full grid-cols-[minmax(0,1fr)_minmax(2rem,1.35fr)_2.25rem] items-center gap-2 text-2xs leading-4 tabular-nums"
            >
              <span className="truncate text-muted-foreground">{window.label}</span>
              <span className="flex min-w-0 items-center gap-1.5">
                {showForecasts && forecast?.kind === "earlyLimit" ? (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-3xs text-warning"
                    aria-label={estimate ?? undefined}
                  >
                    <Clock3Icon className="size-3" aria-hidden />
                    {compactLimitTime(forecast.at - now, m)}
                  </span>
                ) : null}
                <span
                  aria-hidden
                  className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-sidebar-foreground/10"
                >
                  {value ? (
                    <span
                      style={{ width: value.percent + "%" }}
                      className={cn(
                        "block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none",
                        stale
                          ? "bg-muted-foreground"
                          : value.remaining <= 10
                            ? "bg-destructive"
                            : value.remaining <= 20
                              ? "bg-warning"
                              : "bg-success",
                      )}
                    />
                  ) : null}
                </span>
              </span>
              <span className="text-end font-medium">{value ? value.percent + "%" : "…"}</span>
            </span>
          ))}
        </button>
      }
    />
  );
}

function ConnectedPlanUsage() {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const minute = useNowMinute();
  const now = Date.parse(minute + ":00Z");
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const connectedKey = environmentIdsKey(
    [...presentations].flatMap(([id, p]) =>
      p.connection.phase === "connected" && p.serverConfig ? [id] : [],
    ),
  );
  const refresh = useEffectEvent(() => {
    if (document.visibilityState !== "visible") return;
    for (const [environmentId, p] of presentations) {
      if (p.connection.phase !== "connected" || !p.serverConfig) continue;
      // Share Usage's five-minute cooldown and in-flight request. A failed read leaves the timestamp intact.
      void refreshUsageLimits(
        environmentId,
        () => refreshProviders({ environmentId, input: { limitsOnly: true, fresh: false } }),
        true,
      ).catch(() => undefined);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pull quota snapshots on reconnect and foreground ticks
  useEffect(() => {
    if (!connectedKey) return;
    refresh();
    const onVisibility = () => refresh();
    document.addEventListener("visibilitychange", onVisibility);
    const unsubscribe = minuteTick.subscribe(onVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [connectedKey]);
  const { plans, needsAccess, failed } = sidebarPlans(presentations, now);
  const accounts = [...presentations].flatMap(([environmentId, p]) =>
    p.connection.phase !== "connected" || !p.serverConfig
      ? []
      : Object.entries(p.serverConfig.settings.textGenerators ?? {}).flatMap(([id, config]) =>
          openRouterChatEnabled(config) && config.apiKey
            ? [{ environmentId, id: id as ProviderInstanceId, host: p.entry.target.label }]
            : [],
        ),
  );
  const permitted = useEnvironmentsWithScope(accounts, AuthSettingsWriteScope);
  const visible = accounts.filter((a) => permitted.has(a.environmentId));
  const open = () => {
    if (isMobile) setOpenMobile(false);
    saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
    void navigate({ to: "/usage" });
  };
  return (
    <PlanList
      spending={
        visible.length
          ? visible.map(({ environmentId, id, host }, index) => (
              <OpenRouterMeter
                key={JSON.stringify([environmentId, id])}
                environmentId={environmentId}
                id={id}
                account={visible.length > 1 ? host + " · " + id : undefined}
                title={visible.length > 1 ? "OpenRouter · " + (index + 1) : "OpenRouter"}
              />
            ))
          : null
      }
      plans={plans}
      needsAccess={needsAccess}
      failed={failed}
      now={now}
      showUsed={showUsed}
      open={open}
    />
  );
}

export function PlanList({
  spending,
  plans,
  needsAccess,
  failed,
  now,
  showUsed,
  open,
}: ReturnType<typeof sidebarPlans> & {
  spending?: ReactNode;
  now: number;
  showUsed: boolean;
  open: () => void;
}) {
  const gt = useGT();
  if (!spending && !plans.length && !needsAccess && !failed) return null;
  return (
    <section
      aria-label={gt`Usage limits`}
      data-testid="sidebar-plans"
      className="max-h-[min(30dvh,19rem)] min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl bg-sidebar-foreground/[0.045] [scrollbar-width:thin]"
    >
      {plans.map((plan) => (
        <PlanRow key={plan.key} plan={plan} now={now} showUsed={showUsed} onOpen={open} />
      ))}
      {spending}
      {needsAccess || failed ? (
        <button
          type="button"
          className="flex w-full items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs text-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
          onClick={open}
        >
          <GaugeIcon className="size-3.5" aria-hidden />
          {needsAccess ? gt`Usage access` : gt`Could not read limits.`}
          <ChevronRightIcon aria-hidden className="ms-auto size-3" />
        </button>
      ) : null}
    </section>
  );
}

export const SidebarPlanUsage = memo(function SidebarPlanUsage() {
  const [hidden] = useHiddenNavigationEntries();
  return hidden.includes("usage") ? null : <ConnectedPlanUsage />;
});
