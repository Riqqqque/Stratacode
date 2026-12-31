import { spawn, spawnSync } from "node:child_process";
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
$ready = [IO.Path]::Combine($stage,'ready')
$reopen = [IO.Path]::Combine($stage,'reopen')
$hold = $null
function Move-UpdateDirectory([string]$source, [string]$destination) {
  $until = [DateTime]::UtcNow.AddSeconds(90)
  for ($attempt = 0; ; $attempt++) {
    try { [IO.Directory]::Move($source, $destination); return }
    catch {
      $code = $_.Exception.GetBaseException().HResult -band 65535
      if ($code -notin 5,32,33 -or [DateTime]::UtcNow -ge $until -or [IO.Directory]::Exists($destination)) { throw }
      if ($attempt -eq 0) {
        [IO.File]::AppendAllText($log, 'Waiting for Windows to release the application files.' + [Environment]::NewLine)
      }
      Start-Sleep -Milliseconds ([Math]::Min(1000,100 + 100 * $attempt))
      Assert-Regular $source
    }
  }
}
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
function Initialize-Archive {
  # Keep the verified archive open while extracting. One managed loop avoids a
  # PowerShell pipeline and multiple method dispatches per file and ancestor.
  Add-Type -ReferencedAssemblies 'System.dll','System.Core.dll','System.IO.Compression.dll','System.Drawing.dll','System.Windows.Forms.dll' -TypeDefinition @'
using System;
using System.IO;
using System.Windows.Forms;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

public static class StratacodeArchive {
  static int done;
  static volatile int total;
  static volatile bool swapping;
  public static void Swapping() { swapping = true; }
  public static void ShowOnRequest(string reopen, bool requested) {
    var thread = new System.Threading.Thread(() => {
      try {
        System.Threading.Thread.Sleep(350);
        while (!requested && !File.Exists(reopen)) System.Threading.Thread.Sleep(120);
        using (var form = new UpdateNotice()) {
          form.Text = "Stratacode";
          form.FormBorderStyle = FormBorderStyle.FixedDialog;
          form.ControlBox = false;
          form.ShowInTaskbar = true;
          form.StartPosition = FormStartPosition.Manual;
          var screen = Screen.PrimaryScreen;
          foreach (var candidate in Screen.AllScreens) if (!candidate.Primary) { screen = candidate; break; }
          var area = screen.WorkingArea;
          form.ClientSize = new System.Drawing.Size(406,114);
          form.Location = new System.Drawing.Point(area.Left+(area.Width-form.Width)/2,area.Top+(area.Height-form.Height)/2);
          form.BackColor = System.Drawing.Color.FromArgb(28,29,33);
          form.ForeColor = System.Drawing.Color.White;
          var title = new Label { Left=22, Top=17, AutoSize=true, Text="Updating Stratacode" };
          var bar = new ProgressBar { Left=24, Top=48, Width=358, Height=9 };
          var info = new Label { Left=22, Top=74, AutoSize=true, ForeColor=System.Drawing.Color.LightGray };
          form.Controls.AddRange(new Control[] { title,bar,info });
          using (var timer = new System.Windows.Forms.Timer { Interval=150 }) {
            timer.Tick += (s,e) => {
              var count = total;
              bar.Value = count == 0 ? 0 : Math.Min(100,System.Threading.Volatile.Read(ref done)*100/count);
              title.Text = swapping ? "Finishing the update" : "Checking update files";
              info.Text = (swapping ? "" : bar.Value + "%   ") + "Stratacode will open automatically.";
            };
            timer.Start();
            Application.Run(form);
          }
        }
      } catch { /* An unavailable desktop cannot block installation. */ }
    });
    thread.IsBackground = true;
    thread.SetApartmentState(System.Threading.ApartmentState.STA);
    thread.Start();
  }
  sealed class UpdateNotice : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
  }
  public static string Proof(string root) {
    var dirs = new System.Collections.Generic.Stack<string>();
    var files = new System.Collections.Generic.List<string>();
    dirs.Push(root);
    while (dirs.Count != 0) {
      var names = Directory.GetFileSystemEntries(dirs.Pop());
      Array.Sort(names, StringComparer.Ordinal);
      foreach (var file in names) {
        var attr = File.GetAttributes(file);
        if ((attr & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException("Linked entry");
        if ((attr & FileAttributes.Directory) != 0) dirs.Push(file);
        else files.Add(file);
      }
    }
    total = files.Count;
    var results = new string[files.Count];
    var options = new System.Threading.Tasks.ParallelOptions { MaxDegreeOfParallelism = 2 };
    System.Threading.Tasks.Parallel.For(0, files.Count, options, i => {
      using (var stream = new FileStream(files[i], FileMode.Open, FileAccess.Read, FileShare.Read, 131072, FileOptions.SequentialScan))
      using (var sha = new SHA256Cng()) {
        results[i] = BitConverter.ToString(sha.ComputeHash(stream));
        System.Threading.Interlocked.Increment(ref done);
      }
    });
    var record = new System.Text.StringBuilder();
    for (int i = 0; i < files.Count; ++i) record.Append(files[i]).Append(':').AppendLine(results[i]);
    using (var sha = new SHA256Cng())
      return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(record.ToString()))).Replace("-", "");
  }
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
}
function Get-Proof {
  Assert-Layout $next
  $exe = [IO.Path]::Combine($next, 'Stratacode.exe')
  if ([Diagnostics.FileVersionInfo]::GetVersionInfo($exe).ProductVersion -ne $env:SC_VERSION) { throw 'Wrong update version' }
  return [StratacodeArchive]::Proof($next)
}
function Assert-DriverFolder([string]$folder) {
  # Older update ZIPs reserve both locations. Keep rejecting unrelated files
  # even when the incoming archive includes the same top-level folder.
  $parts = @('umdlogs')
  $allowed = @('Stratacode-Update.txt')
  if ([IO.Path]::GetFileName($folder) -eq '%PROGRAMDATA%') {
    $parts = @('NVIDIA Corporation','NVIDIA App','UXD')
    $allowed += 'Log.Stratacode.exe.log'
  }
  foreach ($part in $parts) {
    $entries = [IO.Directory]::GetFileSystemEntries($folder)
    if ($entries.Length -eq 0) { return }
    if ($entries.Length -ne 1 -or [IO.Path]::GetFileName($entries[0]) -ne $part) { throw 'Unexpected driver directory contents' }
    $folder = $entries[0]
    Assert-Regular $folder
  }
  foreach ($entry in [IO.Directory]::GetFileSystemEntries($folder)) {
    Assert-Regular $entry
    if (![IO.File]::Exists($entry) -or [IO.Path]::GetFileName($entry) -notin $allowed) { throw 'Unexpected driver log contents' }
  }
}
function Assert-Portable {
  Assert-Layout $live
  foreach ($name in [IO.Directory]::GetFileSystemEntries($live)) {
    Assert-Regular $name
    if ([IO.Path]::GetFileName($name) -eq 'debug.log' -and [IO.File]::Exists($name)) { continue }
    if ([IO.Path]::GetFileName($name) -in @('NVIDIA Corporation','%PROGRAMDATA%')) {
      Assert-DriverFolder $name
      continue
    }
    $other = [IO.Path]::Combine($next, [IO.Path]::GetFileName($name))
    if (![IO.File]::Exists($other) -and ![IO.Directory]::Exists($other)) { throw 'Use a dedicated Stratacode folder' }
  }
}
function Open-Stratacode {
  # The request can arrive while proof verification or rollback is in progress.
  if (!$requested -and ![IO.File]::Exists($reopen)) { return }
  try {
    Assert-Layout $live
    $app = [IO.Path]::Combine($live, 'Stratacode.exe')
    # A process started from here inherits this helper's minimal environment, which has
    # no APPDATA or usable PATHEXT. Ask the running desktop to open the app instead.
    foreach ($name in @([Environment]::GetEnvironmentVariables().Keys)) {
      if ($name -like 'SC_*') { [Environment]::SetEnvironmentVariable($name, $null) }
    }
    try {
      $handle = 0
      $desktop = (New-Object -ComObject Shell.Application).Windows().FindWindowSW([ref]0, [ref]$null, 8, [ref]$handle, 1)
      $desktop.Document.Application.ShellExecute($app, '', $live, 'open', 1)
    } catch {
      Start-Process -FilePath ([IO.Path]::Combine($env:SystemRoot, 'explorer.exe')) -ArgumentList ('"' + $app + '"')
    }
  } catch {
    [IO.File]::AppendAllText($log, 'Reopen Stratacode manually.' + [Environment]::NewLine)
  }
}
$ownerExited = $false
$requested = $false
$canOpen = $true
try {
  Assert-Regular $stage
  Initialize-Archive
  if ($env:SC_ACTION -eq 'prepare') {
    Assert-Layout $live
    Assert-Regular $env:SC_ZIP
    [StratacodeArchive]::Expand($env:SC_ZIP,$env:SC_DIGEST,$stage,$next)
    Assert-Portable
    [Console]::WriteLine((Get-Proof))
    exit 0
  }
  $owner = [Diagnostics.Process]::GetProcessById([int]$env:SC_OWNER)
  Assert-Portable
  if ([IO.Directory]::Exists($backup)) { throw 'Backup already exists' }
  [IO.File]::AppendAllText($log, 'Waiting for Stratacode to exit.' + [Environment]::NewLine)
  $notice = @{
    executable = [IO.Path]::Combine($live, 'Stratacode.exe')
    helper = $PID
    version = $env:SC_VERSION
    proof = $env:SC_PROOF
  } | ConvertTo-Json -Compress
  # Windows drops this write lock if shutdown kills the helper. The next launch
  # can then resume the transaction without trusting a recycled process ID.
  $hold = [IO.File]::Open($ready, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
  $bytes = [Text.Encoding]::UTF8.GetBytes($notice)
  $hold.Write($bytes, 0, $bytes.Length)
  $hold.Flush()
  $owner.WaitForExit()
  $ownerExited = $true
  $timer = [Diagnostics.Stopwatch]::StartNew()
  $restart = [IO.Path]::Combine($stage, 'relaunch')
  $requested = [IO.File]::Exists($restart) -and [IO.File]::GetLastWriteTimeUtc($restart) -gt [DateTime]::UtcNow.AddMinutes(-1)
  try { [StratacodeArchive]::ShowOnRequest($reopen,$requested) } catch { }
  Assert-Regular $stage
  Assert-Portable
  if ((Get-Proof) -ne $env:SC_PROOF) { throw 'Update changed after verification' }
  [IO.File]::AppendAllText($log, 'Verified files in ' + $timer.ElapsedMilliseconds + ' ms.' + [Environment]::NewLine)
  if ([IO.File]::Exists([IO.Path]::Combine($stage,'keep-current'))) { throw 'Kept the current version for startup.' }
  [StratacodeArchive]::Swapping()
  Move-UpdateDirectory $live $backup
  $canOpen = $false
  try {
    Move-UpdateDirectory $next $live
    Assert-Layout $live
    $canOpen = $true
  } catch {
    if ([IO.Directory]::Exists($live) -and ![IO.Directory]::Exists($next)) { Move-UpdateDirectory $live $next }
    Move-UpdateDirectory $backup $live
    $canOpen = $true
    throw
  }
  [IO.File]::AppendAllText($log, 'Installed ' + $env:SC_VERSION + [Environment]::NewLine)
} catch {
  [IO.File]::AppendAllText($log, 'Update failed. ' + $_.Exception.Message + [Environment]::NewLine)
  # The reopened app offers a retry with an explanation instead of failing silently.
  if ($ownerExited) { try { [IO.File]::WriteAllText([IO.Path]::Combine($stage,'failed'), $env:SC_VERSION) } catch { } }
  exit 1
} finally {
  if ($env:SC_ACTION -eq 'arm') {
    try { if ($hold) { $hold.Dispose(); [IO.File]::Delete($ready) } } finally {
      if ($ownerExited -and $canOpen) { Open-Stratacode }
    }
  }
}
`;

// Use a new Windows process group with its own console. A child sharing the caller's
// console can be torn down during quit before it can finish the swap.
const launch = String.raw`
$ErrorActionPreference = 'Stop'
$ready = [IO.Path]::Combine($env:SC_STAGE,'ready')
$p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -WindowStyle Hidden -PassThru -ArgumentList '-NoLogo -NoProfile -NonInteractive -Command "& ([scriptblock]::Create($env:SC_SCRIPT))"'
while (!$p.WaitForExit(100)) {
  if ([IO.File]::Exists($ready)) { [Console]::WriteLine('ready'); exit 0 }
}
exit 1
`;

const powershell = (systemRoot: string) =>
  path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const flags = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];

function helperEnv(systemRoot: string, variables: Record<string, string>) {
  return {
    SystemRoot: systemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    SC_SCRIPT: helper,
    SC_OWNER: String(process.pid),
    ...variables,
  };
}

/** Re-arm a verified stage before the app opens. The helper checks every file again. */
export function resumePortableInstall(args: {
  stage: string;
  live: string;
  version: string;
  proof: string;
}): boolean {
  const systemRoot = process.env.SystemRoot;
  if (process.platform !== "win32" || !systemRoot) return false;
  const result = spawnSync(powershell(systemRoot), [...flags, launch], {
    cwd: args.stage,
    windowsHide: true,
    timeout: 20_000,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: helperEnv(systemRoot, {
      SC_STAGE: args.stage,
      SC_LIVE: args.live,
      SC_VERSION: args.version,
      SC_ACTION: "arm",
      SC_PROOF: args.proof,
    }),
  });
  return result.status === 0 && result.stdout.trim() === "ready";
}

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
      const child = spawn(powershell(systemRoot), [...flags, action === "arm" ? launch : helper], {
        cwd: stage,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
        env: helperEnv(systemRoot, {
          SC_STAGE: stage,
          SC_LIVE: live,
          SC_ZIP: args.archive,
          SC_DIGEST: digest,
          SC_VERSION: args.version,
          SC_ACTION: action,
          SC_PROOF: proof,
        }),
      });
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
        // A postponed quit can be requested again. The helper only honors a recent request.
        await fs.writeFile(path.join(stage, "relaunch"), "1");
      },
      discard,
    };
  } catch (error) {
    await discard().catch(() => {});
    throw error;
  }
}
