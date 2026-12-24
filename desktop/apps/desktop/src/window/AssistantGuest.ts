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
  const check = (event: Electron.Event, url: string) => {
    if (!isAssistantDestination(site, url)) event.preventDefault();
  };
  contents.on("will-navigate", check);
  contents.on("will-redirect", check);
  contents.setWindowOpenHandler(({ url }) =>
    isAssistantDestination(site, url)
      ? {
          action: "allow",
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true,
            webPreferences: preferences(site),
          },
        }
      : { action: "deny" },
  );
  contents.on("did-create-window", (win) => {
    guardAssistant(win.webContents);
  });
  return true;
}
