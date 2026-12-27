# Hemocut

**AI video + 3D editing from your phone.** A CapCut-style mobile studio where the **Blood engine** does the compositing, and an AI **Director** running on your own **OpenCode Go** account proposes cuts, motion and 3D beats.

[![CI](https://github.com/jesseakc/hemocut/actions/workflows/ci.yml/badge.svg)](https://github.com/jesseakc/hemocut/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-f4f1ec)](LICENSE)

![Hemocut desktop studio showing the Director plan](docs/assets/desktop-chat-plan.webp)

<p align="center">
  <img src="docs/assets/mobile-stage.webp" width="250" alt="Hemocut mobile stage">
  <img src="docs/assets/mobile-timeline.webp" width="250" alt="Hemocut mobile timeline">
  <img src="docs/assets/mobile-chat-plan.webp" width="250" alt="Hemocut mobile Director">
</p>

<p align="center">
  <img src="docs/assets/desktop-export-4k.webp" width="560" alt="Hemocut 4K UHD 60 fps export panel">
  <img src="docs/assets/mobile-export-4k.webp" width="190" alt="Hemocut mobile 4K 60 export panel">
</p>

> **Status: v0.1, early and honest.** This is a working vertical slice, not a finished CapCut replacement: video-only export, no audio mixing yet, no transitions or shape/import of 3D models beyond boxes and planes, and no login on the studio server. See [Roadmap](docs/roadmap.md).

## Promo trailer + blood-native video factory

[![Hemocut promo trailer poster](docs/assets/hemocut-promo-poster.png)](https://github.com/jesseakc/hemocut/releases/tag/promo-v1)

**"CUT THE NIGHT"** is a 40-second, 1920×1080, 30 fps launch trailer made with
Hemocut's own Blood engine. Every frame is rendered by `bin/hemocut-engine`
and every sound is synthesized in Blood:

- `factory/` (Blood 0.0.23) composites the real screenshots into glowing cards
  and phone mockups, writes **8 shot projects** of 3D choreography + pixel
  titles, and synthesizes an original 120 BPM synthwave soundtrack (48 kHz
  stereo WAV) — no samples, no external assets.
- The engine renders all **1,200 frames** (`render-seq`); `ffmpeg` only does
  codec I/O: H.264 encode, bar-aligned concat, AAC mux. The final master is
  H.264 Main@4.0 / yuv420p / CFR 30 fps with no B-frames, `faststart` MP4 and
  AAC-LC stereo, so it plays in browsers, QuickTime, VLC, iOS and Android.
- Rebuild it with `bash factory/build.sh` (≈30 s on a 12-core desktop).

Full creative brief, shot list, reusable prompts, and tuning guide:
[`factory/PROMPT.md`](factory/PROMPT.md) · [`factory/README.md`](factory/README.md).
**[▶ Watch / download `hemocut-promo-1080p.mp4`](https://github.com/jesseakc/hemocut/releases/download/promo-v1/hemocut-promo-1080p.mp4)** (24 MB, 40 s) · [release notes + poster](https://github.com/jesseakc/hemocut/releases/tag/promo-v1).

### Second trailer — "ANDROID EDIT BAY"

[![Hemocut Android Edit Bay trailer poster](docs/assets/hemocut-android-promo-poster.png)](https://github.com/jesseakc/hemocut/releases/tag/promo-v2)

**"ANDROID EDIT BAY"** promotes the phone-first Android video editor built on
**Blood + OpenCode** and debuts **Media Favorites** (star/unstar library clips,
filter to favorites in one tap). Same Blood-native pipeline, new 8-shot cut:
kinetic ANDROID → VIDEO EDITOR → HEMOCUT title slams, a 3D play mark, the
BLOOD ENGINE gyroscope + VALIDATE/KEYFRAME/COMPOSITE/RENDER word blitz, split
OPENCODE DIRECTOR titles, ANDROID EDIT BAY over the mobile trio, the MEDIA
FAVORITES panel with a 3D sparkle star, 3D scene + 4K60 export, and a new end
card — linked by 3D colour-bar lens wipes and beat flashes.

```sh
bash factory/build.sh --promo android   # → factory/out/hemocut-android-promo.mp4
```

**[▶ Watch / download `hemocut-android-promo-1080p.mp4`](https://github.com/jesseakc/hemocut/releases/download/promo-v2/hemocut-android-promo-1080p.mp4)** (24 MB, 40 s) · [release notes + poster](https://github.com/jesseakc/hemocut/releases/tag/promo-v2).

### Content Factory + 3x/day vertical drops — all X videos are 1080×1920

[![Hemocut Content Factory vertical X cut poster](docs/assets/hemocut-content-factory-vertical-poster.png)](https://github.com/jesseakc/hemocut/releases/tag/promo-v7)

The X campaign is now **all vertical 1080×1920**: the 40 s X cut below plus the
three 12 s short-form drops further down. The 1920×1080 `--promo content` cut
remains as the landscape archive.

**"CONTENT FACTORY — X cut"** (40 s, 1080×1920, 30 fps, built in Blood):

- **Real edits happening in the actual app** — a real screen recording of the
  Hemocut studio editing the pottery project (scrubbing real clips, typing a
  `HAND-THROWN` callout with keyframes, adding a 3D box, splitting a clip,
  scrubbing to shelves) is composited in Blood into vertical stage sequences
  and **zoomed up to 2.6×** on the timeline strip and 1.5× on the full app.
  See [`factory/footage/app/README.md`](factory/footage/app/README.md).
- **Actual pottery footage on the timeline** — real clips with thumbnails on
  the Footage track, a real Callouts track, Title keyframes and the 3D layer
  appear in real 1080×1920 app captures:
  [`mobile-pottery-stage.webp`](docs/assets/mobile-pottery-stage.webp),
  [`mobile-pottery-timeline.webp`](docs/assets/mobile-pottery-timeline.webp),
  [`desktop-pottery-timeline.webp`](docs/assets/desktop-pottery-timeline.webp).
  The mobile Timeline screenshot is zoomed **1.78×**; the mobile Stage
  screenshot **1.56×**.
- **More pottery clips** — potter showing a glazed vase → real hands on the
  wheel + clay **H** press → wheel/trim/shelf timeline montage → hands trimming
  → finished pottery shelves. Clips were hand-reviewed: **no footage of Alicia**
  or anyone who asked not to be on camera.
- **Callouts + 3D assets + flying objects** — `[ REAL POTTERY ]`,
  `[ SMALL BATCH ]`, `[ TRIMMED BY HAND ]`, `[ READY TO GLAZE ]`,
  `[ GLAZED & FIRED ]`, clay H press, clay/3D cubes flying in and out, and
  `github.com/jesseakc/hemocut` shared at the end.
- **New title font** — Press Start 2P (SIL OFL 1.1) rasterized to its native
  8×8 grid across engine + preview.
- **Fixed live preview media bug** — `render.js` cached the `Image` instead of
  the cache entry, so uploaded footage never drew in the browser preview. Fixed
  (preview parity restored) and `sw.js` cache bumped to v6.

```sh
bash factory/build.sh --promo xcut   # → factory/out/hemocut-content-factory-vertical.mp4
```

**[▶ Watch / download `hemocut-content-factory-vertical-1080x1920.mp4`](https://github.com/jesseakc/hemocut/releases/download/promo-v7/hemocut-content-factory-vertical-1080x1920.mp4)** (32 MB, 40 s, 1080×1920) · [release notes + poster](https://github.com/jesseakc/hemocut/releases/tag/promo-v7).

**Short-form drops (post 3× a day):** three 12-second **vertical 1080×1920**
videos built in Blood — Content Factory, Media Favorites, Android Edit Bay —
with real pottery footage full-bleed in drops 1 and 3 (wheel + trim; potter +
shelves), flying 3D objects, clay H press and new Press Start 2P titles; each
with its own poster and captions/calendar in
[`factory/SHORTS.md`](factory/SHORTS.md):

```sh
bash factory/build-shorts.sh            # → factory/out/shorts/short-0*.mp4
```

**[▶ Shorts release `shorts-v4`](https://github.com/jesseakc/hemocut/releases/tag/shorts-v4)** · [posting calendar + caption bank](factory/SHORTS.md).

## What it does today

- **4K UHD at 60 fps, end to end** — new projects start at **3840×2160 · 60 fps** (720 frames for a 12 s cut). The timeline, timecode, preview, engine and MP4 export all run at 60 fps; exports are true 3840×2160 H.264 (High@5.2) frames rendered by the Blood engine. The demo project exports to a 12 s 4K60 MP4 in about **60 seconds** on the 12-core dev box, and the mobile-width preview held **60 fps** in testing. Existing projects can switch resolution/fps in **Projects → Current project** (2D offsets/keyframes are rescaled to keep the composition).
- **Phone-first PWA** — installable, offline app shell, touch timeline, bottom-sheet inspector, 44px-friendly controls. On desktop the same app becomes a two-column edit bay.
- **Blood engine** (`engine/`, compiled with Blood 0.0.23) — owns the project model, all edit operations, validation and **every exported frame**. Deterministic CPU compositor with:
  - layered gradient cards, images and video clips with pan/zoom/rotate/opacity keyframes,
  - a lit, flat-shaded **3D scene** (boxes and double-sided planes, Euler transforms, keyframes, perspective camera, near-plane clipping, painter sort),
  - an 8×8 bitmap-font **title renderer** (Press Start 2P, SIL OFL 1.1),
  - strict atomic edits: an invalid plan changes nothing.
- **AI Director on OpenCode Go** — talks to OpenCode Go's chat-completions models using *your* key. It reads the current project (and, with vision models, the current preview frame), replies with a short note plus a validated **edit plan**, and nothing changes until you tap **Apply plan**. Plans are executed by the Blood engine, so a bad model reply becomes an error, not a corrupt project.
- **Zero-dependency studio server** (`studio/`, Node ≥ 20) — static PWA host, project store, ffmpeg media ingest/export, SSE proxy for OpenCode Go, usage meters, server-side key storage.
- **Media in, MP4 out** — upload photos and videos (fast 640×360 / 12 fps proxies for editing, up to 2 minutes), scrub a live browser preview, render PNG frames with the engine for comparison, export H.264 MP4 rendered by `hemocut-engine render-seq` and encoded by ffmpeg. Originals are kept on the server: for exports, photos are re-read at export resolution and video clips are re-extracted from the original at the export frame rate/resolution for just the range you use, within a temp-disk budget (full → half-resolution → proxy fallback), then the temp frames are deleted. Exports report which clips were masters vs. proxies.
- **Media Favorites** — tap the amber star on any media card to favorite it; favorites persist in the media metadata (`meta.json`), survive reloads, and the Media panel's **All / Favorites** filter shows starred items at a glance (`PATCH /api/projects/:id/media/:mid { favorite }`). See [`desktop-media-favorites.webp`](docs/assets/desktop-media-favorites.webp) / [`desktop-media-favorites-filter.webp`](docs/assets/desktop-media-favorites-filter.webp).

Dark "night edit bay" UI, oxblood crimson on ink, Syne + IBM Plex, pixel-font titles, and a timeline that shows your 3D layer alongside footage and titles.

## Quick start

Requirements:

- **Blood 0.0.23** compiler + **Clang 16+** to build the engine ([install Blood](https://github.com/anomalyco/blood))
- **Node.js 20+** (no npm dependencies)
- **ffmpeg + ffprobe** on `PATH` for media import, frame PNGs and MP4 export (the engine and timeline still work without them)

```sh
# 1. Build the Blood engine
cd engine
blood build hemocut.main -o ../bin/hemocut-engine

# 2. Start the studio
cd ../studio
npm start                      # → http://127.0.0.1:8787
```

Open the URL, and Hemocut creates your first project from the engine's demo template — **4K UHD 3840×2160 at 60 fps** with 3 tracks, 5 clips and 4 animated 3D objects. The Export panel defaults to this native 4K60 master; pick 1080p/720p/360p or 30/24/12 fps for faster drafts.

**Use it from your phone (same Wi-Fi):**

```sh
cd studio
BLOODCUT_HOST=0.0.0.0 npm start
```

Open `http://<laptop-lan-ip>:8787` in your phone browser and use **Add to Home Screen / Install app**. The PWA shell works offline, but editing, rendering and the Director need the server reachable. Hemocut v0.1 has **no login** — only bind to your LAN on a network you trust (or put it behind Tailscale/WireGuard). See [docs/phone.md](docs/phone.md).

**Run everything on the phone (Termux, Android arm64):** download the prebuilt
phone bundle from the [`phone-v0.1` release](https://github.com/jesseakc/hemocut/releases/tag/phone-v0.1)
(Android arm64 engine + studio + launcher, ~745 KB):

```sh
# in Termux (F-Droid or GitHub build)
pkg install -y nodejs ffmpeg curl tar
mkdir -p ~/hemocut && cd ~/hemocut
curl -fL -o hemocut-phone-bundle.tar.gz \
  https://github.com/jesseakc/hemocut/releases/download/phone-v0.1/hemocut-phone-bundle.tar.gz
tar -xzf hemocut-phone-bundle.tar.gz --strip-components=1
sh start-hemocut.sh        # → http://127.0.0.1:8787
```

Then open **http://127.0.0.1:8787** in Chrome and choose **Add to Home screen / Install app**. Keep Termux awake with `termux-wake-lock`; prefer 1080p/720p drafts on-device. Details: [`phone/README.md`](phone/README.md).

**Android APK:** a ~105 KB native WebView shell (`dev.hemocut.app`, Android 8+) is on the [`apk-v0.1` release](https://github.com/jesseakc/hemocut/releases/tag/apk-v0.1). It connects to the on-device Termux server (one-tap **Start server in Termux**) or a LAN server, with a native file picker and home-screen icon. It is a client only — the engine, ffmpeg and Director run server-side. See [`android/README.md`](android/README.md).

### Connect your OpenCode Go account

Hemocut does not ship with any key or shared account. Use your own OpenCode Go subscription:

1. Create an API key in the [OpenCode Console](https://opencode.ai/console) → **API keys**.
2. In Hemocut open **Settings** (gear icon) → paste the key → **Save AI settings**.
   The key is stored server-side in `data/config.json` with mode `0600` and never returned to the browser (only a "configured" badge is).
   Or set `OPENCODE_API_KEY` / `BLOODCUT_OPENCODE_API_KEY` in the server environment (environment wins over the file).
3. Pick a model (default: `deepseek-v4.1-flash`, which reads images) and open the **Director** panel.

Notes about OpenCode Go, from its documentation:

- Go is a separate paid subscription on top of OpenCode; the endpoint is `https://opencode.ai/inference/go`. Requests count against your Go allowance — Hemocut shows the 5-hour / weekly / monthly meters from `GET /v1/usage`.
- OpenCode asks clients to identify themselves with their own user agent and send a stable `x-opencode-session` header per conversation. Hemocut sends `User-Agent: hemocut/0.1 (+https://github.com/jesseakc/hemocut)` and one session id per project chat.
- Go is designed for OpenCode-style coding-agent traffic and is monitored for abuse; use it with your own account and normal usage.
- v0.1 supports the **chat-completions** family of Go models (21 at the time of writing: DeepSeek V4.1, GLM-5.3/5.4, Kimi, MiniMax, MiMo, Step, Hy4, …). Some models (e.g. Claude or Qwen via the Anthropic-messages shape, Grok/GPT via Responses, Gemini) are listed by `/v1/models` but filtered out until their adapters land; see [docs/roadmap.md](docs/roadmap.md).

## How the Director works

```
 phone / browser                     studio server (Node)                     OpenCode Go
┌────────────────┐   POST /api/ai/chat   ┌──────────────────────┐  SSE chat    ┌─────────────┐
│ Director chat  │ ────────────────────▶ │ builds system prompt │ ───────────▶ │ inference/go│
│ preview canvas │ ◀── SSE deltas/plan ─ │ + project + media +  │ ◀─────────── │ /openai/v1  │
│                │                       │ optional frame image │              └─────────────┘
└────────────────┘                       └──────────┬───────────┘
        │  Apply plan (only on your tap)             │
        ▼                                            ▼
 POST /api/projects/:id/apply ─────────────▶ hemocut-engine apply (Blood)
                                              validate → transform → validate
                                              on error: nothing changed
```

- The system prompt carries the **whole project JSON** plus the media library and a concise op reference. No tools, no loops: the model returns one reply and an optional fenced ```plan``` JSON block with an `ops` array (max 24 requested; the server caps at 64).
- Server-side, `studio/lib/director.mjs` extracts the fenced plan; the browser shows it as an **Edit plan** card with each op listed. **Apply plan** sends the ops to the engine, which applies them all or rejects all of them. The plan becomes one undoable step.
- If you tick **Frame**, the browser attaches the current preview canvas as a JPEG for vision models; text-only models silently skip the image. Bad or missing plans just leave the chat message as advice.
- Quick prompts ("Hook in 3s", "Animate the title", …) are shortcuts for the same flow.

Full details and the op vocabulary: [docs/ai-director.md](docs/ai-director.md).

## Architecture

```
┌──────────────────────────── browser (installable PWA, no build step) ─────────────────────────────┐
│  app.js · api.js · render.js · font8.js · styles.css                                               │
│  live preview compositor (mirrors engine/render.blood) · timeline · 3D/scene · Director · export UI │
└───────────────┬───────────────────────────────────────────────────────────────────────────────────┘
                │ HTTP + SSE (same origin)
┌───────────────▼──────────────────────────── studio/server.mjs (Node, zero deps) ──────────────────┐
│  static PWA host · projects store (data/projects) · media ingest (ffmpeg → RGBA + JPG proxies)     │
│  render/export jobs · OpenCode Go proxy (key stays here) · usage meters · CSP + origin guard       │
└──────┬──────────────────────────────┬──────────────────────────────┬─────────────────────────────┘
       │ spawn CLI + JSON stdin/stdout│ spawn ffmpeg/ffprobe          │ HTTPS (Bearer key)
┌──────▼──────────────────────┐  ┌────▼──────────────────┐  ┌────────▼──────────────────────┐
│ hemocut-engine (Blood)      │  │ ffmpeg                │  │ OpenCode Go inference         │
│ validate · apply ops ·      │  │ proxy frames · encode │  │ Director plans + usage        │
│ render RGBA/PPM frames      │  │ H.264 MP4 · PNG       │  │ streamed over SSE             │
└─────────────────────────────┘  └───────────────────────┘  └───────────────────────────────┘
```

- **The Blood engine is the source of truth** for project validity, edit semantics and final frames. The browser preview re-implements the same math (documented in [docs/engine.md](docs/engine.md)) so scrubbing is instant; **Engine frame** renders the playhead with the real binary so you can compare at any time.
- **ffmpeg only does codec I/O.** It decodes uploads into proxy RGBA frames and proxy JPEGs, and encodes the engine's PPM frame stream with libx264. It never composes.
- **No npm dependencies.** The studio is plain Node ESM + vanilla JS modules, so it runs from a phone-hosted Termux setup or a fresh laptop with nothing to install.

More: [docs/architecture.md](docs/architecture.md) · [docs/engine.md](docs/engine.md) · [docs/ai-director.md](docs/ai-director.md) · [docs/phone.md](docs/phone.md) · [docs/roadmap.md](docs/roadmap.md)

## Repository layout

```
factory/                Blood package "hemocut_factory": promo trailer factory
  model.blood, kit.blood  engine-schema project model + keyframe helpers
  canvas.blood, media.blood  screenshot cards, phones, shadows, backdrops
  promo.blood            8 shot projects: 3D choreography + titles + timing
  android.blood          second trailer: ANDROID EDIT BAY (Blood + OpenCode + Favorites)
  content.blood          landscape CONTENT FACTORY master (real footage + UI zooms + clay)
  shorts.blood           vertical shorts + 40 s vertical X cut (--promo xcut)
  build-shorts.sh        3x/day vertical drops -> factory/out/shorts/*.mp4
  SHORTS.md              3x/day posting calendar, caption bank and alt text
  footage/real/          muted vertical real-footage drops + README
  footage/app/           real Hemocut app edit screen recording + README
  audio.blood            original 120 BPM synthwave soundtrack synthesizer
  build.sh               factory -> engine render-seq -> ffmpeg pipeline
  PROMPT.md, README.md   creative brief, shot list, remix prompts, guide
  footage/               drop folder for screenshot overrides
docs/                   architecture, engine, ai-director, phone, roadmap, assets/screenshots
engine/                 Blood package "hemocut" (the compute core)
  model.blood           project, clip, track, scene, op types (JSON via @derive(std.Json))
  keyframe.blood        smoothstep keyframe sampling for clips and 3D objects
  edit.blood            validation, id generation, 20 edit ops, atomic apply_ops
  render.blood          deterministic CPU compositor: layers, text, media, 3D, PPM helpers
  font.blood            GENERATED bitmap font table (Press Start 2P, SIL OFL 1.1)
  template.blood        the starter demo project
  main.blood            CLI: apply, info, template, render, render-seq, version
  engine_tests.blood    15 Blood tests (ops, validation, keyframes, 4K render, pixel assertions)
studio/                 Node server + PWA (no dependencies)
  server.mjs            HTTP API, SSE proxy, jobs, uploads, static PWA host
  lib/                  config, engine bridge, OpenCode Go client, Director, media/ffmpeg, projects
  public/               index.html, styles.css, js/{app,api,render,font8}.js, sw.js, manifest, fonts, icons
  test/                 node:test suites: director, OpenCode Go client, engine bridge, server E2E
scripts/gen-font.mjs    generates font.blood + font8.js from shared/font8-pressstart2p.json
scripts/rasterize-font.py  rasterizes Press Start 2P onto its native 8x8 grid
shared/                 Press Start 2P TTF + OFL license + generated font8.json
docs/                   architecture, engine, ai-director, phone, roadmap, assets/screenshots
.github/workflows/ci.yml
```

## Testing

```sh
# Engine: 15 tests, plus check + lint (0 findings) and a release build
cd engine && blood test && blood check && blood lint

# Studio: 22 tests (director parser, Go client with stub, engine bridge, full server E2E with media favorites, master export and a real 4K60 render)
cd studio && npm test
```

The server E2E tests upload a generated 1-second video and an 800×600 photo, verify export-time master extraction and proxy fallback, compose with the engine, render a PNG, export an MP4, and run a **real 4K UHD 60 fps export** (30 frames, probed with ffprobe as H.264 3840×2160 @ 60/1) — all using a local stub of the OpenCode Go API, so no network or API key is needed. A live smoke test of the real Go endpoint was also run during development (`/v1/models`, streaming chat with `deepseek-v4.1-flash`, `/v1/usage`, and a Director turn whose 6-op plan applied cleanly and rendered).

Measured on the development machine (12-core x86-64, Linux, Blood 0.0.23):
- `hemocut-engine render 3840 2160` — demo frame in ~0.05 s (gradient fast path + affine bilinear sampler); full-frame proxy media frame in ~0.16 s.
- 12 s demo exported at 3840×2160 · 60 fps → 720 frames, H.264 High@5.2, ~60 s total (engine + ffmpeg pipe), 2.1 MB.
- Browser preview playback at 390×844 viewport: 60.4 fps average over 2.5 s; the headless desktop window averaged ~51 fps.

## Limits & security notes (v0.1)

- **Video-only export.** Uploaded clips' audio is ignored; no audio tracks, music or mix yet. H.264 only (no HEVC/AV1 yet); 4K60 uses H.264 High@5.2, which modern phones and desktops decode.
- **Proxy edits, master exports.** Editing uses fast proxies (≤640×360, 12 fps; videos ≤2 minutes). Exports re-read photos and video clips from the kept originals into raw master frames at the export resolution and frame rate (for videos, only the clip's used range), limited by `BLOODCUT_MASTER_TMP_BUDGET_MB` (default 6144 MB): full-resolution tier first, then a half-resolution tier, then the proxy — each export's job status reports the plan. 4K60 is CPU-heavy: the 12 s demo (procedural 3D + titles) took ~60 s; real video clips add original-decoding/extraction time and storage, so long 4K60 clips may fall back to the half tier or proxy under the default budget. Exports cap at 3840×2160 and 60 fps; project documents can go up to 4096×4096 / 120 fps.
- **Temp disk during export:** master frames live under `data/media/<project>/.export-<job>/` until the job ends and are removed afterwards (budgeted, not counted in the persistent total). Originals are kept beside proxies as `source` files (never served by the HTTP media route).
- **No studio login.** Default bind is `127.0.0.1`. Binding to `0.0.0.0` exposes project edits, rendering and your Go allowance to anyone who can reach the port. Use a trusted LAN or a private overlay network; see [SECURITY.md](SECURITY.md).
- **API key** lives only on the server (`data/config.json`, 0600, or env vars) and is never sent to the browser. Uploaded media and projects stay in `data/` on the machine running the studio.
- **Blood is pre-alpha.** Built and tested with Blood `0.0.23` on Linux x86-64. The engine package pins that toolchain; expect small changes as Blood evolves. Nothing here is audited cryptography or hardened network code; OpenCode Go traffic is over TLS via Node's `fetch`, so Blood's pre-alpha TLS is not used.
- **The AI can be wrong.** A plan may be valid but not what you wanted — nothing applies without your tap, and every applied plan is one undo away.

## Credits

- [Blood](https://github.com/anomalyco/blood) — the language and engine runtime (pre-alpha).
- [OpenCode Go](https://opencode.ai/docs/console/go/) — model access and usage metering.
- Press Start 2P by The Press Start 2P Project Authors (SIL OFL 1.1) — bundled in `shared/PressStart2P-Regular.ttf` with `shared/OFL-PressStart2P.txt`, rasterized to 8×8 bitmap glyphs for `engine/font.blood` and `studio/public/js/font8.js`. Legacy public-domain `font8x8_basic` remains in `shared/font8x8_basic.h` as a fallback.
- Syne and IBM Plex typefaces (SIL OFL 1.1) — bundled latin subsets in `studio/public/fonts/` with license notes.
- ffmpeg for codec I/O.

MIT licensed — see [LICENSE](LICENSE).
