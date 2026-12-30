import { expect, it, vi } from "vite-plus/test";
import { repairShortcuts } from "./WindowsShortcuts.ts";
const exe = "C:/Local/Programs/Stratacode/app/Stratacode.exe";
const calls = (target: string, overrides = {}, active = exe) => {
  const shell = {
    readShortcutLink: vi.fn(() => ({ target, ...overrides })),
    writeShortcutLink: vi.fn(() => true),
  };
  const run = () =>
    repairShortcuts(shell, active, "C:/Local", "C:/Roaming", "C:/Desktop", "C:/icon.ico", "app");
  return { shell, run };
};
it("moves an old pin and updates the other two links once", () => {
  const { shell, run } = calls("D:/dist/Stratacode.exe");
  run();
  expect(shell.writeShortcutLink).toHaveBeenCalledTimes(3);
  expect(shell.writeShortcutLink).toHaveBeenCalledWith(
    expect.stringContaining("TaskBar"),
    "update",
    {
      target: exe,
      icon: "C:/icon.ico",
      iconIndex: 0,
      cwd: "C:/Local/Programs/Stratacode/app",
      appUserModelId: "app",
    },
  );
});
it("updates a changed icon and avoids repeat writes", () => {
  const details = {
    cwd: "C:/Local/Programs/Stratacode/app",
    appUserModelId: "app",
    icon: "C:/old.ico",
  };
  const { shell, run } = calls(exe, details);
  run();
  expect(shell.writeShortcutLink).toHaveBeenCalledTimes(3);
  shell.readShortcutLink.mockReturnValue({ target: exe, ...details, icon: "C:/icon.ico" } as {
    target: string;
  });
  run();
  expect(shell.writeShortcutLink).toHaveBeenCalledTimes(3);
});
it("never creates missing pins or lets the portable build reclaim them", () => {
  for (const { shell, run } of [
    calls(exe, {}, "D:/dist/Stratacode.exe"),
    calls(exe, { args: "custom" }),
    calls(exe, { appUserModelId: "other" }),
    calls("C:/other.exe"),
  ]) {
    run();
    expect(shell.writeShortcutLink).not.toHaveBeenCalled();
  }
  const { shell, run } = calls(exe);
  shell.readShortcutLink.mockImplementationOnce(() => {
    throw Error("missing");
  });
  run();
  expect(shell.writeShortcutLink).toHaveBeenCalledTimes(2);
});
