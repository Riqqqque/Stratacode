import { describe, expect, it } from "vite-plus/test";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import {
  dismissProviderStatusBannerForSession,
  getProviderStatusBannerKey,
  getProviderStatusMessage,
  getProviderStatusDismissalKey,
  isProviderStatusBannerDismissedForSession,
  shouldShowProviderStatusBanner,
  welcomeSetupFor,
} from "./ProviderStatusBanner";

const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex-work"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-09-22T00:00:00Z",
  models: [],
  skills: [],
  slashCommands: [],
  compatibilityAdvisory: {
    status: "unsupported",
    message: "Unsupported version. Use 2.0.0.",
    recommendedVersion: "2.0.0",
    recommendedRange: null,
  },
};

function shownAfterDismissing(dismissed: ServerProvider, shown: ServerProvider): boolean {
  return shouldShowProviderStatusBanner(
    shown,
    getProviderStatusBannerKey(shown) === getProviderStatusBannerKey(dismissed),
  );
}

describe("compatibility banners", () => {
  it("shows and dismisses a warning on a healthy provider, then clears it after policy relaxation", () => {
    expect(shouldShowProviderStatusBanner(provider, false)).toBe(true);
    expect(shownAfterDismissing(provider, provider)).toBe(false);
    expect(shownAfterDismissing(provider, { ...provider, version: "1.0.1" })).toBe(true);
    const relaxed: ServerProvider = {
      ...provider,
      compatibilityAdvisory: {
        ...provider.compatibilityAdvisory!,
        status: "supported",
        message: null,
      },
    };
    expect(getProviderStatusBannerKey(relaxed)).toBeNull();
    expect(getProviderStatusBannerKey({ ...provider, status: "disabled" })).toBeNull();
    expect(
      getProviderStatusBannerKey({
        ...provider,
        compatibilityAdvisory: { ...provider.compatibilityAdvisory!, status: "graceful" },
      }),
    ).toBeNull();
  });
});

describe("banner dismissal", () => {
  const { compatibilityAdvisory: _advisory, ...healthy } = provider;
  const failing: ServerProvider = {
    ...healthy,
    instanceId: ProviderInstanceId.make("codex-dismissal"),
    status: "error",
    message: "Could not start Codex CLI.",
  };

  it("keeps a dismissed status hidden in other views until the status changes", () => {
    const key = getProviderStatusDismissalKey("environment-a", failing);
    expect(isProviderStatusBannerDismissedForSession(key)).toBe(false);

    dismissProviderStatusBannerForSession(key);

    expect(
      isProviderStatusBannerDismissedForSession(
        getProviderStatusDismissalKey("environment-a", failing),
      ),
    ).toBe(true);
    expect(
      isProviderStatusBannerDismissedForSession(
        getProviderStatusDismissalKey("environment-a", { ...failing, message: "Codex exited." }),
      ),
    ).toBe(false);
  });
});

describe("welcomeSetupFor", () => {
  const missingCli: ServerProvider = {
    ...provider,
    installed: false,
    status: "error",
    auth: { status: "unknown" },
    setup: { canInstall: true, canAuthenticate: true },
    message: "Executable missing from PATH.",
  };
  it("names the tool needed to connect each account, including managed Codex", () => {
    expect(getProviderStatusMessage(missingCli)).toMatch(/Codex CLI.*ChatGPT/);
    expect(
      getProviderStatusMessage({ ...missingCli, driver: ProviderDriverKind.make("claudeAgent") }),
    ).toMatch(/Claude Code CLI.*Claude/);
    const managed = {
      ...missingCli,
      status: "warning",
      auth: { status: "unauthenticated" },
    } as const;
    expect(welcomeSetupFor(managed)).toBe("install");
    expect(getProviderStatusMessage(managed)).toContain("Codex CLI");
    expect(
      getProviderStatusMessage({
        ...missingCli,
        setup: { canInstall: false, canAuthenticate: true },
      }),
    ).toContain("binary path");
  });
  it.each([
    "Codex provider status has not been checked in this session yet.",
    "Provider probe timed out.",
  ])("keeps the diagnostic for inconclusive discovery: %s", (message) => {
    const checking = { ...missingCli, status: "warning", message } as const;
    expect(welcomeSetupFor(checking)).toBeNull();
    expect(getProviderStatusMessage(checking)).toBe(message);
  });
  it("preserves other diagnostics for disabled, legacy and signed-out providers", () => {
    const { setup: _setup, ...legacy } = missingCli;
    expect(getProviderStatusMessage(legacy)).toBe(legacy.message);
    expect(welcomeSetupFor({ ...missingCli, enabled: false })).toBeNull();
    expect(
      getProviderStatusMessage({
        ...missingCli,
        installed: true,
        auth: { status: "unauthenticated" },
        message: "Please sign in.",
      }),
    ).toBe("Please sign in.");
  });
  it("sends a CLI that was never installed, or a signed-out one, to Welcome when the server can set it up", () => {
    const canSetUp = { canInstall: true, canAuthenticate: true };
    const missing = { installed: false, status: "error", auth: { status: "unknown" } } as const;
    const signedOut = { status: "error", auth: { status: "unauthenticated" } } as const;
    expect(welcomeSetupFor({ ...provider, ...missing, setup: canSetUp })).toBe("install");
    expect(welcomeSetupFor({ ...provider, ...signedOut, setup: canSetUp })).toBe("signIn");
    // An older server keeps the usual banner with its PATH advice.
    expect(welcomeSetupFor({ ...provider, ...missing })).toBe(null);
    expect(welcomeSetupFor({ ...provider, ...signedOut })).toBe(null);
    expect(welcomeSetupFor({ ...provider, setup: canSetUp })).toBe(null);
  });
});
