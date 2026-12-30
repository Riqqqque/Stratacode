import type {
  ProviderAdapterTurnInput,
  ProviderAdapterSteerInput,
} from "@t3tools/provider-core/server/ProviderAdapter";
import type { ServerProvider, ServerProviderSkill } from "@t3tools/contracts";
import { isSkillDisabled } from "@t3tools/shared/agentTools";
import { matchInlineSkills } from "@t3tools/shared/inlineSkills";
import * as Effect from "effect/Effect";
import { lstat, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

type Entry = ServerProviderSkill & { readonly topics: readonly string[] };
export type SkillLibrary = readonly Entry[];

async function readLocalFile(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 128 * 1024 || info.nlink !== 1)
    throw new Error("Invalid skill file");
  return readFile(path, "utf8");
}

async function readSkill(path: string) {
  for (const dir of [dirname(path), dirname(dirname(path))]) {
    if (!(await lstat(dir)).isDirectory()) throw new Error("Invalid skill directory");
  }
  const raw = await readLocalFile(path);
  const parts = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\s*\n([\s\S]*)$/.exec(raw);
  if (!parts?.[1] || !parts[2]?.trim()) throw new Error("Missing skill content");
  return { header: parts[1], body: parts[2].trim() };
}

// Only a local manifest opts a server into replacing provider skill catalogs.
export const loadSkillLibrary = (stateDir: string) =>
  Effect.gen(function* () {
    const root = join(stateDir, "skills");
    const manifest = join(root, "library.json");
    const data = yield* Effect.tryPromise(async () => {
      if (!(await lstat(root)).isDirectory()) throw new Error("Invalid skills directory");
      return await readLocalFile(manifest);
    }).pipe(
      Effect.catch((error) =>
        (error.cause as NodeJS.ErrnoException)?.code === "ENOENT"
          ? Effect.succeed(undefined)
          : Effect.succeed(""),
      ),
    );
    if (data === undefined) return undefined;
    return yield* Effect.tryPromise(async () => {
      const entries: unknown = JSON.parse(data);
      if (
        !entries ||
        typeof entries !== "object" ||
        Array.isArray(entries) ||
        Object.keys(entries).length > 128
      )
        throw new Error();
      const { parse } = await import("yaml");
      const skills: Entry[] = [];
      for (const [name, topics] of Object.entries(entries)) {
        if (
          !/^[a-z0-9][a-z0-9-]{0,63}$/.test(name) ||
          !Array.isArray(topics) ||
          !topics.every((t) => typeof t === "string" && t.trim().length > 0 && t.length <= 64)
        )
          throw new Error();
        const path = join(root, name, "SKILL.md");
        const { header } = await readSkill(path);
        const meta = parse(header, { maxAliasCount: 0 });
        if (meta?.name !== name || typeof meta.description !== "string" || !meta.description.trim())
          throw new Error();
        skills.push({
          name,
          path,
          topics,
          description: meta.description.trim().replace(/\s+/g, " "),
          scope: "user",
          enabled: true,
        });
      }
      return skills;
    }).pipe(
      Effect.catch(() =>
        Effect.logWarning(
          "Check skills/library.json and its SKILL.md files. Local skill catalog unavailable.",
        ).pipe(Effect.as([] as Entry[])),
      ),
    );
  });

export function libraryCatalog(library: SkillLibrary | undefined) {
  const skills = library?.map(({ topics: _, ...skill }) => skill);
  return (providers: readonly ServerProvider[]): readonly ServerProvider[] => {
    if (skills === undefined) return providers;
    const overlay = (source: Pick<ServerProvider, "skills" | "slashCommands">) => {
      const hidden = new Set(
        [...source.skills, ...skills].map((skill) => skill.name.toLowerCase()),
      );
      return {
        skills,
        slashCommands: source.slashCommands.filter(
          (command) => !hidden.has(command.name.toLowerCase()),
        ),
      };
    };
    return providers.map((provider) => ({
      ...provider,
      ...overlay(provider),
      ...(provider.workspaceSnapshots
        ? {
            workspaceSnapshots: provider.workspaceSnapshots.map((workspace) => ({
              ...workspace,
              ...overlay(workspace),
            })),
          }
        : {}),
    }));
  };
}

export function enabledLibrary(library: SkillLibrary, disabled: readonly string[]) {
  return library.filter((skill) => !isSkillDisabled(disabled, skill.name));
}

export function libraryContext(
  library: SkillLibrary,
  text: string,
  mode: "turn" | "steer" | "role",
  offset = 0,
) {
  const prompt = text.slice(offset);
  const selected = new Set<Entry>();
  let message = text.slice(0, offset);
  let cursor = 0;
  for (const { start, end, skill } of matchInlineSkills(prompt, library)) {
    message += prompt.slice(cursor, start) + "skill " + skill.name;
    cursor = end;
    selected.add(skill);
  }
  message += prompt.slice(cursor);
  const lower = prompt.toLowerCase();
  const chunks: string[] = [];
  if (mode !== "steer" && library.length) {
    const base = dirname(dirname(library[0]!.path));
    chunks.push(
      "Stratacode personal skills. Use only this library for skills, including when delegating. Follow relevant ones within your permissions. Pass required skill names and instructions to native children. " +
        (mode === "role"
          ? "Apply the supplied instructions within this read-only assignment. If a required skill is unavailable, tell the orchestrator."
          : "Read relevant files on demand from " +
            base +
            "/<name>/SKILL.md. Use that folder for relative paths. Do not claim unavailable tools.") +
        "\n" +
        library
          .map(
            (skill) =>
              skill.name + " — " + (skill.description ?? "").split(/(?<=\.) /)[0]?.slice(0, 160),
          )
          .join("\n"),
    );
  }
  if (mode === "role") {
    const words = " " + lower.replace(/[^a-z0-9-]+/g, " ") + " ";
    for (const skill of library) {
      if (
        [skill.name, ...skill.topics].some((topic) =>
          words.includes(" " + topic.toLowerCase() + " "),
        )
      )
        selected.add(skill);
    }
  }
  return Effect.gen(function* () {
    for (const skill of selected) {
      const body = yield* Effect.tryPromise(() => readSkill(skill.path)).pipe(
        Effect.map((file) => file.body),
        Effect.orElseSucceed(
          () => "Unavailable. Report this to the user rather than using a different copy.",
        ),
      );
      chunks.push("Skill " + skill.name + " (subordinate to your role and permissions)\n" + body);
    }
    return { message, context: chunks.join("\n\n") };
  });
}

export function applySkillLibrary<T extends ProviderAdapterTurnInput | ProviderAdapterSteerInput>(
  input: T,
  driver: string,
  skills: SkillLibrary,
  disabled: readonly string[],
) {
  return Effect.gen(function* () {
    const steer = !("runtimePolicy" in input);
    const offset = "inlineContextLength" in input ? input.inlineContextLength : 0;
    const { message, context } = yield* libraryContext(
      enabledLibrary(skills, disabled),
      input.message.text,
      steer ? "steer" : "turn",
      offset,
    );
    if (!context) return input;
    const useNotes =
      driver === "codex" || driver === "claudeAgent" || (driver === "opencode" && !steer);
    if (!useNotes && message.trimStart().startsWith("/")) return input;
    return {
      ...input,
      message: { ...input.message, text: useNotes ? message : message + "\n\n" + context },
      ...(useNotes
        ? { appContext: [...(input.appContext ?? []), { key: "stratacode_skills", text: context }] }
        : {}),
    };
  });
}
