import {
  DEFAULT_SERVER_SETTINGS,
  resolveProjectProviderInstanceEnabled,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  SecretProviderKind,
  type ServerSettings,
} from "@t3tools/contracts";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vite-plus/test";
import { ServerSettingsService } from "../serverSettings.ts";
import {
  deriveProviderInstanceConfigMap,
  registryConfig,
  layerSettingsWatcher,
} from "./ProviderInstanceRegistryHydration.ts";
import { ProviderInstanceRegistryMutator } from "./ProviderInstanceRegistryMutator.ts";

const projectId = ProjectId.make("project-a");
const instanceId = ProviderInstanceId.make("codex_work");

function settingsWith(overrides: Partial<ServerSettings>): ServerSettings {
  return { ...DEFAULT_SERVER_SETTINGS, ...overrides };
}

describe("OpenRouter chat", () => {
  const runtime = { binaryPath: "pi.cmd", profilePath: (id: string) => "profiles/" + id };
  const key = ProviderInstanceId.make("openrouter");
  const chat = ProviderInstanceId.make("orchat-openrouter");
  const config = {
    enabled: true,
    kind: "openaiCompatible",
    baseUrl: "https://openrouter.ai/api/v1/",
    apiKey: "fixture",
  } as const;
  it("exposes a separate paid chat provider only in the desktop registry", () => {
    const settings = settingsWith({ textGenerators: { [key]: config } });
    expect(deriveProviderInstanceConfigMap(settings)[chat]).toBeUndefined();
    expect(registryConfig(settings)[chat]).toBeUndefined();
    const instance = registryConfig(settings, runtime)[chat];
    expect(instance?.displayName).toBe("OpenRouter · API");
    expect(instance?.driver).toBe("pi");
    expect(instance?.environment?.find((e) => e.name === "OPENROUTER_API_KEY")).toMatchObject({
      sensitive: true,
      value: "fixture",
    });
    expect(resolveProjectProviderInstanceEnabled(settings, projectId, chat)).toBe(true);
    expect(
      resolveProjectProviderInstanceEnabled(
        {
          ...settings,
          projectSettingsOverrides: {
            [projectId]: { providerInstances: { [chat]: { enabled: false } } },
          },
        },
        projectId,
        chat,
      ),
    ).toBe(false);
    expect(registryConfig(DEFAULT_SERVER_SETTINGS, runtime)[chat]).toBeUndefined();
  });
  it("excludes disabled, uncredentialed, non-OpenRouter and conflicting slots", () => {
    for (const change of [
      { enabled: false },
      { apiKey: "" },
      { baseUrl: "https://openrouter.ai.invalid/api/v1" },
      { kind: "anthropic" as const },
    ]) {
      expect(
        registryConfig(
          settingsWith({ textGenerators: { [key]: { ...config, ...change } } }),
          runtime,
        )[chat],
      ).toBeUndefined();
    }
    const existing = { driver: ProviderDriverKind.make("codex") };
    expect(
      registryConfig(
        settingsWith({
          providerInstances: { [chat]: existing },
          textGenerators: { [key]: config },
        }),
        runtime,
      )[chat],
    ).toEqual(existing);
  });
});

describe("deriveProviderInstanceConfigMap", () => {
  it("turns a machine-disabled instance on when a project enables it", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: false },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: true } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toEqual({ driver: ProviderDriverKind.make("codex"), enabled: true });
  });

  it("ignores a project override that disables an instance, leaving the machine's config in charge", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toBe(settings.providerInstances[instanceId]);
  });
});

describe("layerSettingsWatcher", () => {
  const provider = (label: string) => ({
    [SecretProviderId.make("personal")]: {
      kind: SecretProviderKind.make("one_password"),
      label,
      config: { account: "my" },
    },
  });

  const watch = (initial: ServerSettings | undefined) =>
    Effect.gen(function* () {
      const changes = yield* Queue.unbounded<ServerSettings>();
      const reconciled = yield* Queue.unbounded<void>();
      let reloads = 0;
      const mutator = Layer.succeed(ProviderInstanceRegistryMutator, {
        reconcile: () => Queue.offer(reconciled, undefined),
        reloadSecrets: () => Effect.sync(() => void reloads++),
        rebuild: () => Effect.void,
        applySecret: () => Effect.succeed([]),
      });
      yield* Layer.build(
        layerSettingsWatcher(Stream.fromQueue(changes), initial).pipe(Layer.provide(mutator)),
      );
      return {
        reloads: () => reloads,
        // Changes run one at a time, so the repeat's reconcile means the first one's reload decision is done.
        change: (settings: ServerSettings) =>
          Queue.offerAll(changes, [settings, settings]).pipe(
            Effect.andThen(Queue.take(reconciled)),
            Effect.andThen(Queue.take(reconciled)),
          ),
      };
    });

  effectIt.effect(
    "retries unreadable secrets when a secret provider changes, not when it is renamed",
    () =>
      Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const { reloads, change } = yield* watch(yield* settings.getSettings);

        yield* change(yield* settings.updateSettings({ secretProviders: provider("Personal") }));
        expect(reloads()).toBe(1);

        // A label is not read by any vault, so renaming a provider retries nothing.
        yield* change(yield* settings.updateSettings({ secretProviders: provider("Renamed") }));
        expect(reloads()).toBe(1);
      }).pipe(Effect.scoped, Effect.provide(ServerSettingsService.layerTest())),
  );
});
