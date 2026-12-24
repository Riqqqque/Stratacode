import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  type ManagedPolicySummary,
  ProviderDriverKind,
  ProviderInstanceId,
  TextGeneratorConfig,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";

import * as ServerSettings from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import * as TextGenerators from "./TextGenerators.ts";

const ID = ProviderInstanceId.make("router");

const layer = (generator: Partial<TextGeneratorConfig>, policy?: ManagedPolicySummary) =>
  TextGenerators.layer.pipe(
    Layer.provideMerge(
      ServerSettings.layerTest(
        {
          textGenerators: {
            [ID]: { kind: "openaiCompatible", baseUrl: "https://api.test/v1", ...generator },
          },
        },
        policy,
      ),
    ),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(NodeServices.layer),
    Layer.provide(NodeCrypto.layer),
  );

const request = {
  operation: "generateThreadTitle",
  cwd: "/unused",
  prompt: "Name this thread.",
  outputSchema: Schema.Struct({ title: Schema.String }),
  modelSelection: { instanceId: ID, model: "some/model" },
} as const;

const openRouterDraft = {
  kind: "openaiCompatible",
  baseUrl: "https://openrouter.ai/api/v1/",
  apiKey: "dummy-key-for-fixture",
  enabled: true,
} as const;

it.effect("reads only OpenRouter credit and key counters and discards private fields", () =>
  Effect.gen(function* () {
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layer(openRouterDraft)),
    );
    const upstream = vi.fn<typeof fetch>(async (url, init) => {
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer dummy-key-for-fixture");
      return Response.json({
        data: String(url).endsWith("/credits")
          ? { total_credits: 30, total_usage: 12.5, grant_credits: 400 }
          : {
              usage: 8.25,
              usage_daily: 0,
              usage_weekly: 1.5,
              usage_monthly: 4.15,
              byok_usage: 250,
              limit_remaining: 2.75,
              effective_budget: { remaining_usd: 1.2 },
              label: "hidden",
            },
      });
    });
    const result = yield* generators
      .listModels({ id: ID, spendingOnly: true })
      .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    expect(upstream.mock.calls.map(([url]) => String(url)).sort()).toEqual([
      "https://openrouter.ai/api/v1/credits",
      "https://openrouter.ai/api/v1/key",
    ]);
    expect(result.models).toEqual([]);
    expect(result.spending).toEqual({
      checkedAt: expect.any(String),
      balance: 17.5,
      accountSpent: 12.5,
      keySpent: 8.25,
      today: 0,
      week: 1.5,
      month: 4.15,
      keyRemaining: 2.75,
      budgetRemaining: 1.2,
    });
  }),
);

it.effect.each([
  {
    status: 403,
    key: { usage: 9.5, limit_remaining: 0 },
    account: {},
    balance: undefined,
    spent: 9.5,
  },
  {
    status: 200,
    key: { usage: null, limit_remaining: null },
    account: { total_credits: 10, total_usage: 11.75 },
    balance: -1.75,
    spent: undefined,
  },
  {
    status: 200,
    key: { usage: 0.001 },
    account: { total_credits: "invalid", total_usage: 1 },
    balance: undefined,
    spent: 0.001,
  },
])(
  "keeps partial balances and key usage distinct, including missing, zero and negative values",
  ({ status, key, account, balance, spent }) =>
    Effect.gen(function* () {
      const generators = yield* TextGenerators.TextGenerators.pipe(
        Effect.provide(layer(openRouterDraft)),
      );
      const result = yield* generators
        .listModels({ id: ID, spendingOnly: true })
        .pipe(
          Effect.provideService(FetchHttpClient.Fetch, async (url) =>
            String(url).endsWith("/credits")
              ? Response.json({ data: account }, { status })
              : Response.json({ data: key }),
          ),
        );
      expect(result.spending?.balance).toBe(balance);
      expect(result.spending?.keySpent).toBe(spent);
      expect(result.spending?.today).toBeUndefined();
    }),
);

it.effect("spending cannot run tests, accept a custom endpoint or send a disabled key", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async () => Response.json({}));
    for (const config of [
      openRouterDraft,
      { ...openRouterDraft, enabled: false },
      { ...openRouterDraft, baseUrl: "https://openrouter.ai.example.org/api/v1" },
    ]) {
      const generators = yield* TextGenerators.TextGenerators.pipe(Effect.provide(layer(config)));
      const input = {
        id: ID,
        spendingOnly: true,
        ...(config === openRouterDraft ? { test: true } : {}),
      };
      yield* generators
        .listModels(input)
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip);
    }
    expect(upstream).not.toHaveBeenCalled();
  }),
);

it.effect("never exposes upstream error data or replaces unavailable amounts with zeros", () =>
  Effect.gen(function* () {
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layer(openRouterDraft)),
    );
    const error = yield* generators.listModels({ id: ID, spendingOnly: true }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, async () =>
        Response.json({ error: { message: "private" } }, { status: 429 }),
      ),
      Effect.flip,
    );
    expect(error.detail).toBe("OpenRouter spending is unavailable.");
  }),
);

it.effect(
  "validates an OpenRouter draft on the official endpoint without a generation request",
  () =>
    Effect.gen(function* () {
      const generators = yield* TextGenerators.TextGenerators.pipe(
        Effect.provide(layer(openRouterDraft)),
      );
      const upstream = vi.fn<typeof fetch>(async (url, init) => {
        expect(init?.redirect).toBe("error");
        expect(init?.method).toBe("GET");
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer dummy-key-for-fixture",
        );
        return String(url).endsWith("/key")
          ? Response.json({ data: { label: "redacted", is_management_key: false } })
          : Response.json({ data: [{ id: "vendor/model" }] });
      });
      const listed = yield* generators
        .listModels({ id: ID, config: openRouterDraft })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
      expect(listed.models).toEqual([{ id: "vendor/model", name: "vendor/model" }]);
      expect(upstream.mock.calls.map(([url]) => String(url))).toEqual([
        "https://openrouter.ai/api/v1/key",
        "https://openrouter.ai/api/v1/models",
      ]);
      upstream.mockClear();
      yield* generators
        .listModels({ id: ID, refresh: true })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
      expect(upstream.mock.calls.map(([url]) => String(url))).toEqual([
        "https://openrouter.ai/api/v1/models",
      ]);
    }),
);

it.effect.each([
  {
    status: 401,
    reply: { error: { message: "dummy-key-for-fixture" } },
    reason: /rejected the API key/,
  },
  { status: 429, reply: {}, reason: /rate-limiting/ },
  { status: 302, reply: {}, reason: /HTTP 302/ },
  { status: 200, reply: { data: [] }, reason: /couldn't read/ },
  {
    status: 200,
    reply: { data: { label: "dummy-key-for-fixture", is_management_key: true } },
    reason: /regular OpenRouter API key/,
  },
] as const)(
  "stops on invalid OpenRouter key replies ($status) without leaking the key",
  (example) =>
    Effect.gen(function* () {
      const generators = yield* TextGenerators.TextGenerators.pipe(Effect.provide(layer({})));
      const upstream = vi.fn<typeof fetch>(async () =>
        Response.json(example.reply, { status: example.status }),
      );
      const error = yield* Effect.flip(
        generators
          .listModels({ id: ID, config: openRouterDraft })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
      );
      expect(error.detail).toMatch(example.reason);
      expect(JSON.stringify(error)).not.toContain(openRouterDraft.apiKey);
      expect(upstream).toHaveBeenCalledTimes(1);
    }),
);

it.effect(
  "never sends an unrelated service key to OpenRouter or reuses a saved key on a new URL",
  () =>
    Effect.gen(function* () {
      const generators = yield* TextGenerators.TextGenerators.pipe(
        Effect.provide(layer({ apiKey: "other" })),
      );
      const upstream = vi.fn<typeof fetch>(async () => Response.json({ data: [] }));
      const missing = yield* Effect.flip(
        generators
          .listModels({ id: ID, config: { ...openRouterDraft, apiKey: SECRET_REDACTED } })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
      );
      expect(missing.detail).toMatch(/Enter an OpenRouter API key/);
      expect(upstream).not.toHaveBeenCalled();
      yield* generators
        .listModels({
          id: ID,
          config: { ...openRouterDraft, baseUrl: "https://api.test/v1", apiKey: "other" },
        })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
      expect(upstream.mock.calls.map(([url]) => String(url))).toEqual([
        "https://api.test/v1/models",
      ]);
    }),
);

it.effect.each([
  {
    kind: "openaiCompatible",
    path: "/v1/chat/completions",
    auth: ["authorization", "Bearer secret"],
    reply: { choices: [{ message: { content: '{"title":"Fix login"}' } }] },
  },
  {
    kind: "anthropic",
    path: "/v1/messages",
    auth: ["x-api-key", "secret"],
    reply: { content: [{ type: "text", text: '{"title":"Fix login"}' }] },
  },
] as const)("$kind generates structured text with its API's request shape", (api) =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async (url, init) => {
      expect(new URL(String(url)).pathname).toBe(api.path);
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get(api.auth[0])).toBe(api.auth[1]);
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("some/model");
      expect(body.messages).toEqual([{ role: "user", content: "Name this thread." }]);
      return Response.json(api.reply);
    });
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layer({ kind: api.kind, apiKey: "secret" })),
    );
    const run = yield* generators.runner(ID);
    expect(run).toBeDefined();
    const result = yield* run!(request).pipe(
      Effect.provideService(FetchHttpClient.Fetch, upstream),
    );
    expect(result).toEqual({ title: "Fix login" });
    expect(yield* generators.runner(ProviderInstanceId.make("codex"))).toBeUndefined();

    upstream.mockResolvedValueOnce(
      Response.json({ error: { message: "Incorrect API key provided" } }, { status: 401 }),
    );
    const failure = yield* Effect.flip(
      run!(request).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
    );
    expect(failure.detail).toMatch(/rejected the API key: Incorrect API key provided$/);
  }),
);

it.effect("a turned-off text generator fails instead of calling its API", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>();
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layer({ enabled: false, label: "OpenRouter" })),
    );
    const run = yield* generators.runner(ID);
    const failure = yield* Effect.flip(
      run!(request).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
    );
    expect(failure.detail).toBe("OpenRouter is off. Turn it on in Settings → Providers.");
    expect(upstream).not.toHaveBeenCalled();
  }),
);

it.effect("checks unsaved settings, keeping the saved key behind a redaction marker", () =>
  Effect.gen(function* () {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const upstream = vi.fn<typeof fetch>(async (url, init) => {
      seen.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
      return String(url).endsWith("/chat/completions")
        ? Response.json({
            model: JSON.parse(String(init?.body)).model,
            choices: [{ finish_reason: "stop", message: { content: "OK" } }],
          })
        : Response.json({ data: [{ id: "model-a" }] });
    });
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layer({ apiKey: "saved-key" })),
    );
    const list = (id: string, config: Partial<TextGeneratorConfig>) =>
      generators
        .listModels({
          id: ProviderInstanceId.make(id),
          config: {
            kind: "openaiCompatible",
            baseUrl: "https://new.test/v1",
            apiKey: "",
            enabled: true,
            ...config,
          },
        })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));

    expect((yield* list("draft", { apiKey: "typed-key" })).models).toEqual([
      { id: "model-a", name: "model-a" },
    ]);
    yield* list(ID, { apiKey: SECRET_REDACTED, baseUrl: "https://api.test/v1" });
    // The saved key goes only to the endpoint it was saved for.
    yield* list(ID, { apiKey: SECRET_REDACTED });
    expect(seen).toEqual([
      { url: "https://new.test/v1/models", auth: "Bearer typed-key" },
      { url: "https://api.test/v1/models", auth: "Bearer saved-key" },
      { url: "https://new.test/v1/models", auth: null },
    ]);

    // Listing alone proves nothing about the key on some APIs; a test asks the model itself.
    const tested = yield* generators
      .listModels({ id: ID, test: true, model: "chosen/model" })
      .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    expect(tested.testedModel).toBe("chosen/model");
    expect(seen.at(-1)).toEqual({
      url: "https://api.test/v1/chat/completions",
      auth: "Bearer saved-key",
    });

    // An allow-list names agent drivers only, so no unsaved config may reach an API either.
    const managed = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(
        layer(
          { apiKey: "saved-key" },
          {
            organization: "Example Corp",
            lockedSettings: [],
            limits: {
              providers: {
                allowedDrivers: [ProviderDriverKind.make("codex")],
                lockedInstanceFields: {},
              },
            },
          },
        ),
      ),
    );
    const requestsBefore = seen.length;
    const refused = yield* managed
      .listModels({
        id: ProviderInstanceId.make("draft"),
        config: {
          kind: "openaiCompatible",
          baseUrl: "https://new.test/v1",
          apiKey: "k",
          enabled: true,
        },
        test: true,
      })
      .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip);
    expect(refused.detail).toContain("policy");
    expect(seen).toHaveLength(requestsBefore);
  }),
);
