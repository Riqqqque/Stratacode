import { EventEmitter } from "node:events";
import { assistantSites } from "@t3tools/contracts";
import * as Electron from "electron";
import { describe, expect, it, vi } from "vite-plus/test";
import { guardAssistant, prepareAssistant } from "./AssistantGuest.ts";

vi.mock("electron", () => ({
  session: { fromPartition: vi.fn() },
}));

function simulatedGuest(url: string, session: Electron.Session) {
  const events = new EventEmitter();
  const setHandler = vi.fn<Electron.WebContents["setWindowOpenHandler"]>();
  const contents = Object.assign(events, {
    getURL: () => url,
    session,
    setWindowOpenHandler: setHandler,
  }) as unknown as Electron.WebContents;
  return {
    events,
    contents,
    open(destination: string) {
      const handler = setHandler.mock.lastCall?.[0];
      if (!handler) throw new Error("Missing window guard");
      return handler({ url: destination } as Electron.HandlerDetails);
    },
    click: () => events.emit("before-mouse-event", {}, { type: "mouseUp", button: "left" }),
  };
}

describe("Assistant sign-in windows", () => {
  for (const site of assistantSites) {
    it(`keeps ${site.name} sign-in in the isolated guest session`, () => {
      const session = Object.assign(new EventEmitter(), {
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
      }) as unknown as Electron.Session;
      const main = simulatedGuest(site.url, session);
      expect(guardAssistant(main.contents)).toBe(false);
      vi.mocked(Electron.session.fromPartition).mockReturnValue(session);
      const prefs: Electron.WebPreferences = { preload: "host-preload.js", nodeIntegration: true };
      prepareAssistant(site, prefs);
      expect(Electron.session.fromPartition).toHaveBeenCalledWith(site.partition);
      expect(prefs.preload).toBeUndefined();
      expect(prefs).toMatchObject({
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      });
      expect(guardAssistant(main.contents)).toBe(true);
      const login = "https://accounts.google.com/signin";
      expect(main.open(login).action).toBe("deny");
      main.click();
      const bootstrap = main.open("about:blank");
      expect(bootstrap.action).toBe("allow");
      expect(bootstrap.overrideBrowserWindowOptions?.webPreferences).toEqual(prefs);
      expect(main.open(login).action).toBe("deny");
      main.events.emit("before-input-event", {}, { type: "keyDown", key: "Enter" });
      expect(main.open(login).action).toBe("allow");

      const child = simulatedGuest("about:blank", session);
      main.events.emit("did-create-window", { webContents: child.contents });
      for (const event of ["will-navigate", "will-redirect"]) {
        const preventDefault = vi.fn();
        child.events.emit(event, { preventDefault }, login);
        child.events.emit(event, { preventDefault }, site.url);
        expect(preventDefault).not.toHaveBeenCalled();
        child.events.emit(event, { preventDefault }, "https://accounts.google.com.example.org");
        expect(preventDefault).toHaveBeenCalledTimes(1);
      }
      child.click();
      expect(child.open(login).action).toBe("deny");
      const destroy = vi.fn();
      main.events.emit("did-create-window", { webContents: { session: {} }, destroy });
      expect(destroy).toHaveBeenCalledOnce();
      for (const target of [
        "about:srcdoc",
        "https://example.org",
        "http://accounts.google.com",
        "file:///sample",
      ]) {
        main.click();
        expect(main.open(target).action).toBe("deny");
      }
      main.click();
      main.events.emit("did-navigate");
      expect(main.open(login).action).toBe("deny");
      const clock = vi.spyOn(performance, "now");
      try {
        clock.mockReturnValue(1000);
        main.click();
        clock.mockReturnValue(6001);
        expect(main.open(login).action).toBe("deny");
      } finally {
        clock.mockRestore();
      }
    });
  }
});
