import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import {
  insertionIndex,
  moveFolderChat,
  setFolderPin,
  orderFolderChats,
  ProjectChatOrders,
} from "./projectChatOrder";

it("moves a project to either edge without shifting the target in the wrong direction", () => {
  expect(insertionIndex(2, 0, "before")).toBe(0);
  expect(insertionIndex(2, 0, "after")).toBe(1);
  expect(insertionIndex(0, 2, "before")).toBe(1);
  expect(insertionIndex(0, 2, "after")).toBe(2);
  expect(insertionIndex(0, -1, "after")).toBe(0);
});

it("keeps an inactive main chat locked above new work across restart, without touching another project", () => {
  const other = setFolderPin([], "Other", "remote:main", true);
  const pinned = setFolderPin(other, "Atlas", "local:main", true);
  const initial = ["local:main", "new", "a", "b"];
  const moved = moveFolderChat(pinned, "Atlas", initial, "b", "new", "before");
  const restored = Schema.decodeUnknownSync(ProjectChatOrders)(JSON.parse(JSON.stringify(moved)));
  const order = restored.find((o) => o.project === "Atlas");
  expect(orderFolderChats(["a", "b", "local:main", "new", "newer"], order, (v) => v)).toEqual([
    "local:main",
    "newer",
    "b",
    "new",
    "a",
  ]);
  expect(moveFolderChat(restored, "Atlas", initial, "b", "local:main", "before")).toBe(restored);
  expect(moveFolderChat(restored, "Atlas", initial, "local:main", "a", "after")).toBe(restored);
  expect(restored[0]).toEqual(other[0]);
  const unpinned = setFolderPin(restored, "Atlas", "local:main", false);
  expect(unpinned[1]?.pinned).toEqual([]);
});

it("lets pins reorder among themselves while retaining hidden chats", () => {
  const saved = [
    { project: "a", pinned: ["first", "hidden", "last"], order: ["three", "four", "five"] },
  ];
  const pins = moveFolderChat(
    saved,
    "a",
    ["first", "last", "three", "five"],
    "first",
    "last",
    "after",
  );
  const moved = moveFolderChat(
    pins,
    "a",
    ["last", "first", "three", "five"],
    "three",
    "five",
    "after",
  );
  expect(moved[0]).toEqual({
    project: "a",
    pinned: ["last", "hidden", "first"],
    order: ["five", "four", "three"],
  });
  expect(moveFolderChat(saved, "a", ["first"], "first", "elsewhere", "after")).toBe(saved);
});
