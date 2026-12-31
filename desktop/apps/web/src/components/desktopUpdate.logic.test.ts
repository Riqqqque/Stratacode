import { describe, expect, it } from "vite-plus/test";
import type { DesktopUpdateState } from "@t3tools/contracts";
import { desktopDownloadPage } from "@t3tools/shared/cliRelease";

import {
  canCheckForUpdate,
  getPortableUpdateView,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateActionError,
  getDesktopUpdateReleaseUrl,
  installDesktopUpdate,
  resolveDesktopUpdateButtonAction,
} from "./desktopUpdate.logic";

const baseState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "1.0.0",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("desktop update button state", () => {
  it("offers restart only for a portable release, with progress and a busy fallback", () => {
    const offer = {
      ...baseState,
      status: "manual",
      enabled: false,
      availableVersion: "1.2.0",
    } as const;
    expect(getPortableUpdateView(offer)).toBeNull();
    expect(
      getPortableUpdateView({ ...offer, channel: "nightly", portableUpdate: "ready" }),
    ).toBeNull();
    const ready = { ...offer, portableUpdate: "ready" } as const;
    expect(getPortableUpdateView(ready)).toMatchObject({
      canStart: true,
      label: "Update & restart",
    });
    expect(resolveDesktopUpdateButtonAction(ready)).toBe("none");
    const failed = {
      ...offer,
      portableUpdate: "failed",
      message: "The ZIP checksum changed.",
    } as const;
    expect(getPortableUpdateView(failed)).toMatchObject({ canStart: true, detail: failed.message });
    const transfer = { ...offer, portableUpdate: "downloading", downloadPercent: 52.3 } as const;
    expect(getPortableUpdateView(transfer)?.label).toContain("52%");
    expect(getPortableUpdateView({ ...transfer, downloadPercent: 100 })?.label).toContain(
      "Verifying",
    );
    const queued = { ...offer, portableUpdate: "queued" } as const;
    expect(getPortableUpdateView(queued)?.detail).toContain("quit");
    expect(getPortableUpdateView({ ...queued, message: "Busy." })?.detail).toBe("Busy.");
    for (const state of [transfer, queued]) {
      expect(canCheckForUpdate(state)).toBe(false);
      expect(getPortableUpdateView(state)?.canStart).toBe(state === queued);
      expect(resolveDesktopUpdateButtonAction(state)).toBe("none");
    }
  });

  it("limits the combined check and restart to the stable portable Windows feed", () => {
    const idle = { ...baseState, enabled: false };
    expect(getPortableUpdateView(idle, undefined, true)?.canStart).toBe(true);
    expect(getPortableUpdateView({ ...idle, status: "checking" }, undefined, true)).toMatchObject({
      canStart: true,
      label: "Update & restart if available",
    });
    expect(getPortableUpdateView(idle, undefined, false)).toBeNull();
    expect(getPortableUpdateView(baseState, undefined, true)).toBeNull();
    expect(getPortableUpdateView({ ...idle, status: "disabled" }, undefined, true)).toBeNull();
    expect(getPortableUpdateView({ ...idle, channel: "nightly" }, undefined, true)).toBeNull();
    expect(getPortableUpdateView({ ...idle, appArch: "arm64" }, undefined, true)).toBeNull();
  });

  it("links to the exact stable Windows archive or the Stratacode releases page", () => {
    const releases = "https://github.com/Riqqqque/Stratacode/releases";
    expect(desktopDownloadPage("latest", "0.5.8")).toBe(
      `${releases}/download/v0.5.8/Stratacode-Windows-x64.zip`,
    );
    expect(desktopDownloadPage("latest", "../bad")).toBe(`${releases}/latest`);
    expect(desktopDownloadPage("nightly", "0.5.8")).toBe(`${releases}/latest`);
    expect(getDesktopUpdateReleaseUrl("0.5.8", "")).toBe(`${releases}/tag/v0.5.8`);
  });

  it("explains a restart refused because the downloaded version changed", () => {
    const result = {
      accepted: false,
      completed: false,
      state: { ...baseState, status: "downloaded" as const, downloadedVersion: "1.2.0" },
    };
    expect(getDesktopUpdateActionError(result, "1.1.0")).toContain("1.2.0");
    expect(getDesktopUpdateActionError(result, "1.2.0")).toBeNull();
    expect(getDesktopUpdateActionError(result)).toBeNull();
  });

  it("keeps retry action available after a download error", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      availableVersion: "1.1.0",
      message: "network timeout",
      errorContext: "download",
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to retry");
  });

  it("reports an install the desktop refuses after accepting it", async () => {
    const downloaded: DesktopUpdateState = {
      ...baseState,
      status: "downloaded",
      availableVersion: "1.1.0",
      downloadedVersion: "1.1.0",
    };
    const failed: DesktopUpdateState = {
      ...downloaded,
      message: "OSStatus error -60006.",
      errorContext: "install",
      canRetry: true,
    };
    const listeners = new Set<(state: DesktopUpdateState) => void>();
    const emit = (state: DesktopUpdateState) => listeners.forEach((listener) => listener(state));
    const install = installDesktopUpdate({
      onUpdateState: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      installUpdate: async () => {
        // A retry's pre-install check can restore the previous failure before the restart starts.
        emit(failed);
        return { accepted: true, completed: false, state: downloaded };
      },
    });
    let settled = false;
    void install.then(() => {
      settled = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    emit(failed);
    const result = await install;
    expect(getDesktopUpdateActionError(result)).toBe("OSStatus error -60006.");
    expect(listeners.size).toBe(0);
  });

  it("prefers a newly available release over a stale downloaded version", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "available",
      availableVersion: "1.2.0",
      downloadedVersion: "1.1.0",
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
  });
});
