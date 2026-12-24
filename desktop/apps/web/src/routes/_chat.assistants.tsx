import { createFileRoute } from "@tanstack/react-router";
import { assistantSites, type AssistantSite } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ExternalLinkIcon, HouseIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { SidebarInset } from "~/components/ui/sidebar";
import { Button } from "~/components/ui/button";
import dotLogo from "~/components/mcp/logos/chatgpt.png";
import duetLogo from "~/components/mcp/logos/claude.png";
import grokLogo from "~/components/mcp/logos/grokbot.png";
import { isElectron } from "~/env";
import { readLocalApi } from "~/localApi";

export const Route = createFileRoute("/_chat/assistants")({ component: AssistantsPage });
const logos = { dot: dotLogo, duet: duetLogo, grok: grokLogo, bot: grokLogo };
type Tab = keyof typeof logos;
type Guest = HTMLElementTagNameMap["webview"] & {
  reload(): void;
  canGoBack(): boolean;
  goBack(): void;
  getURL(): string;
  loadURL(url: string): Promise<void>;
};

function AssistantsPage() {
  const [active, setActive] = useState<Tab>("dot");
  const [visited, setVisited] = useState<Tab[]>(["dot"]);
  const gt = useGT();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="text-sm font-medium">{gt`Assistants`}</h1>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 flex-col">
        <nav
          aria-label={gt`Assistant services`}
          className="flex shrink-0 gap-1 overflow-x-auto border-b px-4 py-2"
        >
          {[
            ...assistantSites.slice(0, 2),
            { id: "bot", name: "Grok Bot" } as const,
            ...assistantSites.slice(2),
          ].map(({ id, name }) => (
            <button
              key={id}
              type="button"
              aria-pressed={active === id}
              className="inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent aria-pressed:bg-muted aria-pressed:text-foreground"
              onClick={() => {
                setActive(id);
                setVisited((prev) => (prev.includes(id) ? prev : [...prev, id]));
              }}
            >
              <img alt="" src={logos[id]} className="size-4 rounded-sm" />
              {name}
            </button>
          ))}
        </nav>
        {assistantSites.map(
          (site) =>
            visited.includes(site.id) && (
              <section
                key={site.id}
                aria-label={site.name}
                hidden={active !== site.id}
                className="min-h-0 flex-1"
              >
                <AssistantBrowser site={site} />
              </section>
            ),
        )}
        <section hidden={active !== "bot"} className="min-h-0 flex-1 overflow-auto">
          <GrokBot />
        </section>
      </div>
    </SidebarInset>
  );
}

function OpenLink({ url }: { url: string }) {
  const gt = useGT();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          const api = readLocalApi();
          if (api) void api.shell.openExternal(url).catch(() => setFailed(true));
          else window.open(url, "_blank", "noopener,noreferrer");
        }}
      >
        <ExternalLinkIcon />
        {gt`Open in browser`}
      </Button>
      {failed && (
        <a className="underline" href={url} target="_blank" rel="noreferrer">{gt`Visit site`}</a>
      )}
    </>
  );
}

function AssistantBrowser({ site }: { site: AssistantSite }) {
  const [attempt, setAttempt] = useState(0);
  return <AssistantTab key={attempt} site={site} reset={() => setAttempt((x) => x + 1)} />;
}

function AssistantTab({ site, reset }: { site: AssistantSite; reset: () => void }) {
  const gt = useGT();
  const container = useRef<HTMLDivElement>(null);
  const guest = useRef<Guest | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [host, setHost] = useState(new URL(site.url).hostname);
  const [back, setBack] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize this tab's native guest and event listeners with its mounted container.
  useEffect(() => {
    const root = container.current;
    if (!root || !isElectron) return;
    const view = document.createElement("webview") as Guest;
    view.partition = site.partition;
    view.src = site.url;
    view.style.cssText = "display:flex;width:100%;height:100%";
    guest.current = view;
    const refresh = () => {
      setHost(URL.parse(view.getURL())?.hostname ?? "");
      setBack(view.canGoBack());
    };
    view.addEventListener("did-start-loading", () => setState("loading"));
    view.addEventListener("did-navigate", refresh);
    view.addEventListener("did-navigate-in-page", refresh);
    view.addEventListener("did-stop-loading", () => {
      refresh();
      setState((prev) => (prev === "failed" ? prev : "ready"));
    });
    view.addEventListener("did-fail-load", (event) => {
      const result = event as Event & { errorCode: number; isMainFrame: boolean };
      if (result.isMainFrame && result.errorCode !== -3) setState("failed");
    });
    view.addEventListener("render-process-gone", () => setState("failed"));
    root.append(view);
    return () => {
      guest.current = null;
      view.remove();
    };
  }, [site]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-b px-4 py-1 text-xs text-muted-foreground">
        {isElectron && (
          <>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              disabled={!back || state !== "ready"}
              aria-label={gt`Back`}
              onClick={() => guest.current?.goBack()}
            >
              <ArrowLeftIcon />
            </Button>
            <Button size="icon-sm" variant="ghost-muted" aria-label={gt`Home`} onClick={reset}>
              <HouseIcon />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Reload`}
              onClick={() => (state === "ready" ? guest.current?.reload() : reset())}
            >
              <RefreshCwIcon className={state === "loading" ? "animate-spin" : ""} />
            </Button>
          </>
        )}
        <span className="min-w-0 flex-1 truncate">{host}</span>
        <OpenLink url={site.url} />
      </div>
      {(!isElectron || state === "failed") && (
        <div
          role="status"
          className="mx-auto my-14 max-w-sm px-4 text-center text-sm text-muted-foreground"
        >
          {isElectron
            ? gt`This service couldn’t load here. Try reloading or open it in your browser.`
            : gt`Open this service in your browser or use the desktop app for in-window access.`}
        </div>
      )}
      <div ref={container} hidden={state === "failed"} className="min-h-0 flex-1" />
    </div>
  );
}

function GrokBot() {
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-14">
      <img alt="" src={grokLogo} className="size-10 rounded-xl" />
      <h2 className="text-xl font-medium">
        <T>Grok Bot</T>
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        <T>
          Open a draft in the installed Grok Bot app. Start with an empty composer there, then
          review and send. Grok web is a separate chat.
        </T>
      </p>
      <textarea
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          setStatus("");
        }}
        maxLength={1000}
        rows={6}
        aria-label={gt`Grok Bot draft`}
        placeholder={gt`What should Grok Bot do?`}
        className="resize-y rounded-xl border bg-muted/40 p-4 text-sm focus-visible:outline-ring"
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs tabular-nums text-muted-foreground">
          {draft.length} / 1000
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={!draft.trim()}
          onClick={() =>
            void navigator.clipboard.writeText(draft).then(
              () => setStatus(gt`Copied`),
              () => setStatus(gt`Select the text and copy it manually.`),
            )
          }
        >{gt`Copy draft`}</Button>
        <Button
          size="sm"
          disabled={!draft.trim()}
          onClick={() => {
            const url =
              "grokbot://app/v1/prompt?" +
              new URLSearchParams({ text: draft.trim() }).toString().replaceAll("+", "%20");
            const api = readLocalApi();
            if (!api) {
              window.location.href = url;
              return;
            }
            void api.shell.openExternal(url).then(
              () =>
                setStatus(
                  gt`If the app didn’t fill in your draft, copy it here and paste it there.`,
                ),
              () => setStatus(gt`Couldn’t open Grok Bot. Check that the desktop app is installed.`),
            );
          }}
        >
          <ExternalLinkIcon />
          {gt`Open Grok Bot`}
        </Button>
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {status}
      </p>
    </div>
  );
}
