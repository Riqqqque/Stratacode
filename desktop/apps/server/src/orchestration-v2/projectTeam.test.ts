import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerProvider } from "@t3tools/contracts";
import type { ProviderAdapterTurnInput } from "@t3tools/provider-core/server/ProviderAdapter";
import {
  applySkillLibrary,
  libraryCatalog,
  libraryContext,
  loadSkillLibrary,
} from "../provider/skillLibrary.ts";
import { it, assert } from "vite-plus/test";
import * as Fiber from "effect/Fiber";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ThreadId,
  RunId,
  ProviderInstanceId,
  TextGenerationError,
} from "@t3tools/contracts";
import type { PrepareRole, RoleRunner } from "../textGeneration/TextGeneration.ts";
import {
  consultProjectTeam,
  makeAutomaticTeam,
  needsProjectTeam,
  runProjectTeam,
  type TeamProgress,
} from "./projectTeam.ts";

const worker = { instanceId: ProviderInstanceId.make("codex"), model: "worker" };
const advisor = { instanceId: ProviderInstanceId.make("other"), model: "advisor" };
const request = {
  settings: {
    ...DEFAULT_SERVER_SETTINGS,
    projectTeamEnabled: true,
    projectMasterInstruction: "Use fixtures",
    subagentModelSelection: worker,
    seniorAdvisorModelSelection: advisor,
    preferredSubagentLimit: 5,
  },
  projectId: ProjectId.make("p"),
  cwd: "project",
  prompt: "Find the bug",
  active: Effect.succeed(true),
  publish: (_e: TeamProgress) => Effect.void,
};
const unavailable = new TextGenerationError({ operation: "generateRole", detail: "unsuitable" });
it("only starts direct initial user messages, never replays or background turns", () => {
  const normal = {
    enabled: true,
    user: true,
    delegated: false,
    resume: false,
    initial: true,
    scheduled: false,
    prompt: "hello",
    restart: false,
  };
  assert.isTrue(needsProjectTeam(normal));
  for (const k of [
    "enabled",
    "user",
    "initial",
    "delegated",
    "scheduled",
    "resume",
    "restart",
  ] as const) {
    assert.isFalse(needsProjectTeam({ ...normal, [k]: !normal[k] }));
  }
  for (const prompt of ["/compact", " /usage", "  "])
    assert.isFalse(needsProjectTeam({ ...normal, prompt }));
});
it("uses exact models, stable unique assignments and bounded concurrency before review", async () => {
  const calls: string[] = [];
  const states: TeamProgress[] = [];
  let running = 0;
  let peak = 0;
  const run: RoleRunner = ({ prompt, modelSelection, cwd }) =>
    Effect.gen(function* () {
      assert.equal(cwd, "project");
      assert.include(prompt, "Use fixtures");
      assert.include(prompt, "Find the bug");
      calls.push(modelSelection.model);
      if (modelSelection.model === "advisor") {
        assert.equal(running, 0);
        assert.include(prompt, "note5");
        return { report: "reviewed" };
      }
      const n = calls.length;
      peak = Math.max(peak, ++running);
      yield* Effect.sleep("2 millis");
      running--;
      return { report: "note" + n };
    });
  const brief = await Effect.runPromise(
    runProjectTeam({
      ...request,
      prepare: () => Effect.succeed(run),
      publish: (e) =>
        Effect.sync(() => {
          states.push(e);
        }),
    }),
  );
  assert.deepEqual(calls, ["worker", "worker", "worker", "worker", "worker", "advisor"]);
  assert.equal(peak, 4);
  assert.equal(states.filter((e) => e.status === "completed").length, 6);
  assert.include(brief, "reviewed");
  assert.include(brief, "note1");
});
it("does not spend on a worker if the advisor is unavailable", async () => {
  let calls = 0;
  const prepare: PrepareRole = (selection) =>
    selection.model === "advisor"
      ? Effect.fail(unavailable)
      : Effect.succeed(() =>
          Effect.sync(() => {
            calls++;
            return { report: "bad" };
          }),
        );
  assert.isTrue(await Effect.runPromise(Effect.isFailure(runProjectTeam({ ...request, prepare }))));
  assert.equal(calls, 0);
});
it("rejects model substitutions, cancellation and over-limit settings without fallback", async () => {
  for (const mode of ["mismatch", "cancelled", "too many", "failed", "empty"]) {
    const calls: string[] = [];
    const prepare: PrepareRole = () =>
      Effect.succeed(({ modelSelection }) => {
        calls.push(modelSelection.model);
        return mode === "failed"
          ? Effect.fail(unavailable)
          : Effect.succeed(
              mode === "empty" ? { report: "" } : { report: "wrong", reportedModel: "other" },
            );
      });
    const effect = runProjectTeam({
      ...request,
      settings: { ...request.settings, preferredSubagentLimit: mode === "too many" ? 13 : 1 },
      active: Effect.succeed(mode !== "cancelled"),
      prepare,
    });
    assert.isTrue(await Effect.runPromise(Effect.isFailure(effect)));
    assert.deepEqual(calls, ["cancelled", "too many"].includes(mode) ? [] : ["worker"]);
  }
});

const thread = ThreadId.make("thread");
const runId = RunId.make("run");
const ask = (workers: number, advisor: boolean) =>
  consultProjectTeam(thread, runId, { task: "Check boundaries", workers, advisor });

it("opens automatically with no role or planner calls and only serves the current turn", async () => {
  assert.equal(DEFAULT_SERVER_SETTINGS.projectTeamMode, "auto");
  let prepared = 0;
  const calls: string[] = [];
  const prepare: PrepareRole = () => {
    prepared++;
    return Effect.succeed(({ modelSelection, prompt }) =>
      Effect.sync(() => {
        assert.include(prompt, "Check boundaries");
        if (modelSelection.model === "advisor") assert.include(prompt, "evidence2");
        calls.push(modelSelection.model);
        return { report: "evidence" + calls.length };
      }),
    );
  };
  await Effect.runPromise(
    Effect.gen(function* () {
      const team = yield* makeAutomaticTeam(thread, runId, { ...request, prepare });
      yield* team.open;
      const query = { task: "Check boundaries", workers: 1, advisor: false };
      assert.isTrue(
        yield* Effect.isFailure(consultProjectTeam(ThreadId.make("other"), runId, query)),
      );
      assert.isTrue(yield* Effect.isFailure(consultProjectTeam(thread, RunId.make("old"), query)));
      assert.equal(prepared, 0);
      assert.include(yield* ask(2, false), "evidence2");
      assert.isTrue(yield* Effect.isFailure(ask(1, false)));
      assert.include(yield* ask(0, true), "evidence3");
      assert.isTrue(yield* Effect.isFailure(ask(0, true)));
      assert.deepEqual(calls, ["worker", "worker", "advisor"]);
      yield* team.close;
      assert.isTrue(yield* Effect.isFailure(ask(1, false)));
    }),
  );
});

it("checks all supported caps and role combinations against the dispatch contract", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let cases = 0;
      for (let cap = 0; cap <= 12; cap++)
        for (const hasAdvisor of [false, true]) {
          for (const advisorRequested of [false, true])
            for (let n = -1; n <= 13; n++) {
              const observed: string[] = [];
              const team = yield* makeAutomaticTeam(thread, runId, {
                ...request,
                settings: {
                  ...request.settings,
                  preferredSubagentLimit: cap || 1,
                  subagentModelSelection: cap ? worker : null,
                  seniorAdvisorModelSelection: hasAdvisor ? advisor : null,
                },
                prepare: () =>
                  Effect.succeed(({ modelSelection }) =>
                    Effect.sync(() => {
                      observed.push(modelSelection.model);
                      return { report: "verified" };
                    }),
                  ),
              });
              yield* team.open;
              const valid = n >= 0 && n <= cap && (advisorRequested ? hasAdvisor : n > 0);
              assert.equal(yield* Effect.isSuccess(ask(n, advisorRequested)), valid);
              assert.deepEqual(
                observed,
                valid ? [...Array(n).fill("worker"), ...(advisorRequested ? ["advisor"] : [])] : [],
              );
              yield* team.close;
              cases++;
            }
        }
      assert.equal(cases, 780);
    }),
  );
});

it("rejects overlapping requests and interrupts in-flight work on turn closure", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const statuses: string[] = [];
      const team = yield* makeAutomaticTeam(thread, runId, {
        ...request,
        publish: (progress) =>
          Effect.sync(() => {
            statuses.push(progress.status);
          }),
        prepare: () =>
          Effect.succeed(() =>
            Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
          ),
      });
      yield* team.open;
      const pending = yield* ask(1, true).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      assert.isTrue(yield* Effect.isFailure(ask(1, true)));
      yield* team.close;
      assert.isTrue(yield* Effect.isFailure(Fiber.join(pending)));
      assert.deepEqual(statuses, ["running", "interrupted"]);
    }),
  );
});

it("never submits after revocation or duplicates a failed role", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      for (const active of [false, true]) {
        let calls = 0;
        const team = yield* makeAutomaticTeam(thread, runId, {
          ...request,
          active: Effect.succeed(active),
          prepare: () =>
            Effect.succeed(() => {
              calls++;
              return Effect.fail(unavailable);
            }),
        });
        yield* team.open;
        assert.isTrue(yield* Effect.isFailure(ask(1.5, false)));
        assert.isTrue(yield* Effect.isFailure(ask(1, true)));
        assert.isTrue(yield* Effect.isFailure(ask(1, true)));
        yield* team.close;
        assert.equal(calls, active ? 1 : 0);
      }
    }),
  );
});

it("delivers the same selected local skill to workers, advisor and chat adapters without loading history mentions", async () => {
  const state = await mkdtemp(join(tmpdir(), "project-skills-"));
  try {
    assert.isUndefined(await Effect.runPromise(loadSkillLibrary(state)));
    const root = join(state, "skills");
    await mkdir(root);
    const manifest = join(root, "library.json");
    await writeFile(manifest, JSON.stringify({ "../outside": [] }));
    assert.deepEqual(await Effect.runPromise(loadSkillLibrary(state)), []);
    await writeFile(manifest, JSON.stringify({ check: ["bug"], other: [] }));
    for (const name of ["check", "other"]) {
      await mkdir(join(root, name));
      await writeFile(
        join(root, name, "SKILL.md"),
        "---\nname: " + name + "\ndescription: Local skill\n---\nPrivate body for " + name,
      );
    }
    const library = await Effect.runPromise(loadSkillLibrary(state));
    assert.equal(library?.length, 2);
    const calls: string[] = [];
    await Effect.runPromise(
      runProjectTeam({
        ...request,
        library: library!,
        prepare: () =>
          Effect.succeed(({ prompt }) => {
            calls.push(prompt);
            return Effect.succeed({ report: "done" });
          }),
      }),
    );
    assert.equal(calls.length, 6);
    for (const prompt of calls) {
      assert.include(prompt, "Private body for check");
      assert.notInclude(prompt, "Private body for other");
    }
    const prefix = "Earlier: $other ";
    const input = {
      runtimePolicy: {},
      message: { text: prefix + "$check and $check" },
      inlineContextLength: prefix.length,
    } as ProviderAdapterTurnInput;
    for (const driver of ["codex", "claudeAgent", "opencode"]) {
      const turn = await Effect.runPromise(applySkillLibrary(input, driver, library!, []));
      assert.equal(turn.message.text, prefix + "skill check and skill check");
      assert.equal(turn.appContext?.[0]?.text.match(/Private body for check/g)?.length, 1);
      assert.notInclude(turn.appContext![0]!.text, "Private body for other");
      const disabled = await Effect.runPromise(
        applySkillLibrary(input, driver, library!, ["CHECK"]),
      );
      assert.notInclude(disabled.appContext![0]!.text, "Private body for check");
    }
    const snapshot = {
      skills: [{ name: "old", path: "other", enabled: true }],
      slashCommands: [{ name: "old" }, { name: "help" }],
    };
    const providers = ["codex", "claudeAgent", "opencode", "pi"].map((driver) => ({
      ...snapshot,
      driver,
      workspaceSnapshots: [snapshot],
    })) as unknown as ServerProvider[];
    for (const provider of libraryCatalog(library)(providers)) {
      for (const row of [provider, ...provider.workspaceSnapshots!]) {
        assert.deepEqual(
          row.skills.map((skill) => skill.name),
          ["check", "other"],
        );
        assert.deepEqual(row.slashCommands, [{ name: "help" }]);
      }
    }
    assert.equal(libraryCatalog(undefined)(providers), providers);
    await writeFile(
      join(root, "check", "SKILL.md"),
      "---\nname: check\ndescription: Local skill\n---\nUpdated instructions",
    );
    const steer = await Effect.runPromise(libraryContext(library!, "$check", "steer"));
    assert.include(steer.context, "Updated instructions");
    assert.equal(
      (await Effect.runPromise(libraryContext(library!, "no skills", "steer"))).context,
      "",
    );
  } finally {
    await rm(state, { recursive: true, force: true });
  }
});
