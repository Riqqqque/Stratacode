import { win32 as path } from "node:path";
import type { ShortcutDetails } from "electron";

interface Shortcuts {
  readShortcutLink(file: string): ShortcutDetails;
  writeShortcutLink(file: string, op: "update", details: ShortcutDetails): boolean;
}
const same = (a: string | undefined, b: string) =>
  !!a && path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();

// Only the registered per-user layout may repair links. A portable copy must
// never take them back when opened from an old download or a backup.
export function repairShortcuts(
  shell: Shortcuts,
  exe: string,
  local: string,
  roaming: string,
  desktop: string,
  icon: string,
  appUserModelId: string,
) {
  if (!local || !same(exe, path.join(local, "Programs", "Stratacode", "app", "Stratacode.exe")))
    return;
  const cwd = path.dirname(exe);
  for (const folder of [
    path.join(roaming, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar"),
    desktop,
    path.join(roaming, "Microsoft", "Windows", "Start Menu", "Programs"),
  ]) {
    const file = path.join(folder, "Stratacode.lnk");
    try {
      const link = shell.readShortcutLink(file);
      if (link.args || path.basename(link.target).toLowerCase() !== "stratacode.exe") continue;
      if (link.appUserModelId && link.appUserModelId !== appUserModelId) continue;
      if (
        same(link.target, exe) &&
        same(link.cwd, cwd) &&
        same(link.icon, icon) &&
        !link.iconIndex &&
        link.appUserModelId === appUserModelId
      )
        continue;
      shell.writeShortcutLink(file, "update", {
        target: exe,
        cwd,
        icon,
        iconIndex: 0,
        appUserModelId,
      });
    } catch {
      // Missing or locked links are normal. Never create a pin or block startup.
    }
  }
}
