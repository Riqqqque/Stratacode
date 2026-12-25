import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";

// No shell interpolation, elevation, or execution-policy changes. The helper must run
// outside the portable folder so the OS releases it when Electron exits.
const helper = String.raw`
$ErrorActionPreference = 'Stop'
$stage = $env:SC_STAGE
$live = $env:SC_LIVE
$next = [IO.Path]::Combine($stage, 'Stratacode')
$backup = [IO.Path]::Combine($stage, 'previous')
$log = [IO.Path]::Combine($stage, 'update.log')
$sha = [Security.Cryptography.SHA256]::Create()
function Assert-Regular([string]$name) {
  while ($name) {
    if ([IO.File]::GetAttributes($name) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked path' }
    $name = [IO.Path]::GetDirectoryName($name)
  }
}
function Assert-Layout([string]$dir) {
  foreach ($entry in @('Stratacode.exe', 'resources\app.asar', 'resources\server.asar', 'resources\openrouter\pi.cmd')) {
    $name = [IO.Path]::Combine($dir, $entry)
    Assert-Regular $name
    if (![IO.File]::Exists($name)) { throw 'Incomplete installation' }
  }
}
function Expand-Release {
  Assert-Regular $env:SC_ZIP
  # Keep the verified archive open while extracting. One managed loop avoids a
  # PowerShell pipeline and multiple method dispatches per file and ancestor.
  Add-Type -ReferencedAssemblies 'System.dll','System.IO.Compression.dll' -TypeDefinition @'
using System;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

public static class StratacodeArchive {
  private static readonly Regex UnsafeName = new Regex(
    @"[\\:\x00-\x1f\x22<>|?*]|//|[. ](/|$)|/(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|/|$)",
    RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
  public static void Expand(string file, string digest, string stage, string root) {
    using (var input = File.OpenRead(file))
    using (var sha = SHA256.Create()) {
      if (!String.Equals(BitConverter.ToString(sha.ComputeHash(input)).Replace("-", ""), digest,
          StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Wrong ZIP digest");
      input.Position = 0;
      using (var zip = new ZipArchive(input, ZipArchiveMode.Read)) {
        if (zip.Entries.Count > 40000) throw new InvalidDataException("Too many files");
        long remaining = 3L << 30;
        var buffer = new byte[131072];
        foreach (var entry in zip.Entries) {
          string name = entry.FullName;
          int kind = (entry.ExternalAttributes >> 16) & 0xf000;
          if (!name.StartsWith("Stratacode/", StringComparison.Ordinal) ||
              (entry.ExternalAttributes & 1024) != 0 || (kind != 0 && kind != 0x8000 && kind != 0x4000) ||
              UnsafeName.IsMatch(name)) throw new InvalidDataException("Unsafe ZIP entry");
          string dest = Path.GetFullPath(Path.Combine(stage, name));
          if (!dest.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Invalid ZIP path");
          if (name.EndsWith("/", StringComparison.Ordinal)) continue;
          if (entry.Length < 0 || entry.Length > (1L << 30) || entry.Length > remaining)
            throw new InvalidDataException("Update too large");
          remaining -= entry.Length;
          string parent = Path.GetDirectoryName(dest);
          Directory.CreateDirectory(parent);
          for (string dir = parent; !String.IsNullOrEmpty(dir); dir = Path.GetDirectoryName(dir))
            if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0)
              throw new InvalidDataException("Linked path");
          using (var src = entry.Open())
          using (var output = File.Open(dest, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
            int count;
            long left = entry.Length;
            while ((count = src.Read(buffer, 0, buffer.Length)) > 0) {
              if (count > left) throw new InvalidDataException("Invalid file size");
              output.Write(buffer, 0, count);
              left -= count;
            }
            if (left != 0) throw new InvalidDataException("Truncated entry");
          }
        }
      }
    }
  }
}
'@
  [StratacodeArchive]::Expand($env:SC_ZIP,$env:SC_DIGEST,$stage,$next)
}
function Get-Proof {
  Assert-Layout $next
  $exe = [IO.Path]::Combine($next, 'Stratacode.exe')
  if ([Diagnostics.FileVersionInfo]::GetVersionInfo($exe).ProductVersion -ne $env:SC_VERSION) { throw 'Wrong update version' }
  $dirs = [Collections.Generic.Stack[string]]::new()
  $dirs.Push($next)
  $record = [Text.StringBuilder]::new()
  while ($dirs.Count) {
    $names = [IO.Directory]::GetFileSystemEntries($dirs.Pop())
    [array]::Sort($names, [StringComparer]::Ordinal)
    foreach ($name in $names) {
      $attr = [IO.File]::GetAttributes($name)
      if ($attr -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked entry' }
      if ($attr -band [IO.FileAttributes]::Directory) { $dirs.Push($name); continue }
      $s = [IO.File]::OpenRead($name)
      try { [void]$record.AppendLine($name + ':' + [BitConverter]::ToString($sha.ComputeHash($s))) }
      finally { $s.Dispose() }
    }
  }
  return [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($record.ToString()))).Replace('-','')
}
function Assert-Portable {
  Assert-Layout $live
  foreach ($name in [IO.Directory]::GetFileSystemEntries($live)) {
    Assert-Regular $name
    if ([IO.Path]::GetFileName($name) -eq 'debug.log' -and [IO.File]::Exists($name)) { continue }
    $other = [IO.Path]::Combine($next, [IO.Path]::GetFileName($name))
    if (![IO.File]::Exists($other) -and ![IO.Directory]::Exists($other)) { throw 'Use a dedicated Stratacode folder' }
  }
}
try {
  Assert-Regular $stage
  if ($env:SC_ACTION -eq 'prepare') {
    Assert-Layout $live
    Expand-Release
    Assert-Portable
    [Console]::WriteLine((Get-Proof))
    exit 0
  }
  $owner = [Diagnostics.Process]::GetProcessById([int]$env:SC_OWNER)
  Assert-Portable
  if ([IO.Directory]::Exists($backup)) { throw 'Backup already exists' }
  [IO.File]::AppendAllText($log, 'Waiting for Stratacode to exit.' + [Environment]::NewLine)
  [IO.File]::WriteAllText([IO.Path]::Combine($stage,'ready'),'1')
  $owner.WaitForExit()
  Assert-Regular $stage
  Assert-Portable
  if ((Get-Proof) -ne $env:SC_PROOF) { throw 'Update changed after verification' }
  for ($i=0; ; $i++) {
    try { [IO.Directory]::Move($live, $backup); break }
    catch { if ($i -ge 20) { throw }; Start-Sleep -Milliseconds 250 }
  }
  try { [IO.Directory]::Move($next, $live) }
  catch {
    [IO.Directory]::Move($backup, $live)
    throw
  }
  [IO.File]::AppendAllText($log, 'Installed ' + $env:SC_VERSION + [Environment]::NewLine)
  # Ask Explorer to launch in the normal desktop environment. Never inherit
  # the updater's restricted environment, or reopen after a later manual quit.
  $marker = [IO.Path]::Combine($stage, 'relaunch')
  if ([IO.File]::Exists($marker) -and [IO.File]::GetLastWriteTimeUtc($marker) -gt [DateTime]::UtcNow.AddMinutes(-1)) {
    try {
      $app = [IO.Path]::Combine($live, 'Stratacode.exe')
      Assert-Regular $app
      (New-Object -ComObject Shell.Application).ShellExecute($app, '', $live, 'open', 1)
    } catch {
      [IO.File]::AppendAllText($log, 'Reopen Stratacode manually.' + [Environment]::NewLine)
    }
  }
} catch {
  [IO.File]::AppendAllText($log, 'Update failed. ' + $_.Exception.Message + [Environment]::NewLine)
  exit 1
}
`;

// Use a new Windows process group with its own console. A child sharing the caller's
// console can be torn down during quit before it can finish the swap.
const launch = String.raw`
$ErrorActionPreference = 'Stop'
$ready = [IO.Path]::Combine($env:SC_STAGE,'ready')
$p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -WindowStyle Hidden -PassThru -ArgumentList ('-NoLogo -NoProfile -NonInteractive -Command "' + $env:SC_SCRIPT + '"')
while (!$p.WaitForExit(100)) {
  if ([IO.File]::Exists($ready)) { [Console]::WriteLine('ready'); exit 0 }
}
exit 1
`;

export async function preparePortableInstall(args: {
  archive: string;
  executable: string;
  version: string;
  sha256: string;
}) {
  const live = path.dirname(path.resolve(args.executable));
  const digest = args.sha256.replace(/^sha256:/i, "");
  const systemRoot = process.env.SystemRoot;
  if (
    process.platform !== "win32" ||
    !systemRoot ||
    !path.isAbsolute(args.executable) ||
    !path.isAbsolute(args.archive) ||
    !/^[A-Z]:\\/i.test(live) ||
    path.dirname(live) === live ||
    path.basename(args.executable).toLowerCase() !== "stratacode.exe" ||
    !/^\d+\.\d+\.\d+$/.test(args.version) ||
    !/^[0-9a-f]{64}$/i.test(digest)
  )
    throw new Error("Invalid Windows update parameters.");
  const stage = await fs.mkdtemp(path.join(path.dirname(live), ".stratacode-update-"));
  const original = await fs.realpath(stage);
  const run = (action: "prepare" | "arm", proof = "") =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(
        path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          action === "arm" ? launch : helper,
        ],
        {
          cwd: stage,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"],
          env: {
            SystemRoot: systemRoot,
            TEMP: process.env.TEMP,
            TMP: process.env.TMP,
            SC_SCRIPT: helper,
            SC_STAGE: stage,
            SC_LIVE: live,
            SC_ZIP: args.archive,
            SC_DIGEST: digest,
            SC_OWNER: String(process.pid),
            SC_VERSION: args.version,
            SC_ACTION: action,
            SC_PROOF: proof,
          },
        },
      );
      let result = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (text: string) => {
        result += text;
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (action === "arm" && code === 0 && result.trim() === "ready") {
          resolve("ready");
        } else if (action === "prepare" && code === 0 && /^[0-9A-F]{64}$/.test(result.trim())) {
          resolve(result.trim());
        } else {
          reject(
            new Error(
              "Could not stage this update. Use a separate writable Stratacode folder or install the ZIP manually.",
            ),
          );
        }
      });
    });
  let armed = false;
  const discard = async () => {
    // Refuse to remove a swapped, relocated or linked stage. Only an unarmed
    // directory returned by mkdtemp can be disposable; backups are permanent.
    if (
      armed ||
      (await fs.realpath(stage)) !== original ||
      path.dirname(stage) !== path.dirname(live)
    )
      return;
    const children = await fs.readdir(stage);
    if (children.some((child) => !["Stratacode", "update.log"].includes(child))) return;
    await fs.rm(stage, { recursive: true, force: true });
  };
  try {
    const proof = await run("prepare");
    return {
      stage,
      arm: async () => {
        if (armed) return;
        armed = true;
        try {
          await run("arm", proof);
        } catch (error) {
          armed = false;
          throw error;
        }
      },
      requestRelaunch: async () => {
        if (!armed || (await fs.realpath(stage)) !== original) throw new Error("Update not ready.");
        await fs.writeFile(path.join(stage, "relaunch"), "1", { flag: "wx" });
      },
      discard,
    };
  } catch (error) {
    await discard().catch(() => {});
    throw error;
  }
}
