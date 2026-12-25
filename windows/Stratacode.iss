; Build from the public Windows package. Keep uninstall metadata outside the
; replaceable app directory so install-on-exit can swap that directory intact.
#ifndef PackageDir
  #error Supply /DPackageDir with the full path to the public Stratacode folder
#endif
#define AppVersion GetStringFileInfo(PackageDir + "\Stratacode.exe", "ProductVersion")
#if AppVersion == ""
  #error The packaged executable must have a product version
#endif
#if !FileExists(PackageDir + "\resources\app.asar") || !FileExists(PackageDir + "\resources\server.asar") || !FileExists(PackageDir + "\resources\openrouter\pi.cmd")
  #error The public package is incomplete
#endif

[Setup]
AppId=Stratacode.Desktop
AppName=Stratacode
AppVersion={#AppVersion}
AppPublisher=Rique
AppPublisherURL=https://github.com/Riqqqque/Stratacode
AppUpdatesURL=https://github.com/Riqqqque/Stratacode/releases/latest
DefaultDirName={localappdata}\Programs\Stratacode
DefaultGroupName=Stratacode
DisableDirPage=yes
DisableProgramGroupPage=yes
AllowNoIcons=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SetupIconFile=..\icons\icon.ico
UninstallDisplayIcon={app}\app\Stratacode.exe
WizardStyle=modern
OutputDir=..\.local\installer
OutputBaseFilename=Stratacode-Setup
Compression=lzma2/fast
CompressionThreads=2
SolidCompression=yes
CloseApplications=no
RestartApplications=no
VersionInfoVersion={#AppVersion}
VersionInfoDescription=Stratacode for Windows

[Tasks]
Name: desktopicon; Description: "Create a &desktop shortcut"

[Files]
Source: "{#PackageDir}\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{userprograms}\Stratacode"; Filename: "{app}\app\Stratacode.exe"; WorkingDir: "{app}\app"; Check: not WizardNoIcons
Name: "{userdesktop}\Stratacode"; Filename: "{app}\app\Stratacode.exe"; WorkingDir: "{app}\app"; Tasks: desktopicon

[Run]
Filename: "{app}\app\Stratacode.exe"; Description: "Open Stratacode"; Flags: nowait postinstall skipifsilent

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Exe: String;
  Installed, Candidate: Int64;
begin
  Result := '';
  Exe := ExpandConstant('{app}\app\Stratacode.exe');
  if not FileExists(Exe) then Exit;
  if GetPackedVersion(Exe, Installed) and StrToVersion('{#AppVersion}', Candidate)
     and (ComparePackedVersion(Installed, Candidate) > 0) then
    Result := 'A newer version of Stratacode is already installed.';
end;
