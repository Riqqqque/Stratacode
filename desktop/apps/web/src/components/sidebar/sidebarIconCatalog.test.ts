import { describe, expect, it } from "vite-plus/test";
import { iconCatalog, searchIcons } from "./sidebarIconCatalog";

describe("sidebar icon catalog", () => {
  it("keeps stable unique IDs and complete picker entries", () => {
    expect(iconCatalog.length).toBeGreaterThanOrEqual(200);
    expect(new Set(iconCatalog.map((item) => item.name)).size).toBe(iconCatalog.length);
    expect(new Set(iconCatalog.map((item) => item.group)).size).toBeGreaterThanOrEqual(10);
    expect(iconCatalog.every(({ name, icon, label, group }) => name && icon != null && label && group)).toBe(
      true,
    );
    expect(searchIcons("   ")).toBe(iconCatalog);
  });

  it.each([
    ["finance", "Wallet"],
    ["Server", "Server"],
    ["homework", "GraduationCap"],
    ["PC", "Monitor"],
    ["RAM", "MemoryStick"],
    ["PC-case", "PcCase"],
    ["  GIT   BRANCH ", "GitBranch"],
    ["café", "Coffee"],
    ["databasebackup", "DatabaseBackup"],
  ])("ranks %s by title, stable ID and topic", (query, expected) => {
    expect(searchIcons(query)[0]?.name).toBe(expected);
  });

  it.each([
    ["sevrer", "Server"],
    ["homewrk", "GraduationCap"],
    ["finannce", "Wallet"],
    ["keyboerd", "Keyboard"],
  ])("finds %s with a single typo", (query, expected) => {
    expect(searchIcons(query).map(({ name }) => name)).toContain(expected);
  });

  it("requires every term and preserves catalog order after filtering", () => {
    expect(searchIcons("server setup").map(({ name }) => name)).toContain("ServerCog");
    expect(searchIcons("server homework")).toEqual([]);
    expect(searchIcons("zzzxxx")).toEqual([]);
    expect(searchIcons("")[0]?.name).toBe("Folder");
  });
});
