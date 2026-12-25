import { assistantSites } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { act, render } from "../../test/render";
import { AssistantsPage } from "../routes/_chat.assistants";

const open = vi.hoisted(() => vi.fn<(url: string) => Promise<void>>());
vi.mock("~/env", () => ({ isElectron: true }));
vi.mock("~/localApi", () => ({ readLocalApi: () => ({ shell: { openExternal: open } }) }));

const key = "stratacode.assistants.browser.duet";
let previous: string | null;
beforeEach(() => {
  previous = localStorage.getItem(key);
  localStorage.removeItem(key);
  open.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  if (previous === null) localStorage.removeItem(key);
  else localStorage.setItem(key, previous);
  vi.restoreAllMocks();
});

async function mount() {
  const screen = await render(<AssistantsPage />);
  return Object.assign(screen, {
    active: () => screen.container.querySelector<HTMLElement>("section:not([hidden])")!,
    async click(name: string) {
      const button = [...screen.container.querySelectorAll("button")].find(
        (b) => !b.closest("[hidden]") && b.textContent === name,
      );
      expect(button, name).toBeDefined();
      await act(async () => button!.click());
    },
  });
}

describe("Assistant destinations", () => {
  it("recovers a crashed guest, handles back and reload, and ignores canceled navigations", async () => {
    await using s = await mount();
    const guest = s.active().querySelector("webview")!;
    const reload = vi.fn(),
      goBack = vi.fn();
    Object.assign(guest, {
      reload,
      goBack,
      getURL: () => assistantSites[0].url,
      canGoBack: () => true,
    });
    const control = (label: string) =>
      s.active().querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!;
    await act(async () => {
      guest.dispatchEvent(new Event("did-stop-loading"));
      guest.dispatchEvent(
        Object.assign(new Event("did-fail-load"), { isMainFrame: true, errorCode: -3 }),
      );
    });
    await act(async () => {
      control("Back").click();
      control("Reload").click();
    });
    expect(goBack).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
    await act(async () => {
      guest.dispatchEvent(new Event("render-process-gone"));
    });
    expect(s.active().textContent).toContain("couldn’t load");
    await act(async () => control("Reload").click());
    expect(s.active().querySelector("webview")).not.toBe(guest);
    expect(s.active().querySelector("webview")?.src).toBe(assistantSites[0].url);
    expect(open).not.toHaveBeenCalled();
  });
  it("does not launch twice while waiting for the browser", async () => {
    const deferred = Promise.withResolvers<void>();
    open.mockReturnValueOnce(deferred.promise);
    await using s = await mount();
    const launch = [...s.active().querySelectorAll("button")].find(
      (b) => b.textContent === "Continue in browser",
    )!;
    await act(async () => {
      launch.click();
      launch.click();
    });
    expect(open).toHaveBeenCalledOnce();
    await act(async () => deferred.resolve());
    expect(launch.disabled).toBe(false);
  });
  it("opens the service home, never the guest's live sign-in URL", async () => {
    await using s = await mount();
    for (const site of assistantSites) {
      await s.click(site.name);
      const guest = s.active().querySelector("webview")!;
      expect(guest.partition).toBe(site.partition);
      expect(guest.hasAttribute("allowpopups")).toBe(true);
      guest.src = "https://accounts.google.com/";
      await s.click("Continue in browser");
      expect(open).toHaveBeenLastCalledWith(site.url);
      expect(s.active().textContent).toContain("Browser sign-in stays in the browser");
    }
    expect(open).toHaveBeenCalledTimes(3);
  });
  it("remembers browser preference per service, keeps drafts and only launches on user action", async () => {
    {
      await using s = await mount();
      await s.click("Claude Duet");
      const guest = s.active().querySelector("webview");
      await act(async () => s.active().querySelector<HTMLElement>('[role="checkbox"]')!.click());
      expect(s.active().querySelector("webview")).toBe(guest);
      expect(localStorage.getItem(key)).toBe("1");
    }
    await using s = await mount();
    expect(open).not.toHaveBeenCalled();
    await s.click("Claude Duet");
    expect(open).toHaveBeenCalledWith("https://claude.ai/duet");
    expect(s.active().querySelector("webview")).toBeNull();
    await s.click("Open here this time");
    expect(s.active().querySelector("webview")).not.toBeNull();
    await s.click("Dot");
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("recovers from blocked external launches without losing the guest", async () => {
    await using s = await mount();
    open.mockRejectedValueOnce(new Error("blocked"));
    await s.click("Continue in browser");
    expect(s.active().querySelector('[role="alert"]')?.textContent).toContain(
      "https://chatgpt.com/dots",
    );
    await s.click("Continue in browser");
    expect(s.active().querySelector('[role="alert"]')).toBeNull();
  });
  it("keeps a Grok Bot draft on launch failure and encodes the native handoff once", async () => {
    await using s = await mount();
    await s.click("Grok Bot");
    const draft = s.active().querySelector("textarea")!;
    await userEvent.fill(draft, "A & B?");
    open.mockRejectedValueOnce(new Error("not installed"));
    await s.click("Open Grok Bot");
    expect(open).toHaveBeenCalledWith("grokbot://app/v1/prompt?text=A%20%26%20B%3F");
    expect(draft.value).toBe("A & B?");
    expect(s.active().textContent).toContain("installed");
    await s.click("Grok web");
    await s.click("Grok Bot");
    expect(draft.value).toBe("A & B?");
    expect(open).toHaveBeenCalledTimes(1);
  });
});
