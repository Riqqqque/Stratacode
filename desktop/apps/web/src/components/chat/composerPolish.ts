import {
  collectComposerContextReferences,
  isInsideMarkdownCode,
} from "@t3tools/shared/composerContextReferences";

/** A typed command only has meaning at an edge. Leave paths, examples and prose alone. */
export function polishCommandDraft(prompt: string): string | null {
  const start = /^\s*\/polish(?=\s|$)/i.exec(prompt);
  if (start) return prompt.slice(start[0].length).replace(/^(\r?\n|[ \t])/, "");
  const end = prompt.trimEnd();
  const index = end.length - "/polish".length;
  if (
    index <= 0 ||
    end.slice(index).toLowerCase() !== "/polish" ||
    !/\s/.test(end.charAt(index - 1)) ||
    isInsideMarkdownCode(end, index + 1)
  ) {
    return null;
  }
  return end.slice(0, index).trimEnd();
}

export function keepsPolishReferences(before: string, after: string): boolean {
  const previous = collectComposerContextReferences(before);
  const next = collectComposerContextReferences(after);
  return (
    previous.length === next.length &&
    previous.every((ref, index) => ref.source === next[index]?.source)
  );
}

const filler = /^(?:(?:um+|uh+|erm+|you know|okay|ok|hey)[,\s]+)+(?=\w)/i;
const request = /^(?:(?:please +)?(?:could|can|would) you (?:please )?|please +)(?=[a-z])/i;
const action =
  /^(?:add|allow|build|change|check|clean|create|debug|describe|design|do|don['’]t|ensure|explain|find|fix|help|implement|improve|include|keep|let|list|make|move|never|preserve|prevent|refactor|remove|replace|return|review|run|show|stop|support|test|update|use|verify|write)\b/i;

function cleanSentence(value: string): string {
  const trimmed = value.trim();
  const direct = trimmed.replace(filler, "").replace(request, "");
  if (!action.test(direct)) return trimmed;
  const text = direct.charAt(0).toUpperCase() + direct.slice(1);
  return /[a-z0-9]$/i.test(text) ? text + "." : text;
}

/** Refine ordinary prose only. Never reflow code, quoted content or Markdown blocks. */
export function polishDraft(draft: string): string {
  let fence = "";
  return draft
    .split("\n")
    .map((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence !== "") {
        if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
        return line;
      }
      if (marker) fence = marker;
      if (!/^[a-z]/i.test(line) || /[`"“”<>{}=[\]|\\_]/.test(line)) return line;
      const parts = line.split(/(?:[,;.!][ \t]+(?:and[ \t]+)?|[ \t]and[ \t]+)also,?[ \t]+/i);
      if (
        parts.length > 1 &&
        parts.every((part) => action.test(part.trim().replace(filler, "").replace(request, "")))
      ) {
        return parts.map((part) => "- " + cleanSentence(part)).join("\n");
      }
      return cleanSentence(line);
    })
    .join("\n");
}
