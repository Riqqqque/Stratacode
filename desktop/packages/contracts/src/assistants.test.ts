import { describe, expect, it } from "vite-plus/test";
import { assistantSites, isAssistantDestination } from "./assistants.ts";
describe("Assistant browser partitions", () => {
  it("keeps each site and its sign-in separate", () => {
    expect(new Set(assistantSites.map((x) => x.partition)).size).toBe(3);
    for (const site of assistantSites) {
      expect(isAssistantDestination(site, site.url)).toBe(true);
      expect(isAssistantDestination(site, "https://accounts.google.com/login")).toBe(true);
      for (const other of assistantSites)
        if (other !== site) expect(isAssistantDestination(site, other.url)).toBe(false);
      for (const target of [
        "bad",
        "https://chatgpt.com.invalid",
        "file:///example",
        "https://chatgpt.com:8888",
        "http://grok.com/",
        "https://fake@claude.ai/",
        "grokbot://app/v1/prompt?text=example",
      ])
        expect(isAssistantDestination(site, target)).toBe(false);
    }
  });
});
