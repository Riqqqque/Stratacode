import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { minuteTick } from "@t3tools/client-runtime/clock";
import type { EnvironmentId, ProviderInstanceId, OpenRouterSpending } from "@t3tools/contracts";
import { ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";
import { openRouterSpendingAtom } from "../../textGenerators";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { OpenRouterIcon } from "../Icons";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const small = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 4,
});

export function spendingAmount(value: number): string {
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < 0.0001) return value < 0 ? "> −$0.0001" : "< $0.0001";
  return (magnitude < 1 ? small : usd).format(value);
}

interface AccountLabel {
  title: string;
  account?: string | undefined;
}

export function OpenRouterMeter({
  environmentId,
  id,
  ...label
}: AccountLabel & {
  environmentId: EnvironmentId;
  id: ProviderInstanceId;
}) {
  const atom = openRouterSpendingAtom(JSON.stringify([environmentId, id]));
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const refreshVisible = useEffectEvent(() => {
    if (!result.waiting && document.visibilityState === "visible") refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to foreground changes and the shared minute clock
  useEffect(() => {
    const tick = () => refreshVisible();
    const unsubscribe = minuteTick.subscribe(tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return (
    <SpendingView
      {...label}
      spending={result._tag === "Success" ? result.value : undefined}
      busy={result.waiting || result._tag === "Initial"}
      refresh={refresh}
    />
  );
}

export function SpendingView({
  title,
  account,
  spending,
  busy,
  refresh,
}: AccountLabel & {
  spending: OpenRouterSpending | undefined;
  busy: boolean;
  refresh: () => void;
}) {
  const gt = useGT();
  const balance = spending?.balance;
  const spent = spending?.today ?? spending?.keySpent ?? spending?.accountSpent;
  const spentLabel =
    spending?.today !== undefined
      ? gt`Key spent today`
      : spending?.keySpent !== undefined
        ? gt`Key total`
        : gt`Account spent`;
  const row = (name: string, value: number | undefined) =>
    value === undefined ? null : (
      <div className="flex items-baseline justify-between gap-2">
        <dt className="text-muted-foreground">{name}</dt>
        <dd className="font-medium tabular-nums">{spendingAmount(value)}</dd>
      </div>
    );
  return (
    <Popover>
      <PopoverTrigger
        data-testid="openrouter-meter"
        render={
          <button
            type="button"
            className="group flex w-full min-w-0 flex-col gap-1 rounded-xl px-2.5 py-2 text-left text-xs transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <span className="flex w-full items-center gap-1.5">
          <span className="truncate font-medium">{title}</span>
          <span className="ms-auto shrink-0 font-medium tabular-nums">
            {balance !== undefined
              ? gt`${{ amount: spendingAmount(balance) }} left`
              : busy
                ? gt`Checking…`
                : spending
                  ? gt`Key usage`
                  : gt`Unavailable`}
          </span>
          <ChevronRightIcon
            aria-hidden
            className="size-3 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          />
        </span>
        {spent !== undefined ? (
          <span className="flex w-full justify-between gap-1 text-2xs text-muted-foreground">
            <span>{spentLabel}</span>
            <span className="tabular-nums">{spendingAmount(spent)}</span>
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup width="md" side="right" align="end" sideOffset={8}>
        <div
          className="flex max-h-[70dvh] flex-col gap-3 overflow-y-auto text-xs"
          data-testid="openrouter-spending"
        >
          <div className="flex items-center gap-2">
            <OpenRouterIcon aria-hidden className="size-4" />
            <PopoverTitle>{title}</PopoverTitle>
            <button
              type="button"
              disabled={busy}
              aria-label={gt`Refresh spending`}
              onClick={refresh}
              className="ms-auto flex h-7 items-center gap-1.5 px-2 rounded-md hover:bg-accent disabled:opacity-50"
            >
              <RefreshCwIcon
                aria-hidden
                className={busy ? "size-3.5 motion-safe:animate-spin" : "size-3.5"}
              />
              <span>{gt`Refresh`}</span>
            </button>
          </div>
          {account ? <p className="break-all text-muted-foreground">{account}</p> : null}
          {!spending ? (
            <p>
              {busy
                ? gt`Checking OpenRouter…`
                : gt`Could not read spending. Refresh or check your key in Settings → Providers.`}
            </p>
          ) : (
            <>
              <dl className="space-y-1.5">
                {balance === undefined ? (
                  <div className="text-muted-foreground">{gt`Account balance unavailable for this key.`}</div>
                ) : (
                  row(gt`Account balance`, balance)
                )}
                {row(gt`Account spent · all keys`, spending.accountSpent)}
              </dl>
              <div className="space-y-2 border-t pt-3">
                <p className="font-medium">{gt`This key · all apps`}</p>
                <dl className="space-y-1.5">
                  {row(gt`Today`, spending.today)}
                  {row(gt`This week`, spending.week)}
                  {row(gt`This month`, spending.month)}
                  {row(gt`All time`, spending.keySpent)}
                  {row(gt`Key limit remaining`, spending.keyRemaining)}
                  {spending.budgetRemaining !== spending.keyRemaining
                    ? row(gt`Budget remaining`, spending.budgetRemaining)
                    : null}
                </dl>
                {spending.keySpent === undefined && spending.today === undefined ? (
                  <p className="text-muted-foreground">{gt`Key spending unavailable.`}</p>
                ) : null}
              </div>
              <p className="border-t pt-2 text-2xs text-muted-foreground">{gt`USD · UTC periods · Checked ${{ time: new Date(spending.checkedAt).toLocaleTimeString() }}`}</p>
            </>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
