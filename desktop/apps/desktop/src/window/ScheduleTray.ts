// oxlint-disable effecttsgo/node-builtin-import -- Native menu callbacks need a synchronous, exclusive marker create and unlink.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Electron from "electron";

const loginItemName = "dev.rique.stratacode";

type TrayHost = Pick<typeof Electron, "app" | "autoUpdater" | "Tray" | "dialog" | "Menu">;

function startsAtLogin(host: TrayHost): boolean {
  // openAtLogin alone can stay true after startup was disabled in Task Manager.
  return host.app
    .getLoginItemSettings()
    .launchItems.some(
      (item) => item.scope === "user" && item.name === loginItemName && item.enabled,
    );
}

function installTray(
  window: Electron.BrowserWindow,
  tray: Electron.Tray,
  host: TrayHost,
  isQuitting: () => boolean,
): void {
  const marker = NodePath.join(host.app.getPath("userData"), "keep-running-on-close");
  let keepRunning = false;
  try {
    const entry = NodeFS.lstatSync(marker, { throwIfNoEntry: false });
    keepRunning = entry?.isFile() === true && entry.size === 0;
  } catch {
    // An unreadable preference must never prevent a normal close.
  }

  let exiting = false;
  const allowExit = () => {
    exiting = true;
  };
  const show = () => {
    if (exiting || isQuitting() || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  const menu = host.Menu.buildFromTemplate([
    { label: "Show Stratacode", click: show },
    { type: "separator" },
    {
      label: "Keep running on close",
      type: "checkbox",
      checked: keepRunning,
      click: (item) => {
        try {
          // An empty marker makes each state change one exclusive create or unlink.
          if (item.checked) NodeFS.writeFileSync(marker, "", { flag: "wx" });
          else NodeFS.unlinkSync(marker);
          keepRunning = item.checked;
        } catch {
          item.checked = keepRunning;
          host.dialog.showErrorBox(
            "Stratacode",
            "Couldn’t save the close preference. Check access to the app data folder.",
          );
        }
      },
    },
    {
      id: "start-on-login",
      label: "Start on Windows sign-in",
      type: "checkbox",
      enabled: host.app.isPackaged,
      click: (item) => {
        const requested = item.checked;
        try {
          host.app.setLoginItemSettings({
            name: loginItemName,
            openAtLogin: requested,
            enabled: requested,
          });
          item.checked = startsAtLogin(host);
          if (item.checked === requested) return;
        } catch {
          item.checked = !requested;
        }
        host.dialog.showErrorBox(
          "Stratacode",
          "Couldn’t verify the sign-in setting. Check Startup apps in Windows Settings.",
        );
      },
    },
    { type: "separator" },
    { label: "Quit Stratacode", click: () => host.app.quit() },
  ]);
  const login = menu.getMenuItemById("start-on-login");
  if (login && host.app.isPackaged) {
    const refreshLogin = () => {
      try {
        login.checked = startsAtLogin(host);
        login.enabled = true;
      } catch {
        login.enabled = false;
      }
    };
    refreshLogin();
    menu.on("menu-will-show", refreshLogin);
  }

  tray.setToolTip("Stratacode");
  tray.setContextMenu(menu);
  tray.on("click", show);
  // App and updater shutdown can reach the window before the asynchronous
  // desktop lifecycle has set the quitting flag. Windows logoff skips it entirely.
  host.app.on("before-quit", allowExit);
  host.autoUpdater.on("before-quit-for-update", allowExit);
  window.on("query-session-end", allowExit);
  window.on("session-end", allowExit);
  window.on("close", (event) => {
    if (!keepRunning || exiting || isQuitting() || tray.isDestroyed()) return;
    window.hide();
    event.preventDefault();
  });
  window.once("closed", () => {
    host.app.removeListener("before-quit", allowExit);
    host.autoUpdater.removeListener("before-quit-for-update", allowExit);
    if (!tray.isDestroyed()) tray.destroy();
  });
}

/** Attach once to the Windows main window. Never hide it without a working tray. */
export function attachScheduleTray(
  window: Electron.BrowserWindow,
  icon: string | undefined,
  isQuitting: () => boolean,
  host: TrayHost = Electron,
): void {
  if (!icon) return;
  let tray: Electron.Tray | undefined;
  try {
    tray = new host.Tray(icon);
    installTray(window, tray, host, isQuitting);
  } catch {
    tray?.destroy();
    host.dialog.showErrorBox(
      "Stratacode",
      "The system tray is unavailable. Keep this window open for scheduled tasks to run.",
    );
  }
}
