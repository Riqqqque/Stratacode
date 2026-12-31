import type { DesktopUpdateState } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { setUpdateEverythingRun } from "./updateEverythingRun";
import { render, stubGlobal } from "../../../test/render";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import type { UpdateEverythingRow } from "./updateEverything.logic";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    version: 0,
    isElectron: true,
    update: null as DesktopUpdateState | null,
    hasUpdates: false,
    rows: [] as ReadonlyArray<UpdateEverythingRow>,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => {
      mocks.version += 1;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("../../state/desktopUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/desktopUpdate")>()),
  useDesktopUpdateState: (await import("react")).useSyncExternalStore.bind(
    null,
    mocks.subscribe,
    () => mocks.update,
  ),
}));
vi.mock("../../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../env")>()),
  get isElectron() {
    return mocks.isElectron;
  },
}));
vi.mock("./useUpdateEverything", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useUpdateEverything: () => {
      useSyncExternalStore(mocks.subscribe, () => mocks.version);
      return {
        hasUpdates: mocks.hasUpdates,
        summary: "Update everything",
        version: null,
        providerCount: 0,
        rows: mocks.rows,
        machines: [],
        restarts: [],
      };
    },
  };
});

function nightlyUpdate(releaseNotes: DesktopUpdateState["releaseNotes"]): DesktopUpdateState {
  return {
    enabled: true,
    status: "available",
    channel: "nightly",
    currentVersion: "0.0.50-nightly.1",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: "0.0.50-nightly.2",
    downloadedVersion: null,
    releaseNotes,
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

function setup(
  update: DesktopUpdateState | null,
  {
    isElectron = true,
    hasUpdates = false,
    rows = [],
  }: {
    isElectron?: boolean;
    hasUpdates?: boolean;
    rows?: ReadonlyArray<UpdateEverythingRow>;
  } = {},
) {
  mocks.isElectron = isElectron;
  mocks.update = update;
  mocks.hasUpdates = hasUpdates;
  mocks.rows = rows;
}

describe("SidebarUpdatePill update everything", () => {
  it("starts a known portable release in one click without the native installer dialog", async () => {
    const offer: DesktopUpdateState = {
      ...nightlyUpdate([]),
      enabled: false,
      status: "manual",
      channel: "latest",
      availableVersion: "1.0.1",
      portableUpdate: "ready",
    };
    const queued: DesktopUpdateState = { ...offer, portableUpdate: "queued" };
    const downloadUpdate = vi.fn(async () => {
      mocks.update = queued;
      mocks.notify();
      return { accepted: true, completed: true, state: queued };
    });
    const installUpdate = vi.fn();
    using _bridge = stubGlobal("desktopBridge", { downloadUpdate, installUpdate });
    setup(offer, {});
    await using screen = await render(<SidebarUpdatePill />);
    expect(downloadUpdate).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Update & restart" });
    await userEvent.click(button);
    // The queued button asks the desktop to restart into the prepared installer.
    const queuedButton = page.getByRole("button", { name: "Restart to update" });
    await expect.element(queuedButton).not.toHaveAttribute("aria-disabled");
    await userEvent.click(queuedButton);
    expect(downloadUpdate).toHaveBeenCalledTimes(2);
    expect(installUpdate).not.toHaveBeenCalled();
  });

  it.each([0, 37, 100])(
    "keeps the ring centered on the arrow and button at %i%%",
    async (percent) => {
      using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
      using _bridge = stubGlobal("desktopBridge", { downloadUpdate: vi.fn() });
      setup({
        ...nightlyUpdate([]),
        appArch: "x64",
        enabled: false,
        status: "manual",
        channel: "latest",
        availableVersion: "1.0.1",
        portableUpdate: "downloading",
        downloadPercent: percent,
      });
      await using screen = await render(<SidebarUpdatePill />);
      const button = screen.container.querySelector("button")!;
      const ring = button.querySelector("[data-update-ring]")!;
      const arrow = button.querySelector("svg:not([data-update-ring])")!;
      expect(ring.getAttribute("data-update-ring")).toBe(
        percent === 100 ? "verifying" : "progress",
      );
      // A rotating box still has a fixed center.
      const center = (element: Element) => {
        const box = element.getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2] as const;
      };
      const [x, y] = center(button);
      for (const element of [ring, arrow]) {
        expect(Math.abs(center(element)[0] - x)).toBeLessThan(0.1);
        expect(Math.abs(center(element)[1] - y)).toBeLessThan(0.1);
      }
      expect((ring as SVGElement).clientWidth).toBe(button.offsetWidth);
      expect(getComputedStyle(button).opacity).toBe("1");
    },
  );

  it.each(["ready", "manual", "current", "refused"] as const)(
    "checks then downloads only an eligible Windows offer (%s)",
    async (scenario) => {
      using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
      const idle: DesktopUpdateState = {
        ...nightlyUpdate([]),
        appArch: "x64",
        enabled: false,
        status: "idle",
        channel: "latest",
        currentVersion: "1.0.0",
        availableVersion: null,
      };
      const offer: DesktopUpdateState =
        scenario === "current"
          ? { ...idle, status: "up-to-date" }
          : {
              ...idle,
              status: "manual",
              availableVersion: "1.0.1",
              ...(scenario === "manual" ? {} : { portableUpdate: "ready" as const }),
            };
      const checkForUpdate = vi.fn(async () => ({ checked: scenario !== "refused", state: offer }));
      const downloadUpdate = vi.fn(async () => ({
        accepted: true,
        completed: true,
        state: { ...offer, portableUpdate: "queued" },
      }));
      using _bridge = stubGlobal("desktopBridge", { checkForUpdate, downloadUpdate });
      setup(idle, { hasUpdates: true });

      await using screen = await render(<SidebarUpdatePill />);
      expect(checkForUpdate).not.toHaveBeenCalled();
      expect(screen.container.querySelectorAll("button")).toHaveLength(1);
      await userEvent.click(screen.getByRole("button", { name: "Check, update & restart" }));
      expect(checkForUpdate).toHaveBeenCalledOnce();
      expect(downloadUpdate).toHaveBeenCalledTimes(scenario === "ready" ? 1 : 0);
    },
  );

  it.each([false, true])(
    "joins a background check once and rechecks remote activity before download (busy=%s)",
    async (busy) => {
      using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
      const checking: DesktopUpdateState = {
        ...nightlyUpdate([]),
        appArch: "x64",
        enabled: false,
        status: "checking",
        channel: "latest",
        currentVersion: "1.0.0",
        availableVersion: null,
      };
      const ready: DesktopUpdateState = {
        ...checking,
        status: "manual",
        availableVersion: "1.0.1",
        portableUpdate: "ready",
      };
      const check = Promise.withResolvers<{ checked: boolean; state: DesktopUpdateState }>();
      const checkForUpdate = vi.fn(() => check.promise);
      const downloadUpdate = vi.fn(async () => ({ accepted: true, completed: true, state: ready }));
      using _bridge = stubGlobal("desktopBridge", { checkForUpdate, downloadUpdate });
      setup(checking);
      try {
        await using screen = await render(
          <AppAtomRegistryProvider>
            <SidebarUpdatePill />
            <SidebarUpdatePill />
          </AppAtomRegistryProvider>,
        );
        const buttons = screen.container.querySelectorAll("button");
        expect(buttons[0]?.getAttribute("aria-label")).toBe("Update & restart if available");
        buttons[0]!.click();
        buttons[1]!.click();
        expect(checkForUpdate).toHaveBeenCalledOnce();
        await vi.waitFor(() =>
          expect(buttons[1]?.getAttribute("aria-label")).toBe("Checking for updates…"),
        );
        if (busy) {
          setUpdateEverythingRun(() => ({
            phase: "updating",
            localVersion: null,
            restartAt: null,
            machines: [],
          }));
        }
        check.resolve({ checked: true, state: ready });
        await check.promise;
        await vi.waitFor(() =>
          expect(buttons[0]?.getAttribute("aria-label")).toBe(
            busy ? "Server update in progress" : "Update & restart if available",
          ),
        );
        expect(downloadUpdate).toHaveBeenCalledTimes(busy ? 0 : 1);
      } finally {
        check.resolve({ checked: false, state: checking });
        setUpdateEverythingRun(() => null);
      }
    },
  );

  it("checks this app too when it has no update on offer", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    const checkForUpdate = vi.fn(async () => ({ checked: true, state: upToDate }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(upToDate, { hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).toHaveBeenCalledOnce();
  });

  it("avoids an empty 0-machine table and disables Update when only skipped machines remain", async () => {
    setup(null, {
      isElectron: false,
      hasUpdates: true,
      rows: [
        {
          environmentId: null,
          label: "Remote box",
          app: null,
          skipped: "not connected",
          providers: [],
        },
      ],
    });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByText("Nothing to update")).toBeVisible();
    await expect.element(page.getByText("1 skipped")).toBeVisible();
    await expect.element(page.getByText("Update 0 machines?")).not.toBeInTheDocument();
    await expect.element(page.getByRole("table")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Update", exact: true })).toBeDisabled();
  });

  it("still surfaces the update button for remote or provider updates when desktop updates are disabled", async () => {
    const disabled: DesktopUpdateState = {
      ...nightlyUpdate([]),
      enabled: false,
      status: "disabled",
      availableVersion: null,
      message: "Automatic updates on Linux require the AppImage or the .deb package.",
    };
    const checkForUpdate = vi.fn(async () => ({ checked: false, state: disabled }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(disabled, { isElectron: true, hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);

    const button = screen.getByRole("button", { name: "Update everything" });
    await expect.element(button).toBeVisible();
    await userEvent.click(button);

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).not.toHaveBeenCalled();
  });
});
