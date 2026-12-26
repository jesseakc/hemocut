# AGENTS.md — Hemocut

Mobile-first AI video + 3D editor. Three core parts with strict ownership, plus an offline promo factory:
- `engine/` (Blood package `hemocut`): validates projects, applies ops, renders frames. Source of truth for edit semantics and exports.
- `studio/server.mjs` + `studio/lib/`: zero-dependency Node server: HTTP/SSE, data/, ffmpeg I/O, OpenCode Go proxy, key custody.
- `studio/public/`: vanilla ES-module PWA (Canvas preview mirrors `engine/render.blood`; Director chat; timeline; inspector).
- `factory/` (Blood package `hemocut_factory`): promo video factory — composites screenshots (`pkg/image`), writes 8 shot projects in the engine schema, synthesizes an original soundtrack in Blood; `factory/build.sh` pipes engine `render-seq` frames to ffmpeg, which only encodes/muxes.

## Commands

```sh
# Engine (Blood 0.0.23; Clang 16+ at BLOOD_CC if not on PATH)
cd engine && blood test && blood check && blood lint && blood build hemocut.main -o ../bin/hemocut-engine
# while iterating: blood test -k 'name' (or blood test --engine vm)
# Studio (no npm deps; Node >= 20)
cd studio && npm test            # node --test test/*.test.mjs
npm start                        # http://127.0.0.1:8787 ; env: BLOODCUT_PORT/HOST/DATA_DIR/ENGINE, OPENCODE_API_KEY
node --check <file>              # syntax check JS
# Promo video factory (Blood + ffmpeg; rebuilds bins only when missing or --rebuild)
bash factory/build.sh            # -> factory/out/hemocut-promo.mp4 + poster
# Fonts (only after changing shared/font8x8_basic.h)
node scripts/gen-font.mjs
```

## Invariants

- **Engine is authoritative.** Never write an invalid project to disk; AI plans and structural edits go through `POST /api/projects/:id/apply` (`hemocut-engine apply`). Continuous UI edits may `PUT` the full project because the server validates via `hemocut-engine info` before saving. On failure clients roll back to the last server-confirmed JSON.
- **No overlap on a track.** `validate` rejects overlapping clips on the same track. UI adds clips to a free compatible track or creates a new track in the same plan; AI plans must do the same.
- **Explicit ids.** `add_track`, `add_clip`, `add_object` accept optional `id` (letters/digits/_/-, starts with letter/_; unique). UI uses `c_ui_*`/`t_ui_*`/`o_ui_*`; AI plans use their own ids; splits mint fresh `<prefix><n>` ids from `next_id`.
- **Keyframes** are relative to clip/object start in the document but `key_clip`/`key_object`/`remove_key` take absolute project `at_ms`. Once an item has any keys, keys fully define its pose. Object opacity is not keyable. Smoothstep easing.
- **Preview parity.** Any renderer change in `engine/render.blood` must be mirrored in `studio/public/js/render.js` (same layer order, formulas, constants) unless explicitly preview-only. Engine frame check button renders with the real binary.
- **Secrets.** API key only in `data/config.json` (0600) or env (`BLOODCUT_OPENCODE_API_KEY`/`OPENCODE_API_KEY`; env wins). Never return, log or commit it; never stage `data/`, `bin/`, real uploads. Default bind 127.0.0.1; no auth on LAN (document it, don't silently expose).
- **Zero npm dependencies** in studio; no CDN/third-party browser requests. Self-hosted fonts (OFL) and public-domain font8x8 only.
- **OpenCode Go etiquette:** base `https://opencode.ai/inference/go`; chat at `/openai/v1/chat/completions`, models `/v1/models`, usage `/v1/usage`; send `User-Agent: hemocut/0.1 (+https://github.com/jesseakc/hemocut)` and stable `x-opencode-session`. Only chat-completions models are selectable; non-chat models filtered. Tests must use stubs, not live keys.
- **Untrusted model output:** parse into ops only; HTML-escape all interpolated strings; no code/eval/shell from model text. Engine validates everything.
- **Blood code style:** explicit `pub`/`priv`; `let` (no `let mut`); `if x is .Some(v)`; `needs { } fails { }` order; `///` docs; `blood lint --fix` exists; allowed advice rules live in `engine/blood-lint.json`. `Op` optional fields are `Option<T>` and need `.Some(x)` in Blood literals, plain values in JSON.
- **4K60 defaults & limits:** template is 3840×2160 @ 60 fps; exports clamp height ≤ 2160, width ≤ 3840, fps ≤ 60 (engine/project limits remain 4096 dims / 120 fps). `export` is two-phase (`preparing` → `running` → `done|failed`): `prepareExportMedia` extracts masters from kept originals into `data/media/<pid>/.export-<jobId>/` under `BLOODCUT_MASTER_TMP_BUDGET_MB` (default 6144) with full → half → proxy fallback and always cleans up. Job `mediaPlan` reports per-clip quality; UI must treat `preparing` as active. Original uploads are kept as `<media>/source` and never routed over HTTP.
- **Docs to update with changes:** op list in `studio/lib/director.mjs`, `docs/engine.md`, `docs/ai-director.md`; architecture/limits in `README.md`, `docs/architecture.md`, `SECURITY.md`; bump `CACHE` in `studio/public/sw.js` when changing precached shell files; regenerate `docs/assets/` screenshots when UI changes visibly.

## Repo map

- `engine/model.blood` types/ops; `edit.blood` validate + 20 ops; `render.blood` compositor (opaque gradient fast path, affine bilinear media sampler, 4K-capable); `keyframe.blood`; `template.blood` 4K60 demo; `font.blood` generated; `main.blood` CLI; `engine_tests.blood` 15 tests.
- `studio/server.mjs` routes, SSE, jobs, uploads, static. `lib/config.mjs` paths/config store; `lib/engine.mjs` CLI bridge; `lib/opencode-go.mjs` Go client (models/chat/usage + FALLBACK snapshot in `fallback-models.mjs`); `lib/director.mjs` prompt/extractPlan; `lib/media.mjs` ffmpeg ingest/export/ppmToPng; `lib/projects.mjs` store.
- `studio/public/index.html`, `styles.css`, `js/{app,api,render,font8}.js`, `sw.js`, `manifest.webmanifest`, `fonts/`, `icons/`.
- `studio/test/*.test.mjs`: director, opencode-go (local stub), engine bridge, server E2E (stub Go + ffmpeg, master/proxy media export, real 4K60 export).
- `factory/`: `main.blood` CLI, `model.blood` engine schema, `kit.blood` key helpers, `canvas.blood`/`media.blood` screenshot compositing, `promo.blood` 8 shots, `audio.blood` soundtrack synth, `build.sh`, `PROMPT.md`, `footage/` drop folder.
- `docs/`: architecture, engine, ai-director, phone, roadmap, assets. `shared/font8x8_basic.h`; `scripts/gen-font.mjs`.

## Gotchas

- `blood test` needs `BLOOD_CC` when clang isn't on PATH; `blood` lives at `~/.blood/bin/blood`.
- Node test runner needs explicit glob: `node --test test/*.test.mjs` (not `test/`).
- Stage sizing on desktop is computed in JS (`sizeStageForDesktop`): stage width is capped so the timeline fits; at `innerHeight <= 800` the page scrolls instead.
- `openProject` resets chat/session/undo/images; `closeModal`/`closeSheet` rely on `state.sheet`/`state.modal`.
- Export jobs are in-memory; files under `data/projects/<id>/exports/`. Export is video-only (no audio yet). 12 s 4K60 demo export ≈ 60 s on 12 cores; 4K60 with video masters needs GBs of temp space and longer (budget env var).
- `state.project` local continuous edits rely on gesture snapshots (`beginGesture`, `gestureSnapshot`, `commitLocalGesture`) — don't call `refreshInspector` during a drag.
- Browser test hook: `window.__hemocut = { state, api }`.
