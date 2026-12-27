# Hemocut — on-device Android bundle (Termux)

This folder is the phone-ready payload: an **Android arm64 `hemocut-engine`**
(Bionic, API 28), the **Node studio server + PWA**, and a one-command launcher.

## Install in Termux (F-Droid or GitHub build, not Play Store)

```sh
pkg install -y nodejs ffmpeg curl tar
mkdir -p ~/hemocut && cd ~/hemocut
curl -fL -o hemocut-phone-bundle.tar.gz \
  https://github.com/jesseakc/hemocut/releases/download/phone-v0.1/hemocut-phone-bundle.tar.gz
tar -xzf hemocut-phone-bundle.tar.gz --strip-components=1
sh start-hemocut.sh
```

Open **http://127.0.0.1:8787** in Chrome on the phone, then use
**⋮ → Add to Home screen / Install app** for a full-screen PWA icon.

**Prefer a real app icon?** Install the companion
[`hemocut-0.1.0-android.apk`](https://github.com/jesseakc/hemocut/releases/tag/apk-v0.1)
(WebView shell, ~105 KB, Android 8+). Open it, tap **Start server in Termux**,
and it launches the Hemocut editor from the server you just unpacked. See
[`../android/README.md`](../android/README.md) for details and limits.

- Keep the server alive: pull down the Termux notification and run
  `termux-wake-lock` (and disable battery optimisation for Termux if Android
  kills it in the background).
- Connect OpenCode Go: gear icon → paste your own API key → Save
  (key stays on the phone in `data/config.json`, mode 0600).
- On-device rendering uses your phone CPU. Prefer **1080p / 720p at 30 fps**
  drafts on the phone; 4K60 with video masters is much slower than on a desktop.
- `ffmpeg`/`ffprobe` are needed for media import, frame PNGs and MP4 export.
  Without them you can still edit, animate and preview (the app explains what is
  missing).
- Storage: projects, proxies, originals and exports live under `~/hemocut/data/`.
- Optional LAN access (trusted network only — v0.1 has no login):
  `BLOODCUT_HOST=0.0.0.0 sh start-hemocut.sh` then open `http://<phone-ip>:8787`
  from another device.
- Update: re-download the bundle into a new folder and copy `data/` across.

Bundle contents:

```
hemocut-phone/
  start-hemocut.sh       Termux launcher
  bin/hemocut-engine     Android arm64 engine (Blood 0.0.23, NDK r28c, API 28)
  studio/                server.mjs, lib/, public/ (mobile-first PWA)
  README.md              this file
```
