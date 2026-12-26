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

> **Status: v0.1, early and honest.** This is a working vertical slice, not a finished CapCut replacement: video-only export, no audio mixing yet, no transitions or shape/import of 3D models beyond boxes and planes, and no login on the studio server. See [Roadmap](docs/roadmap.md).

## What it does today

- **Phone-first PWA** — installable, offline app shell, touch timeline, bottom-sheet inspector, 44px-friendly controls. On desktop the same app becomes a two-column edit bay.
- **Blood engine** (`engine/`, compiled with Blood 0.0.23) — owns the project model, all edit operations, validation and **every exported frame**. Deterministic CPU compositor with:
  - layered gradient cards, images and video clips with pan/zoom/rotate/opacity keyframes,
  - a lit, flat-shaded **3D scene** (boxes and double-sided planes, Euler transforms, keyframes, perspective camera, near-plane clipping, painter sort),
  - an 8×8 bitmap-font **title renderer** (public-domain font8x8),
  - strict atomic edits: an invalid plan changes nothing.
- **AI Director on OpenCode Go** — talks to OpenCode Go's chat-completions models using *your* key. It reads the current project (and, with vision models, the current preview frame), replies with a short note plus a validated **edit plan**, and nothing changes until you tap **Apply plan**. Plans are executed by the Blood engine, so a bad model reply becomes an error, not a corrupt project.
- **Zero-dependency studio server** (`studio/`, Node ≥ 20) — static PWA host, project store, ffmpeg media ingest/export, SSE proxy for OpenCode Go, usage meters, server-side key storage.
- **Media in, MP4 out** — upload photos and videos (proxied locally at 640×360, 12 fps, up to 2 minutes), scrub a live browser preview, render PNG frames with the engine for comparison, export H.264 MP4 rendered by `hemocut-engine render-seq` and encoded by ffmpeg.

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

Open the URL, and Hemocut creates your first project from the engine's demo template (3 tracks, 5 clips, 4 animated 3D objects).

**Use it from your phone (same Wi-Fi):**

```sh
cd studio
BLOODCUT_HOST=0.0.0.0 npm start
```

Open `http://<laptop-lan-ip>:8787` in your phone browser and use **Add to Home Screen / Install app**. The PWA shell works offline, but editing, rendering and the Director need the server reachable. Hemocut v0.1 has **no login** — only bind to your LAN on a network you trust (or put it behind Tailscale/WireGuard). See [docs/phone.md](docs/phone.md).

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
engine/                 Blood package "hemocut" (the compute core)
  model.blood           project, clip, track, scene, op types (JSON via @derive(std.Json))
  keyframe.blood        smoothstep keyframe sampling for clips and 3D objects
  edit.blood            validation, id generation, 20 edit ops, atomic apply_ops
  render.blood          deterministic CPU compositor: layers, text, media, 3D, PPM helpers
  font.blood            GENERATED bitmap font table (font8x8, public domain)
  template.blood        the starter demo project
  main.blood            CLI: apply, info, template, render, render-seq, version
  engine_tests.blood    14 Blood tests (ops, validation, keyframes, PNG-less pixel assertions)
studio/                 Node server + PWA (no dependencies)
  server.mjs            HTTP API, SSE proxy, jobs, uploads, static PWA host
  lib/                  config, engine bridge, OpenCode Go client, Director, media/ffmpeg, projects
  public/               index.html, styles.css, js/{app,api,render,font8}.js, sw.js, manifest, fonts, icons
  test/                 node:test suites: director, OpenCode Go client, engine bridge, server E2E
scripts/gen-font.mjs    generates font.blood + font8.js from shared/font8x8_basic.h
shared/                 font source + generated font8.json
docs/                   architecture, engine, ai-director, phone, roadmap, assets/screenshots
.github/workflows/ci.yml
```

## Testing

```sh
# Engine: 14 tests, plus check + lint (0 findings) and a release build
cd engine && blood test && blood check && blood lint

# Studio: 20 tests (director parser, Go client with local stub, engine bridge, full server E2E with media + export)
cd studio && npm test
```

The server E2E test uploads a generated 1-second video, composes it with the engine, renders a PNG and exports an MP4 end to end using a local stub of the OpenCode Go API — no network or API key needed. A live smoke test of the real Go endpoint was also run during development (`/v1/models`, streaming chat with `deepseek-v4.1-flash`, `/v1/usage`, and a Director turn whose 6-op plan applied cleanly and rendered).

## Limits & security notes (v0.1)

- **Video-only export.** Uploaded clips' audio is ignored; no audio tracks, music or mix yet.
- **Proxies are small** (≤640×360, 12 fps) to keep the engine fast on CPU and phones. Photos get a single proxy frame. Videos are capped at 2 minutes. The engine can render up to 4096×4096, and export defaults to 720p/30 fps.
- **No studio login.** Default bind is `127.0.0.1`. Binding to `0.0.0.0` exposes project edits, rendering and your Go allowance to anyone who can reach the port. Use a trusted LAN or a private overlay network; see [SECURITY.md](SECURITY.md).
- **API key** lives only on the server (`data/config.json`, 0600, or env vars) and is never sent to the browser. Uploaded media and projects stay in `data/` on the machine running the studio.
- **Blood is pre-alpha.** Built and tested with Blood `0.0.23` on Linux x86-64. The engine package pins that toolchain; expect small changes as Blood evolves. Nothing here is audited cryptography or hardened network code; OpenCode Go traffic is over TLS via Node's `fetch`, so Blood's pre-alpha TLS is not used.
- **The AI can be wrong.** A plan may be valid but not what you wanted — nothing applies without your tap, and every applied plan is one undo away.

## Credits

- [Blood](https://github.com/anomalyco/blood) — the language and engine runtime (pre-alpha).
- [OpenCode Go](https://opencode.ai/docs/console/go/) — model access and usage metering.
- `font8x8_basic` by Daniel Hepper, based on IBM public-domain VGA fonts (Public Domain) — bundled in `shared/font8x8_basic.h`.
- Syne and IBM Plex typefaces (SIL OFL 1.1) — bundled latin subsets in `studio/public/fonts/` with license notes.
- ffmpeg for codec I/O.

MIT licensed — see [LICENSE](LICENSE).
