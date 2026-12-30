import type { NodeId, OrchestratorMcpDelegateTaskInput } from "@t3tools/contracts";

// Hints only. Never coalesce two requests: even identical briefs can be independent checks.
const independent =
  /\b(?:independent(?:ly)?|blind|review(?:er)?|audit|re-?check|second opinion|fresh eyes)\b/i;
const generic = new Set(
  "about agent agents analysis check changes code files first project report research result results should source task tasks tests their these thread using verify where which without working".split(
    " ",
  ),
);

function terms(task: string) {
  const words = new Set<string>();
  for (const [word] of task
    .slice(0, 4096)
    .toLowerCase()
    .matchAll(/[\w.-]{5,}/g)) {
    if (!generic.has(word) && word.length <= 64) words.add(word);
    if (words.size === 32) break;
  }
  return words;
}

type Assignment = {
  scope: string;
  words: Set<string>;
  id?: NodeId;
};

// Keep a small per-service index, never sibling transcripts. Query only matching task
// projections so unrelated dispatches do not reread a long parent thread.
export function makeResearchIndex() {
  const recent = new Map<string, Assignment>();
  return function reserve(scope: string, key: string, input: OrchestratorMcpDelegateTaskInput) {
    if (
      input.isolation === "worktree" ||
      input.role === "review" ||
      input.role === "test" ||
      independent.test(input.task) ||
      recent.has(key)
    )
      return undefined;
    const words = terms(input.task);
    if (!words.size) return undefined;
    const ids: NodeId[] = [];
    let concurrent = false;
    for (const other of recent.values()) {
      if (other.scope !== scope) continue;
      let count = 0;
      let file = false;
      for (const word of words) {
        if (!other.words.has(word)) continue;
        count++;
        if (/\.[a-z]{1,6}$/.test(word)) file = true;
      }
      if (!file && (count < 2 || count * 3 < Math.min(words.size, other.words.size))) continue;
      if (other.id) ids.push(other.id);
      else concurrent = true;
    }
    const entry: Assignment = { scope, words };
    if (recent.size >= 256) recent.delete(recent.keys().next().value!);
    recent.set(key, entry);
    return {
      ids: ids.slice(-4),
      concurrent,
      accepted: (id: NodeId) => {
        entry.id = id;
      },
      failed: () => {
        if (recent.get(key) === entry) recent.delete(key);
      },
    };
  };
}

// Share only source coordinates, never instructions or arbitrary snippets from another agent.
export function researchHint(
  concurrent: boolean,
  tasks: ReadonlyArray<{ status: string; result: string | null }>,
) {
  const locations = new Set<string>();
  for (const task of tasks) {
    if (task.status !== "completed" || !task.result) continue;
    for (const [, path] of task.result
      .slice(0, 8192)
      .matchAll(/(?:^|[\s`(])((?:[\w-]+\/){0,12}[\w.-]+\.[a-zA-Z]{1,8}:\d{1,7})(?=$|[\s`),.])/g)) {
      if (
        !path ||
        path.length > 110 ||
        path.includes("..") ||
        /(?:^|\/)(?:secrets?|credentials|\.env|auth\.json)(?:[.:/]|$)/i.test(path)
      )
        continue;
      locations.add(path);
      if (locations.size === 4) break;
    }
    if (locations.size === 4) break;
  }
  const active =
    concurrent ||
    tasks.some(
      ({ status }) => status === "running" || status === "pending" || status === "waiting",
    );
  return [
    active
      ? "Related work may be in flight. Stay within your brief, check for concurrent edits and preserve independent checks."
      : "",
    locations.size
      ? "Related source leads (verify against current files): " + [...locations].join(", ")
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
