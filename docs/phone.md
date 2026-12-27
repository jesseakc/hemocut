# Using Hemocut from your phone

Hemocut is built mobile-first: the same PWA is the primary editor, with a touch timeline, bottom navigation and bottom-sheet inspector. Today the server (studio + engine) runs on a computer and the phone talks to it over the network. Running everything on the phone is an experimental path below.

## Path A — phone browser + server on your laptop/desktop (recommended today)

1. On the machine with the engine built:

   ```sh
   cd studio
   BLOODCUT_HOST=0.0.0.0 BLOODCUT_PORT=8787 npm start
   ```

   The startup banner prints the engine, ffmpeg, AI and data status. The server listens on every IPv4 interface; there is **no login in v0.1**.

2. Find the machine's LAN address (`hostname -I` on Linux, `ipconfig getifaddr en0` on macOS) and open `http://<lan-ip>:8787` on your phone (same Wi-Fi).
3. **Install it**: in Chrome on Android choose *Add to Home screen / Install app*; on iOS Safari use *Share → Add to Home Screen*. The manifest gives it a standalone window, icon and splash colour. The app shell is precached by the service worker (note: service workers require a secure context — they work on `http://localhost` on the server itself; on a plain-`http` LAN address the app still works, but offline shell caching/installability may be limited by the browser. Tap the icon from the home screen for a full-screen experience).
4. **Connect OpenCode Go**: gear icon → paste your API key → Save. The key stays on the computer; the phone only gets a configured badge.
5. Edit: the stage, timeline, 3D panel and Director all work at phone width. Uploads from the phone's photo picker go straight to the server's `data/media/<project>/` folder.

**Security for Path A:** anyone who can reach port 8787 can open projects, spend your Go allowance and delete projects. Use it only on a trusted home/office network, or do not expose the port to the internet. For remote use, put the server behind a private overlay network (Tailscale, WireGuard, ZeroTier) rather than a public port forward; Tailscale's HTTPS name also gives you a secure context for full PWA installation. Bind to `127.0.0.1` and tunnel if you need remote access.

### Phone tips

- Landscape is supported at any width; in portrait the stage and timeline each get their own tab.
- Timeline gestures: tap a clip to inspect, drag a clip to move it, drag its edges (when selected) to trim, drag it vertically onto another compatible track, drag the red playhead grip or scrub the ruler to seek, pinch/scroll the timeline horizontally, use the −/+ zoom buttons for finer cuts.
- Auto-scroll follows the playhead during playback; pause to scroll freely.
- **Media Favorites**: tap the star on a media card to keep your best shots at hand, then switch the Media panel to **Favorites** to show only starred clips (tap the star again to remove it).
- **4K UHD 60 fps** is the default project format: the preview stays at 768 px wide on the phone (60 fps playback was measured at a 390×844 viewport) while exports render full 3840×2160 frames on the server. Export defaults to the project's native resolution/fps — pick 1080p or 720p (and 30/24/12 fps) in the Export sheet for quicker drafts. A 12 s procedural 4K60 demo takes about a minute on a 12-core desktop CPU; uploaded video in a 4K60 export is re-read from the original and takes longer.
- Exports are rendered on the server, so closing the phone screen does not cancel a running job (reopen Export to see it again while the job is in memory; finished files remain in `data/projects/<id>/exports/`). 4K60 exports with uploaded video can temporarily use several GB on the **server's** disk for master frames (bounded by `BLOODCUT_MASTER_TMP_BUDGET_MB`, default 6144; cleaned up when the job ends).
- Keep the server's ffmpeg installed for uploads and exports; without it you can still cut, animate and preview, but media import/export buttons explain what's missing.

## Path B — everything on the phone (Termux, prebuilt bundle)

**Fastest on-device launch:** download the [`phone-v0.1` bundle](https://github.com/jesseakc/hemocut/releases/tag/phone-v0.1)
(Android arm64 `hemocut-engine` + Node studio + launcher, ~745 KB):

```sh
# Termux from F-Droid or GitHub releases (not Play Store)
pkg install -y nodejs ffmpeg curl tar
mkdir -p ~/hemocut && cd ~/hemocut
curl -fL -o hemocut-phone-bundle.tar.gz \
  https://github.com/jesseakc/hemocut/releases/download/phone-v0.1/hemocut-phone-bundle.tar.gz
curl -fL -O https://github.com/jesseakc/hemocut/releases/download/phone-v0.1/SHA256SUMS.txt
sha256sum -c SHA256SUMS.txt
tar -xzf hemocut-phone-bundle.tar.gz --strip-components=1
sh start-hemocut.sh
```

Then open **http://127.0.0.1:8787** in Chrome → **Add to Home screen**. Run
`termux-wake-lock` so Android keeps the server alive; set **1080p/720p 30 fps**
for drafts on-device. The launcher can also open Chrome for you
(`termux-open-url`) and installs `nodejs`/`ffmpeg` via `pkg` if missing. See
[`phone/README.md`](../phone/README.md) for details and LAN options.

The two building blocks behind that bundle, with different maturity:

1. **Blood on Android.** [blood-android](https://github.com/jesseakc/blood-android) documents cross-compiling Blood programs to `android-arm64` with the Android NDK and running the compiler on-device. With the NDK you can build an Android ARM64 engine binary from this repo on a computer (on-device 4K60 exports will be much slower than on a desktop — use 1080p/720p drafts on the phone and keep 4K60 masters for a server):

   ```sh
   cd engine
   blood build hemocut.main --target android-arm64 -o ../bin/hemocut-engine-android
   ```

   (Not exercised by this repo's CI yet; see blood-android's docs for the NDK setup and verify on your device.)
2. **Studio in Termux.** Install Node ≥ 20 and ffmpeg (`pkg install nodejs ffmpeg`), copy/point the server at the engine binary (`BLOODCUT_ENGINE=/path/to/hemocut-engine`), run `node server.mjs`, and open `http://127.0.0.1:8787` in the phone browser. The server binds to localhost by default, so nothing is exposed. Performance and storage depend on the device; proxies are capped at 640×360 / 12 fps to keep CPU rendering practical.

This path is for tinkerers today; expect to report rough edges (and PRs are welcome).

## Path C — Android APK (WebView shell)

There is a small native Android APK (`dev.hemocut.app`, ~105 KB, Android 8+)
that gives Hemocut a real home-screen icon and full-screen WebView:

- Download `hemocut-0.1.0-android.apk` from the
  [`apk-v0.1` release](https://github.com/jesseakc/hemocut/releases/tag/apk-v0.1)
  and open it on the phone (allow installing unknown apps), or `adb install -r`.
- It opens on a setup screen with the server URL (default
  `http://127.0.0.1:8787`) and a **Start server in Termux** button. With the
  Termux phone bundle unpacked to `~/hemocut` and `allow-external-apps=true` in
  `~/.termux/termux.properties`, the button starts the on-device server and
  connects automatically; otherwise it opens Termux and shows the one command.
- It also connects to a Path A server on your computer: enter
  `http://<computer-ip>:8787`.
- Native file picker for media uploads; export downloads are handed to the
  system browser. Links to other sites open in the browser.

**Scope:** the APK is a WebView client, not a bundled runtime — Node, ffmpeg,
the Blood engine and the Director still live in the studio server. The JNI
"everything inside the APK" version (engine + decoder) is the long-term
roadmap; v0.1 deliberately keeps ffmpeg server-side. Build and signing details:
[`../android/README.md`](../android/README.md).

- iPhone: use the PWA; there is no native iOS plan yet.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Phone can't load the page | Server started with `BLOODCUT_HOST=0.0.0.0`? Same network? Host firewall allows the port? Guest Wi-Fi with client isolation blocks LAN peers. |
| "Couldn't open the edit bay — engine not available" | Build `bin/hemocut-engine` on the server (see README quick start) and reload. |
| Media upload / export buttons disabled | `ffmpeg` and `ffprobe` must be on the server's `PATH` (or set `FFMPEG_PATH`, `FFPROBE_PATH`). |
| Director says no key | Settings → paste key; or start the server with `OPENCODE_API_KEY`. Environment keys cannot be removed from the UI. |
| Model list shows older models | Live catalog failed and the bundled snapshot was used; check the server's network to `opencode.ai` and refresh Settings. |
| 429 / usage bars full | OpenCode Go limit reached for the window — wait for the reset shown in the usage tooltip, or use another allowed model while limits remain. |
| Export job disappeared after restart | Jobs are in-memory; files stay under `data/projects/<id>/exports/`. Export again after a restart. |
