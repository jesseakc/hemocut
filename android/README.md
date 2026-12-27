# Hemocut Android APK (WebView shell)

A tiny (~105 KB) native Android app that launches the mobile-first Hemocut PWA
full-screen, with a home-screen icon, native file picker for media uploads and
a one-tap **Start server in Termux** button.

- **Package:** `dev.hemocut.app` · **minSdk 26** (Android 8.0+) · **targetSdk 34**
- **Signed sideload build** (not on Google Play) — v2 + v3 APK signatures.

> **What it is (honest scope):** this APK is a thin WebView client. The editor,
> Blood engine, ffmpeg and OpenCode Go Director all run in the **Hemocut studio
> server**, either on the phone in Termux (`http://127.0.0.1:8787`) or on a
> computer on the same network (`http://<computer-ip>:8787`). The APK does not
> bundle Node, ffmpeg or the engine.

<p align="center">
  <img src="../docs/assets/android-apk-setup.webp" width="270" alt="Hemocut APK setup screen">
  &nbsp;&nbsp;
  <img src="../docs/assets/android-apk-stage.webp" width="270" alt="Hemocut editor running in the APK">
</p>

*Verified on an Android 14 (API 34) emulator: install, connect to a LAN server,
relaunch with the saved URL, native photo-picker upload into a project, back
menu (Reload / Change server / Exit) and the missing-Termux message.*

## Install

Download `hemocut-0.1.0-android.apk` from the release page and open it on the
phone (allow *Install unknown apps* for your browser/files app when prompted),
or with USB debugging:

```sh
adb install -r hemocut-0.1.0-android.apk
```

## Use

1. Start a Hemocut server:
   - **On the phone:** install the Termux phone bundle (see
     [`../phone/README.md`](../phone/README.md)) once, then open the Hemocut app
     and tap **Start server in Termux**. If Termux allows external commands
     (`allow-external-apps=true` in `~/.termux/termux.properties`), the app
     starts `~/hemocut/start-hemocut.sh --no-open` in the background and opens
     the editor as soon as `/api/health` answers. Otherwise it opens Termux so
     you can run `sh ~/hemocut/start-hemocut.sh` and then tap **Connect**.
   - **On a computer:** `cd studio && BLOODCUT_HOST=0.0.0.0 npm start`, then
     enter `http://<computer-ip>:8787` on the app's setup screen.
2. The app remembers the last healthy server URL and reconnects on next launch.
   Press **Back** in the editor to reload, change server, or exit.
3. The server URL must be `http://` or `https://`; cleartext LAN HTTP is allowed
   for local servers. Links to other sites open in the system browser, and
   export downloads are handed to the system browser so the file lands in
   *Downloads*. Tap a media slot in Hemocut to open Android's document picker
   and upload photos/videos.

**Security:** Hemocut v0.1 has no login or rate limits. Keep the server on
`127.0.0.1` (on-device Termux default) or on a trusted LAN / behind
Tailscale/WireGuard — never port-forward it to the public internet.

## Build from source

No Gradle needed — the build uses the Android SDK command-line tools directly:

```sh
bash android/build-apk.sh        # -> dist/hemocut-0.1.0-android.apk (+ .sha256)
```

Requirements:

- Android SDK platform **android-35** (`platforms/android-35/android.jar`) and
  **build-tools 35.0.0** (`aapt2`, `d8`, `zipalign`, `apksigner`). Installed here
  under `~/Android/Sdk` via `sdkmanager`.
- JDK 17 (`javac`, `keytool`) — default `~/Android/jdk17`, override `JAVA_HOME`.
- `python3` (adds `classes.dex` to the aapt2 APK).

Signing: the first build generates a local keystore at
`~/.android/hemocut-release.jks` (alias `hemocut`, default passphrase
`hemocut-local`; override with `HEMOCUT_KEYSTORE`, `HEMOCUT_KEYSTORE_PASS`,
`HEMOCUT_KEY_ALIAS`). Keep that keystore to ship updates that install over the
old APK. It is **not** committed to the repo — this is a self-signed sideload
key, not a Play Store identity.

## Layout

```
android/
  AndroidManifest.xml            package, permissions, launcher activity
  src/dev/hemocut/app/MainActivity.java
                                 setup screen, health check, Termux start,
                                 WebView + file chooser + download handling
  res/mipmap-*/ic_launcher*.png  launcher icon (legacy + adaptive foreground)
  res/mipmap-anydpi-v26/ic_launcher.xml
  res/values/colors.xml
  build-apk.sh                   aapt2 -> javac -> d8 -> zipalign -> apksigner
```
