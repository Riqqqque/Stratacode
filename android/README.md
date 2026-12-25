# Stratacode for Android

This Android 9+ companion connects to the responsive workspace served by Stratacode. Your computer keeps the projects, credentials for providers, tools and running processes. The phone needs network access to that computer and a current Android System WebView.

## Install and update

Get the [signed APK](https://github.com/Riqqqque/Stratacode/releases/download/v0.5.9/Stratacode-Android.apk) from GitHub. Use **Check for updates** in the app menu to look for a newer signed release. Android asks before installation. A personal debug build must be uninstalled once before installing the public version. This clears the local pairing.

For access away from home, run Tailscale on both devices and pair with the Tailscale IPv4 address. Switching away from an existing Wi-Fi address requires a new pairing link.

## Connect

1. On the computer open **Settings → Sharing & access**. Choose a reachable endpoint. If you need to enable **Network access**, finish any active work first because changing that setting can restart the server.
2. Select **Create link**. Grant only the access the phone needs. A pairing code grants access to the computer. Keep it private.
3. On Android tap **Scan pairing QR code** or paste the complete pairing link. Compare the destination with the computer before you continue. For a manual connection, enter the server address with its scheme and port, then enter the one-time code on the server’s pairing screen.
4. Keep the computer awake. On Windows you can right-click the tray icon and select **Keep running on close**.

Prefer a trusted HTTPS endpoint. Local HTTP is supported for private numeric IPv4 addresses and shared address space used by private overlays. HTTP does not encrypt the traffic. Use only on a network you trust. Do not forward an unencrypted port to the internet. Loopback addresses refer to the phone and will not connect to your PC.

The Android app verifies the destination of the desktop’s direct links and recognizes hosted pairing wrappers. It opens the computer directly and lets the workspace exchange the one-time code. It stores the selected origin in preferences and keeps the paired browser session in the app’s WebView. Pairing another computer clears the previous session. Use the top-right menu to reconnect or forget a computer. For lost devices revoke the client in **Sharing & access** on the computer.

## Away from home

Connect both devices to your private Tailscale network. In **Sharing & access**, choose the computer’s Tailscale address before creating a pairing link. If you previously paired over home Wi-Fi, use **Pair again or change computer** once with the new link. The app remembers one address, so leave Tailscale connected at home as well. Keep the desktop awake and running.

## Updates

Open the top-right menu and select **Check for updates**. This contacts the public GitHub release API only when requested. It works even if the computer is offline. If a newer Android release is available, tap **Download APK** and open the file to install it. Android requires the same signing identity for an in-place update. The desktop supplies the workspace interface separately.

## Development

Use JDK 21, Android SDK 37 and the included Gradle wrapper. Run from this directory.

```powershell
.\gradlew.bat --no-daemon --max-workers=2 assembleDebug testDebugUnitTest lintDebug
```

The local test APK is in `app/build/outputs/apk/debug/`. Debug signing is for personal testing. Future in-place updates require the same signing identity. No store account, hosted build or external update system is required.

The QR scanner uses ZXing Android Embedded and ZXing Core. See the Apache 2.0 license in `app/src/main/assets/`. The server supplies the web interface and its separate notices.
