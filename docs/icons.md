# Updating the Windows icon

The desktop executable uses [icons/icon.ico](../icons/icon.ico). Both shortcuts point to the stable portable build. Windows may still display an older cached icon after a successful build.

## Change the artwork

Use PowerShell 7.2 or later and ImageMagick 7 from the project root. Use a trusted, self-contained, square SVG or PNG with transparency and at least 256 pixels per side. The default is [icons/cloud.svg](../icons/cloud.svg). Keep the source file in `icons/`.

```powershell
pwsh -NoProfile -File tools/Update-Icon.ps1 -Action Generate
pwsh -NoProfile -File tools/Update-Icon.ps1
```

The first command generates 16, 20, 24, 32, 40, 48, 64, 96, 128 and 256 px images. The second checks all ten sizes and the complete ICO hash. Append `-Source icons/alternate.png` to both commands to use alternate artwork. For a permanent design change, update the default source file or the script default as well.

When working in an isolated Strata copy, review the source changes and regenerate in the original checkout before building. Each checkout keeps its own history of generated icons. The welcome animation is separate artwork in `ui/index.html` and `ui/team.css`.

## Build and verify

Use the normal Windows build and test procedure. Cargo watches the generated ICO through `build.rs`. Keep the installed executable at `dist/Stratacode.exe`. The project build and portable installation are separate steps. The icon helper never installs an executable.

After an authorized installation, close the old window and use a normal Windows PowerShell 7 terminal. A packaged terminal may see a private copy of the shortcut directory.

```powershell
pwsh -NoProfile -File tools/Update-Icon.ps1 -Action Refresh
pwsh -NoProfile -File tools/Update-Icon.ps1 -Action VerifyInstalled
```

Refresh checks both shortcut targets, the embedded large and small images and both known shortcut icon files. It backs up previous artwork, updates both existing aliases in place and tells Windows to refresh their image indices. It leaves the shortcuts, pin order and Explorer process intact. VerifyInstalled performs the checks without changing the aliases or asking Windows to refresh. Inspect the actual desktop shortcut and taskbar button after reopening. A successful file check alone cannot prove the displayed icon changed.

The helper uses [SHUpdateImage](https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shupdateimagew) with the original image indices and [ExtractIconEx](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-extracticonexw) to check the executable.

## Recovery

For an existing managed icon, Generate prints the previous SHA-256 and stores the original ICO in `.local/icon-history/<hash>.ico`. Keep that folder for future changes. An unknown replacement file or an unexpected shortcut target stops the operation. Inspect the file before resolving the mismatch. Never point the script at another installation.

To revert, restore the previous source artwork and run Generate again. Check its hash against the saved copy. Restore the matching executable using the release backup or rebuild and reinstall with authorization, then run Refresh and VerifyInstalled. If shell notification was interrupted, retry Refresh with the matching installed executable.
