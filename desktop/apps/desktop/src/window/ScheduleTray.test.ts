// oxlint-disable effecttsgo/node-builtin-import -- Exercises the marker with a real isolated profile and native events.
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as Electron from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { attachScheduleTray } from "./ScheduleTray.ts";

function createHost() {
  return {
    app: Object.assign(new NodeEvents.EventEmitter(), {
      getPath: vi.fn(),
      isPackaged: true,
      getLoginItemSettings: vi.fn(() => ({ launchItems: [] as Partial<Electron.LaunchItems>[] })),
      setLoginItemSettings: vi.fn(),
      quit: vi.fn(),
    }),
    autoUpdater: new NodeEvents.EventEmitter(),
    dialog: { showErrorBox: vi.fn() },
    Menu: {
      buildFromTemplate: vi.fn((items: Electron.MenuItemConstructorOptions[]) =>
        Object.assign(new NodeEvents.EventEmitter(), {
          getMenuItemById: (id: string) => items.find((item) => item.id === id),
        }),
      ),
    },
    Tray: vi.fn(
      class extends NodeEvents.EventEmitter {
        setToolTip = vi.fn();
        setContextMenu = vi.fn();
        destroy = vi.fn();
        isDestroyed = vi.fn(() => false);
      },
    ),
  };
}

let host: ReturnType<typeof createHost>;

function fixture(quitting = false) {
  const window = Object.assign(new NodeEvents.EventEmitter(), {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: vi.fn(),
    hide: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  });
  attachScheduleTray(
    window as unknown as Electron.BrowserWindow,
    "icon.ico",
    () => quitting,
    host as unknown as typeof Electron,
  );
  const tray = host.Tray.mock.instances.at(-1)!;
  const items = host.Menu.buildFromTemplate.mock.calls.at(-1)![0];
  const item = (label: string) => items.find((entry) => entry.label === label)!;
  const click = (label: string) => {
    const entry = item(label);
    if (entry.type === "checkbox") entry.checked = !entry.checked;
    entry.click!(entry as unknown as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
  };
  const close = () => {
    const preventDefault = vi.fn();
    window.emit("close", { preventDefault });
    return preventDefault.mock.calls.length;
  };
  return { window, tray, item, click, close };
}

describe("Windows scheduled task tray", () => {
  let profile: string;
  beforeEach(() => {
    host = createHost();
    profile = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "schedule-tray-"));
    host.app.getPath.mockReturnValue(profile);
  });
  afterEach(() => {
    host.app.removeAllListeners();
    host.autoUpdater.removeAllListeners();
    vi.clearAllMocks();
    NodeFS.rmSync(NodePath.join(profile, "keep-running-on-close"), { force: true });
    NodeFS.rmdirSync(profile);
  });

  it("leaves both options off until selected, restores hidden windows and persists opt-in", () => {
    const first = fixture();
    expect(first.close()).toBe(0);
    expect(first.item("Start on Windows sign-in").checked).toBe(false);
    first.click("Keep running on close");
    expect(first.close()).toBe(1);
    expect(first.window.hide).toHaveBeenCalledOnce();
    first.tray.emit("click");
    expect(first.window.restore).toHaveBeenCalledOnce();
    expect(first.window.show).toHaveBeenCalledOnce();
    expect(first.window.focus).toHaveBeenCalledOnce();
    first.window.emit("closed");
    expect(first.tray.destroy).toHaveBeenCalledOnce();
    expect(host.app.listenerCount("before-quit")).toBe(0);
    expect(host.autoUpdater.listenerCount("before-quit-for-update")).toBe(0);

    const second = fixture();
    expect(second.close()).toBe(1);
    second.click("Keep running on close");
    expect(second.close()).toBe(0);
    expect(host.app.setLoginItemSettings).not.toHaveBeenCalled();
    expect(fixture().close()).toBe(0);
  });

  it.each(["quit", "app", "update", "logoff", "shutdown", "missing tray"])(
    "allows the window to close during %s",
    (cause) => {
      const { window, tray, click, close } = fixture(cause === "quit");
      click("Keep running on close");
      if (cause === "app") {
        click("Quit Stratacode");
        expect(host.app.quit).toHaveBeenCalledOnce();
        host.app.emit("before-quit");
      }
      if (cause === "update") host.autoUpdater.emit("before-quit-for-update");
      if (cause === "logoff") window.emit("query-session-end");
      if (cause === "shutdown") window.emit("session-end");
      if (cause === "missing tray") tray.isDestroyed.mockReturnValue(true);
      expect(close()).toBe(0);
      expect(window.hide).not.toHaveBeenCalled();
    },
  );

  it("keeps normal close behavior after a failed save", () => {
    host.app.getPath.mockReturnValue(NodePath.join(profile, "missing"));
    const { click, item, close } = fixture();
    click("Keep running on close");
    expect(item("Keep running on close").checked).toBe(false);
    expect(host.dialog.showErrorBox).toHaveBeenCalledOnce();
    expect(close()).toBe(0);
  });

  it("does not trap an opted-in window when Windows cannot create its tray menu", () => {
    const first = fixture();
    first.click("Keep running on close");
    first.window.emit("closed");
    host.Menu.buildFromTemplate.mockImplementationOnce(() => {
      throw new Error("Menu unavailable");
    });
    const second = fixture();
    expect(second.tray.destroy).toHaveBeenCalledOnce();
    expect(second.close()).toBe(0);
    expect(second.window.hide).not.toHaveBeenCalled();
    expect(host.dialog.showErrorBox).toHaveBeenCalledOnce();
  });

  it("keeps background hosting available if Windows startup preferences cannot be read", () => {
    host.app.getLoginItemSettings.mockImplementationOnce(() => {
      throw new Error("Startup policy unavailable");
    });
    const { item, click, close } = fixture();
    expect(item("Start on Windows sign-in").enabled).toBe(false);
    click("Keep running on close");
    expect(close()).toBe(1);
    expect(host.app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it("checks Windows startup policy after explicit opt-in and reports a rejected change", () => {
    const { click, item } = fixture();
    const label = "Start on Windows sign-in";
    click(label);
    expect(host.app.setLoginItemSettings).toHaveBeenCalledWith({
      name: "dev.rique.stratacode",
      enabled: true,
      openAtLogin: true,
    });
    expect(item(label).checked).toBe(false);
    expect(host.dialog.showErrorBox).toHaveBeenCalledOnce();
    host.app.getLoginItemSettings.mockReturnValueOnce({
      launchItems: [{ name: "dev.rique.stratacode", scope: "user", enabled: true }],
    });
    click(label);
    expect(item(label).checked).toBe(true);
    click(label);
    expect(item(label).checked).toBe(false);
    expect(host.app.setLoginItemSettings).toHaveBeenLastCalledWith({
      name: "dev.rique.stratacode",
      enabled: false,
      openAtLogin: false,
    });
  });
});
