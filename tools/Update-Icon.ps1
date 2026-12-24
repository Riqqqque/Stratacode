#requires -Version 7.2
[CmdletBinding()]
param(
    [ValidateSet('Check','Generate','VerifyInstalled','Refresh')]
    [string]$Action = 'Check',
    [ValidatePattern('^icons[\\/][A-Za-z0-9][A-Za-z0-9_. -]*\.(svg|png)$')]
    [string]$Source = 'icons/cloud.svg'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$icon = Join-Path $root 'icons/icon.ico'
$history = Join-Path $root '.local/icon-history'
$initial = '4A9A05B5267F67629F297E6A13B88EB1209CAC12F55599FCD2635997BF104FC3'

function Assert-RegularPath([string]$Path) {
    $entry = [IO.FileInfo]::new($Path)
    if ($entry.FullName -notmatch '^[a-z]:\\') { throw 'Use a local Windows checkout.' }
    while ($entry) {
        if (Test-Path -LiteralPath $entry.FullName) {
            $file = Get-Item -LiteralPath $entry.FullName -Force
            if ($file.LinkType -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Refusing a linked path at $($entry.Name)."
            }
        }
        $entry = [IO.Directory]::GetParent($entry.FullName)
    }
}
function Get-IconHash([string]$Path) {
    Assert-RegularPath $Path
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}
function Assert-ManagedIcon([string]$Hash) {
    if ($Hash -eq $initial) { return }
    $record = Join-Path $history "$Hash.ico"
    if (!(Test-Path -LiteralPath $record) -or (Get-IconHash $record) -ne $Hash) {
        throw 'Unrecognized icon. Preserve it and restore the last generated file before updating.'
    }
}
function Save-Icon([string]$Path, [string]$Hash) {
    $record = Join-Path $history "$Hash.ico"
    if (!(Test-Path -LiteralPath $record)) { [IO.File]::Copy($Path,$record,$false) }
    if ((Get-IconHash $record) -ne $Hash) { throw 'Icon history mismatch.' }
}
function Set-ManagedIcon([string]$Target, [string]$Previous, [string]$Next) {
    $stage = "$Target.$([guid]::NewGuid()).tmp"
    [IO.File]::Copy((Join-Path $history "$Next.ico"),$stage,$false)
    try {
        if ((Get-IconHash $stage) -ne $Next) { throw 'Staging failed.' }
        if ($Previous) {
            if ((Get-IconHash $Target) -ne $Previous) { throw 'Icon changed during update.' }
            [IO.File]::Move($stage,$Target,$true)
        } else {
            [IO.File]::Move($stage,$Target)
        }
    } finally {
        if ([IO.File]::Exists($stage)) { Assert-RegularPath $stage; [IO.File]::Delete($stage) }
    }
}

Assert-RegularPath $icon
Assert-RegularPath $history
if ($Action -in 'Check','Generate') {
    $inputFile = Join-Path $root $Source
    Assert-RegularPath $inputFile
    $file = Get-Item -LiteralPath $inputFile
    if ($file.Length -gt 8MB -or $file.PSIsContainer) { throw 'Choose an SVG or PNG under 8 MiB.' }
    $magick = (Get-Command magick.exe -CommandType Application | Select-Object -First 1).Source
    $temp = Join-Path $root "icons/$([guid]::NewGuid()).ico"
    $limits = '-limit','thread','1','-limit','memory','128MiB','-limit','map','128MiB','-limit','disk','0'
    try {
        & $magick @limits -background none $inputFile -depth 8 -define 'icon:auto-resize=256,128,96,64,48,40,32,24,20,16' -compress none $temp
        if ($LASTEXITCODE) { throw 'Icon generation failed.' }
        $sizes = & $magick identify @limits -format '%wx%h ' $temp
        $expected = '256x256 128x128 96x96 64x64 48x48 40x40 32x32 24x24 20x20 16x16'
        if ($LASTEXITCODE -or "$sizes".Trim() -ne $expected) { throw 'Expected ten square Windows icon sizes.' }
        $next = Get-IconHash $temp
        $old = if (Test-Path -LiteralPath $icon) { Get-IconHash $icon }
        if ($old -ne $next) {
            if ($Action -eq 'Check') { throw 'The ICO is missing or stale. Run again with -Action Generate.' }
            if ($old) { Assert-ManagedIcon $old }
            [void][IO.Directory]::CreateDirectory($history)
            if ($old) { Save-Icon $icon $old; Write-Output "Previous icon saved as .local/icon-history/$old.ico" }
            Save-Icon $temp $next
            Set-ManagedIcon $icon $old $next
        }
        Write-Output "Verified 10 sizes in icons/icon.ico from $Source ($next)"
    } finally {
        if ([IO.File]::Exists($temp)) { Assert-RegularPath $temp; [IO.File]::Delete($temp) }
    }
    return
}

# Keep the two existing icon paths stable. Windows can retain the older alias.
$exe = Join-Path $root 'dist/Stratacode.exe'
$aliases = @('Stratacode-Contour-036.ico','Stratacode-Prompt-031.ico') | ForEach-Object { Join-Path $root "dist/$_" }
$links = @(
    (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Stratacode.lnk')
    (Join-Path $env:APPDATA 'Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar/Stratacode.lnk')
)
Assert-RegularPath $exe
$next = Get-IconHash $icon
Assert-ManagedIcon $next
$old = @{}
foreach ($path in $aliases) {
    $old[$path] = Get-IconHash $path
    Assert-ManagedIcon $old[$path]
}
$shell = New-Object -ComObject WScript.Shell
foreach ($path in $links) {
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Expected Stratacode desktop and taskbar shortcuts.' }
    $link = $shell.CreateShortcut($path)
    if ($link.TargetPath -ne $exe -or $link.IconLocation -notin @("$($aliases[0]),0","$($aliases[1]),0","$exe,0")) {
        throw 'Shortcut belongs to a different installation or uses a custom icon.'
    }
}

Add-Type -AssemblyName System.Drawing
if (!('StrataIconShell' -as [type])) {
    Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class StrataIconShell {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    public struct Info {
        public IntPtr hIcon;
        public int index;
        public uint attributes;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=260)] public string name;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=80)] public string type;
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)] public static extern uint ExtractIconEx(string path,int n,out IntPtr large,out IntPtr small,uint count);
    [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h);
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SHGetFileInfo(string path,uint attr,out Info info,int size,uint flags);
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)] public static extern void SHUpdateImage(string path,int n,uint flags,int index);
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)] public static extern void SHChangeNotify(int evt,uint flags,string path,IntPtr unused);
    public static int Index(string path) {
        Info fi;
        if (SHGetFileInfo(path,0,out fi,Marshal.SizeOf(typeof(Info)),0x4000)==IntPtr.Zero || fi.index<=0)
            throw new Exception("Missing Shell icon index.");
        return fi.index;
    }
}
'@
}
function Assert-EmbeddedIcon([string]$Path, [string]$SourceIcon) {
    $large = $small = [IntPtr]::Zero
    try {
        $count = [StrataIconShell]::ExtractIconEx($Path,0,[ref]$large,[ref]$small,1)
        if ($count -in 0,[uint32]::MaxValue -or $large -eq [IntPtr]::Zero -or $small -eq [IntPtr]::Zero) {
            throw 'Cannot extract both executable icons.'
        }
        foreach ($handle in $large,$small) {
            $image = [Drawing.Icon]::FromHandle($handle)
            $reference = $expected = $bitmap = $null
            try {
                $reference = [Drawing.Icon]::new($SourceIcon,$image.Width,$image.Height)
                $expected = $reference.ToBitmap()
                $bitmap = $image.ToBitmap()
                for ($x = 0; $x -lt $bitmap.Width; $x++) {
                    for ($y = 0; $y -lt $bitmap.Height; $y++) {
                        if ($bitmap.GetPixel($x,$y).ToArgb() -ne $expected.GetPixel($x,$y).ToArgb()) {
                            throw 'The installed icon differs. Rebuild and install the executable first.'
                        }
                    }
                }
            } finally {
                foreach ($part in $reference,$expected,$bitmap,$image) { if ($part) { $part.Dispose() } }
            }
        }
    } finally {
        foreach ($handle in $large,$small) { [void][StrataIconShell]::DestroyIcon($handle) }
    }
}
Assert-EmbeddedIcon $exe $icon
if ($Action -eq 'Refresh') {
    $indices = @{}
    [void][IO.Directory]::CreateDirectory($history)
    Save-Icon $icon $next
    foreach ($path in $aliases) {
        $indices[$path] = [StrataIconShell]::Index($path)
        Save-Icon $path $old[$path]
    }
    $changed = @()
    try {
        foreach ($path in $aliases) {
            if ($old[$path] -eq $next) { continue }
            Set-ManagedIcon $path $old[$path] $next
            $changed += $path
        }
    } catch {
        foreach ($path in $changed) { Set-ManagedIcon $path $next $old[$path] }
        throw
    }
    foreach ($path in $aliases) { [StrataIconShell]::SHUpdateImage($path,0,0,$indices[$path]) }
    foreach ($path in ($aliases + $links + $exe)) {
        [StrataIconShell]::SHChangeNotify(0x2000,0x1005,$path,[IntPtr]::Zero)
    }
    Start-Process -FilePath "$env:SystemRoot\System32\ie4uinit.exe" -ArgumentList '-show' -WindowStyle Hidden -Wait
}
foreach ($path in $aliases) {
    if ((Get-IconHash $path) -ne $next) { throw 'Shortcut artwork is stale. Use -Action Refresh after installation.' }
}
Write-Output 'Executable icon, shortcut paths and icon files match. Inspect the visible taskbar button separately.'
