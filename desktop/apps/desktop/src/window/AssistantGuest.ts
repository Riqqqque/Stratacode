import * as Electron from "electron";
import { type AssistantSite, isAssistantDestination } from "@t3tools/contracts";

const guests = new WeakMap<Electron.Session, AssistantSite>();

function preferences(site: AssistantSite): Electron.WebPreferences {
  return {
    partition: site.partition,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    plugins: false,
  };
}

export function prepareAssistant(site: AssistantSite, prefs: Electron.WebPreferences) {
  delete prefs.preload;
  Object.assign(prefs, preferences(site));
  const session = Electron.session.fromPartition(site.partition);
  if (guests.has(session)) return;
  guests.set(session, site);
  const origin = new URL(site.url).origin;
  session.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin) =>
      requestingOrigin === origin &&
      ["clipboard-sanitized-write", "fullscreen", "media"].includes(permission),
  );
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (
      !contents ||
      contents.isDestroyed() ||
      URL.parse(contents.getURL())?.origin !== origin ||
      URL.parse(details.requestingUrl)?.origin !== origin ||
      !details.isMainFrame
    )
      return callback(false);
    if (
      permission === "media" &&
      "mediaTypes" in details &&
      details.mediaTypes?.length === 1 &&
      details.mediaTypes[0] === "audio"
    ) {
      void Electron.dialog
        .showMessageBox({
          type: "question",
          message: `Allow ${origin} to use the microphone?`,
          buttons: ["Cancel", "Allow once"],
          cancelId: 0,
          defaultId: 0,
        })
        .then(
          ({ response }) =>
            callback(
              response === 1 &&
                !contents.isDestroyed() &&
                URL.parse(contents.getURL())?.origin === origin,
            ),
          () => callback(false),
        );
      return;
    }
    callback(permission === "clipboard-sanitized-write" || permission === "fullscreen");
  });
  session.on("will-download", (event) => event.preventDefault());
}

export function guardAssistant(contents: Electron.WebContents): boolean {
  const site = guests.get(contents.session);
  if (!site) return false;
  guardNavigation(contents, site);

  // WindowOpenHandler doesn't expose Chromium's user-activation flag. Consume one
  // native activation for the OAuth window, including providers that open it blank.
  let activationUntil = 0;
  contents.on("before-mouse-event", (_event, mouse) => {
    if (mouse.type === "mouseUp" && mouse.button === "left") {
      activationUntil = performance.now() + 5_000;
    }
  });
  contents.on("before-input-event", (_event, input) => {
    if (
      input.type === "keyDown" &&
      !input.isAutoRepeat &&
      (input.key === "Enter" || input.key === " ")
    ) {
      activationUntil = performance.now() + 5_000;
    }
  });
  contents.on("did-navigate", () => {
    activationUntil = 0;
  });
  contents.setWindowOpenHandler(({ url, postBody }) => {
    const activated = performance.now() < activationUntil;
    activationUntil = 0;
    if (
      !activated ||
      !isAssistantDestination(site, contents.getURL()) ||
      !(isAssistantDestination(site, url) || (url === "about:blank" && !postBody))
    ) {
      return { action: "deny" };
    }
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        autoHideMenuBar: true,
        frame: true,
        alwaysOnTop: false,
        fullscreen: false,
        resizable: true,
        width: 580,
        height: 740,
        webPreferences: preferences(site),
      },
    };
  });
  contents.on("did-create-window", (win) => {
    if (win.webContents.session !== contents.session) {
      win.destroy();
      return;
    }
    guardNavigation(win.webContents, site);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
  return true;
}

function guardNavigation(contents: Electron.WebContents, site: AssistantSite) {
  const check = (event: Electron.Event, url: string) => {
    if (!isAssistantDestination(site, url)) event.preventDefault();
  };
  contents.on("will-navigate", check);
  contents.on("will-redirect", check);
}
