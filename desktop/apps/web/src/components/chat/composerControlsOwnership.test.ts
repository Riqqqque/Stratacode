import { describe, expect, it } from "vite-plus/test";

import { resolveComposerControlsOwnership } from "./composerControlsOwnership";

const base = {
  shownInStrip: false,
  collapsed: false,
  measuredHiddenBlockCount: 0,
};

describe("resolveComposerControlsOwnership", () => {
  it("keeps the current permissions visible even at the default", () => {
    const result = resolveComposerControlsOwnership(base);
    expect(result).toMatchObject({
      accessDisplay: "label",
      showModeBlock: true,
      pickerOwnsModeShortcut: false,
    });
  });
  it("uses one control on narrow screens and new chats", () => {
    expect(resolveComposerControlsOwnership({ ...base, collapsed: true }).accessDisplay).toBe(
      "icon",
    );
    expect(resolveComposerControlsOwnership({ ...base, shownInStrip: true }).showModeBlock).toBe(
      false,
    );
    expect(
      resolveComposerControlsOwnership({ ...base, measuredHiddenBlockCount: 1 })
        .overflowShowsPermissions,
    ).toBe(true);
  });
});
