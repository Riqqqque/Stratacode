import { createFileRoute } from "@tanstack/react-router";
import { assistantSites, type AssistantSite } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ExternalLinkIcon, HouseIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { SidebarInset } from "~/components/ui/sidebar";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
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

type SiteId = AssistantSite["id"];
const preferenceKey = (id: SiteId) => "stratacode.assistants.browser." + id;
function browserChoices() {
  try {
    return new Set(
      assistantSites
        .filter(({ id }) => localStorage.getItem(preferenceKey(id)) === "1")
        .map(({ id }) => id),
    );
  } catch {
    return new Set<SiteId>();
  }
}

export function AssistantsPage() {
  const [preferred, setPreferred] = useState(browserChoices);
  const [temporary, setTemporary] = useState(false);
  const [launches, setLaunches] = useState<
    Partial<Record<SiteId, "opening" | "opened" | "failed">>
  >({});
  const pending = useRef(new Set<SiteId>());
  async function openBrowser({ id, url }: AssistantSite) {
    if (pending.current.has(id)) return;
    pending.current.add(id);
    setLaunches((prev) => ({ ...prev, [id]: "opening" }));
    try {
      const api = readLocalApi();
      if (!api) throw new Error("Browser unavailable");
      await api.shell.openExternal(url);
      setLaunches((prev) => ({ ...prev, [id]: "opened" }));
    } catch {
      setLaunches((prev) => ({ ...prev, [id]: "failed" }));
    } finally {
      pending.current.delete(id);
    }
  }
  function setBrowserChoice(id: SiteId, enabled: boolean) {
    const choices = new Set(preferred);
    if (enabled) choices.add(id);
    else choices.delete(id);
    setPreferred(choices);
    try {
      if (enabled) localStorage.setItem(preferenceKey(id), "1");
      else localStorage.removeItem(preferenceKey(id));
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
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
                const site = assistantSites.find((s) => s.id === id);
                if (site && preferred.has(site.id)) void openBrowser(site);
                setVisited((prev) => (prev.includes(id) ? prev : [...prev, id]));
              }}
            >
              <img alt="" src={logos[id]} className="size-4 rounded-sm" />
              {name}
              {id !== "bot" && preferred.has(id) && (
                <ExternalLinkIcon className="size-3.5" aria-label={gt`Opens in browser`} />
              )}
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
                <AssistantBrowser
                  site={site}
                  preferred={preferred.has(site.id)}
                  temporary={temporary}
                  launch={launches[site.id]}
                  onPreference={(enabled) => setBrowserChoice(site.id, enabled)}
                  open={() => void openBrowser(site)}
                />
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

function AssistantBrowser({
  site,
  preferred,
  temporary,
  launch,
  onPreference,
  open,
}: {
  site: AssistantSite;
  preferred: boolean;
  temporary: boolean;
  launch: "opening" | "opened" | "failed" | undefined;
  onPreference: (enabled: boolean) => void;
  open: () => void;
}) {
  const gt = useGT();
  const [attempt, setAttempt] = useState(0);
  // Keep an already mounted guest alive so a preference change cannot lose an unfinished draft.
  const [embedded, setEmbedded] = useState(isElectron && !preferred);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2 text-xs text-muted-foreground">
        <Button size="sm" onClick={open} disabled={launch === "opening"}>
          <ExternalLinkIcon />
          {launch === "opening" ? gt`Opening…` : gt`Continue in browser`}
        </Button>
        <label className="inline-flex cursor-pointer items-center gap-2">
          <Checkbox
            checked={preferred}
            onCheckedChange={(enabled) => {
              onPreference(enabled);
              if (!enabled && isElectron) setEmbedded(true);
            }}
          />
          {gt`Use browser when I select ${{ name: site.name }}`}
        </label>
        <details className="text-xs">
          <summary className="cursor-pointer hover:text-foreground">{gt`Sign-in help`}</summary>
          <p className="mt-2 max-w-xl leading-relaxed">{gt`If Google sign-in is blocked, continue in your default browser with Bitwarden or your other saved logins. Stay there to chat. To use this tab, sign in here separately using a method the service supports.`}</p>
        </details>
        <p className="basis-full leading-relaxed">{gt`Use your browser’s saved logins and password manager. Browser sign-in stays in the browser.`}</p>
        {temporary && (
          <span role="status">{gt`This preference only lasts until you leave Assistants.`}</span>
        )}
        {launch === "failed" && (
          <div role="alert" className="basis-full">
            {gt`Couldn’t open your browser. Copy this address into a new tab.`}{" "}
            <code className="select-all break-all">{site.url}</code>
          </div>
        )}
        {launch === "opened" && (
          <span role="status">{gt`Browser requested. Continue there to sign in or chat.`}</span>
        )}
      </div>
      {embedded ? (
        <AssistantTab key={attempt} site={site} reset={() => setAttempt((x) => x + 1)} />
      ) : (
        <div className="mx-auto flex max-w-md flex-col items-center gap-3 overflow-auto px-6 py-12 text-center">
          <img alt="" src={logos[site.id]} className="size-10 rounded-xl" />
          <h2 className="text-lg font-medium">{site.name}</h2>
          <p className="text-sm text-muted-foreground">{new URL(site.url).hostname}</p>
          {isElectron ? (
            <Button
              variant="outline"
              onClick={() => setEmbedded(true)}
            >{gt`Open here this time`}</Button>
          ) : (
            <a
              target="_blank"
              rel="noopener noreferrer"
              href={site.url}
              className="text-sm underline"
            >{gt`Open in a new tab`}</a>
          )}
        </div>
      )}
    </div>
  );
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
    view.setAttribute("allowpopups", "");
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
      </div>
      {(!isElectron || state === "failed") && (
        <div
          role="status"
          className="mx-auto my-14 max-w-sm px-4 text-center text-sm text-muted-foreground"
        >
          {isElectron
            ? gt`This service couldn’t load here. Try Reload or choose Continue in browser to use your saved logins.`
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
          Sign in to the installed Grok Bot app and start with an empty composer. Open your draft
          there, then review and send it yourself. For browser sign-in, select Grok web. Its chats
          are separate.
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
            void Promise.resolve()
              .then(() => navigator.clipboard.writeText(draft))
              .then(
                () => setStatus(gt`Copied`),
                () => setStatus(gt`Select the text and copy it manually.`),
              )
          }
        >{gt`Copy draft`}</Button>
        {!isElectron && (
          <span className="text-xs text-muted-foreground">{gt`Open Grok Bot from Stratacode desktop, or copy this draft.`}</span>
        )}
        <Button
          size="sm"
          disabled={!draft.trim() || !isElectron}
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
