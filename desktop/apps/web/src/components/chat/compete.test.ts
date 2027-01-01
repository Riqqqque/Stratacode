import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  competeCandidatePrompt,
  competeDraftError,
  competeObjective,
  competitionReview,
} from "./compete";

const first = {
  threadId: ThreadId.make("first"),
  selection: { instanceId: ProviderInstanceId.make("one"), model: "selected" },
};
const second = {
  threadId: ThreadId.make("second"),
  selection: { instanceId: ProviderInstanceId.make("two"), model: "alternate" },
};

describe("/compete", () => {
  it("requires explicit model choices, rejects duplicate slots and preserves a multiline task", () => {
    const text = "  /COMPETE\nFix the parser\nKeep the format. ";
    expect(competeObjective(text)).toBe("Fix the parser\nKeep the format.");
    expect(competeDraftError(text, null)).toContain("Shift-click");
    expect(competeDraftError(text, [])).toContain("Shift-click");
    expect(competeDraftError(text, [first.selection])).toContain("Shift-click");
    expect(competeDraftError(text, [first.selection, first.selection])).toContain("distinct");
    expect(competeDraftError(text, [first.selection, second.selection])).toBeNull();
    expect(competeDraftError("/compete  ", [first.selection, second.selection])).toContain(
      "Describe",
    );
  });

  it.each(["/competer Task", "Discuss /compete", "/persistent Test", "Task\n/compete"])(
    "leaves ordinary input alone: %s",
    (prompt) => {
      expect(competeObjective(prompt)).toBeNull();
      expect(competeDraftError(prompt, null)).toBeNull();
    },
  );

  it("separates candidates from the review, preserving the exact request", () => {
    const prompt = competeCandidatePrompt("Fix the parser\nKeep the format.");
    expect(prompt).toContain("assigned worktree");
    expect(prompt).toContain("exact checks");
    expect(prompt).toMatch(/Fix the parser\nKeep the format\.$/u);
    expect(prompt).not.toContain("strata_thread_read");
    const review = competitionReview([first, second]);
    expect(review?.selection).toBe(first.selection);
    expect(review?.threadId).toBe(first.threadId);
    expect(review?.text).toContain("Candidate 2 thread second");
    expect(review?.text).not.toContain("thread first");
    expect(review?.text).toContain("strata_thread_wait");
    expect(review?.text).toContain("strata_thread_read");
    expect(review?.text).toContain("provisional or inconclusive");
  });

  it("never replaces a failed reviewer or retries a partially confirmed fanout", () => {
    expect(competitionReview([])).toBeNull();
    expect(competitionReview([first])).toBeNull();
    expect(competitionReview([first, null])).toBeNull();
    expect(competitionReview([null, second])).toBeNull();
    expect(competitionReview([first, second, null])).toBeNull();
    expect(competitionReview([first, first])).toBeNull();
  });
});
