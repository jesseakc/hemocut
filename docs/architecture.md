# Architecture

Hemocut is three cooperating pieces with deliberately narrow responsibilities:

| Piece | Language | Owns | Never owns |
| --- | --- | --- | --- |
| **Engine** (`engine/` → `bin/hemocut-engine`) | Blood 0.0.23 | Project validation, edit semantics, compositing, final frames | Networking, API keys, media download, UI |
| **Studio server** (`studio/server.mjs`) | Node ≥ 20 ESM, zero deps | HTTP/SSE, storage, ffmpeg I/O, key custody, OpenCode Go proxy, jobs | Frame composition, edit semantics |
| **App** (`studio/public/`) | Vanilla ES modules, Canvas, CSS | Instant preview, editing UI, Director chat, approvals, PWA shell | Final exports, secret storage |
| **Promo factory** (`factory/` → `bin/hemocut-factory`) | Blood 0.0.23 + `pkg/image` | Screenshot compositing, shot projects, 3D promo choreography, synthesized soundtrack | Frame rendering (engine), H.264/AAC encoding (ffmpeg) |

## Runtime data

Everything mutable lives under `data/` (override with `BLOODCUT_DATA_DIR`, default `<repo>/data`):

```
data/
  config.json                      { opencodeApiKey?, model? }   mode 0600
  projects/<p_id>/
    project.json                   the Project document (engine JSON)
    meta.json                      createdAt / updatedAt
    exports/<j_id>.mp4             finished exports (served by job id)
  media/<p_id>/<m_id>/
    meta.json                      { id, kind, name, width, height, fps, frames, durationMs, favorite?, ... }
    source                         the original upload, kept for high-resolution export masters
    00000.rgba ...                 raw RGBA proxy frames read by the engine while editing
    00000.jpg  ...                 preview frames for the browser
    poster.jpg                     timeline thumbnail + still source for images
  media/<p_id>/.uploads/           transient upload temp files (cleaned per upload)
  media/<p_id>/.export-<j_id>/     per-export workspace: <alias>/ symlinks or master raw frames (deleted when the job ends)
```

`source` is never exposed by an HTTP route (the media route only serves `poster.jpg` and `NNNNN.jpg`).

`<p_id>` matches `^p_[a-z0-9]{6,16}$`, `<m_id>` `^m_[a-z0-9]{4,16}$`. Media ids are the only media path component in engine documents (`clip.src`), validated as `[a-z0-9_-]{1,64}`, so an engine document cannot point the engine outside the project's media directory.

## Engine CLI contract (`bin/hemocut-engine`)

The server spawns the binary and exchanges JSON on stdin/stdout. All errors go to stderr as `hemocut-engine: <message>` with exit code 1.

| Command | Stdin | Stdout |
| --- | --- | --- |
| `template` | ignored | starter Project JSON |
| `info` | Project JSON | summary JSON (`name, fps, width, height, duration_ms, total_frames, tracks, clips, objects, content_end_ms`) |
| `apply` | `{"project": Project, "ops": [Op, ...]}` | full validated Project JSON |
| `render W H TIME_MS MEDIA_ROOT` | Project JSON | one binary PPM (P6) frame |
| `render-seq W H FPS START COUNT MEDIA_ROOT` | Project JSON | `COUNT` concatenated PPM frames, frame `i` at `floor((START+i)*1000/FPS)` ms |
| `version` | — | `hemocut-engine 0.1.0` |

`apply` decodes, runs the ops in order, validates the result, and only then prints. Any failure produces no project. There is no partial state.

Media frames are read from `<MEDIA_ROOT>/<clip.src>/<idx:05d>.rgba` as raw RGBA (`src_w × src_h × 4` bytes). The server passes `data/media/<p_id>` as `MEDIA_ROOT`.

`render-seq` streams PPM frames back-to-back. The server pipes that stream directly into ffmpeg (`-f image2pipe -vcodec ppm … libx264`) and computes progress from bytes received (`header + W*H*3` per frame).

## Promo video factory (`factory/`)

A fourth, offline pipeline builds the launch trailer without the studio server:

```
factory/ (Blood)                    engine (Blood)           ffmpeg
screenshots -> cards/phones  ──┐
8 shot projects + plan.tsv     ├── render-seq per shot  ──▶  H.264 shots ─┐
soundtrack.wav (pure Blood)    ┘   1,200 PPM frames             loudnorm  ├──▶ hemocut-promo.mp4
                                                                concat    ─┘
```

- `bin/hemocut-factory build` writes `factory/build/media/` (raw RGBA footage),
  `factory/build/shots/*.json`, `factory/build/plan.tsv`, and
  `factory/build/soundtrack.wav`.
- `factory/build.sh` renders each shot with `hemocut-engine render-seq` in
  parallel and pipes PPM frames to ffmpeg for codec I/O only.
- `factory/PROMPT.md` is the creative brief and reusable prompt; see
  `factory/README.md` for the drop-folder and tuning guide.

## Server API

All endpoints are same-origin; mutations reject a foreign `Origin` header (403). JSON bodies are capped (4 MB, 64 KB for small endpoints; uploads 512 MB, streamed to disk).

| Method & path | Purpose |
| --- | --- |
| `GET /api/health`, `GET /api/config` | runtime status; never includes secrets or server paths beyond the inference base |
| `PUT /api/config` | save/clear `opencodeApiKey`, set `model` (validated, written 0600) |
| `GET /api/models` | live chat-completions model list from Go, cached 10 min, bundled snapshot as fallback |
| `GET /api/ai/usage` | Go rolling/weekly/monthly meters |
| `POST /api/ai/chat` | SSE stream: `delta`, then `done` (`say`, `plan`, `usage`) or `error` |
| `GET /api/projects`, `POST /api/projects` | list / create from the engine template |
| `GET/PUT/DELETE /api/projects/:id` | read, validate+save (engine `info`), delete |
| `POST /api/projects/:id/apply` | engine `apply`; the only path for AI plans and structural edits |
| `POST /api/projects/:id/media` | raw binary upload (`x-filename` header or `?filename=`), ffmpeg ingest |
| `PATCH /api/projects/:id/media/:mid` | `{ favorite: boolean }` → persist the favorite star in `meta.json`, return `{ media }` |
| `GET /api/projects/:id/media/:mid/:file` | `poster.jpg` or `NNNNN.jpg` preview frames only |
| `POST /api/projects/:id/render` | `{ time_ms, width }` → PNG via engine `render` + ffmpeg |
| `POST /api/projects/:id/export` | start MP4 job → `202 { job }`; parameters `height`, `fps` |
| `GET /api/jobs/:id`, `GET /api/jobs/:id/file` | job status / download when done |

### Chat streaming

`POST /api/ai/chat` takes `{ projectId, message, model?, history?, image?, sessionId? }`. The server:

1. loads the project and media list, resolves the model against the Go chat-completions catalog (rejecting unknown models before calling upstream),
2. builds `[system, ...last ≤8 history turns, user]`; with a vision model and a `data:image/(png|jpeg|webp);base64,…` image (≤2.5 MB string) the user content becomes an OpenAI-style `text` + `image_url` array,
3. opens an SSE upstream request to `${base}/openai/v1/chat/completions` with `stream: true`, `stream_options.include_usage`, `User-Agent: hemocut/0.1 …` and `x-opencode-session` (custom `sessionId` when it matches `[A-Za-z0-9_-]{6,64}`, else `hemocut-<projectId>`),
4. forwards text deltas as `data: {"type":"delta","text":…}`; on completion extracts the plan and sends `data: {"type":"done", "say", "plan", "usage", "model", "sessionId", "imageAttached", "finishReason"}`.

If the browser disconnects, the upstream request is aborted. Upstream HTTP 401/402/403/429 are mapped to plain-language messages and delivered as an SSE `error` event (or a 400 JSON before streaming starts if the key/model/project is missing).

Secrets never appear in API responses, logs, or the repository. Only `config.json` (0600) or environment variables hold the key.

## Media pipeline (ffmpeg = codec I/O only)

1. **Upload** — the server streams the request to a temp file, probing it with `ffprobe` (`width`, `height`, `duration`, fps, audio presence, codecs).
2. **Classify** — images (jpg/jpeg/png/webp/bmp/tiff/avif/gif; animated gif > 0.2 s is treated as an image still) vs videos (common containers, any non-image with duration).
3. **Proxy size** — `fitWithin(source, 640×360)` preserving aspect, dimensions rounded to even numbers.
4. **Frames**
   - image: one `00000.rgba` via ffmpeg rawvideo, plus `poster.jpg`.
   - video (≤120 s): ffmpeg decodes to raw RGBA at 12 fps on stdout; the server slices the stream into fixed `w*h*4` frames and writes `NNNNN.rgba`; a second ffmpeg pass writes `NNNNN.jpg` previews; the first JPEG becomes `poster.jpg`. `frames` in `meta.json` is the actual decoded count.
5. **Engine document** — `add_clip` for a media item copies `src, src_kind, src_w, src_h, src_fps, src_frames` from the metadata. At render time the engine computes `idx = min(frames-1, floor((trim_in_ms + localTime) * src_fps / 1000))` (or 0 for images).

Limits enforced in v0.1: 512 MB uploads, 120 s videos, proxies ≤640×360, images ≤100 MP.

### Export pipeline (4K UHD / 60 fps ready)

`POST /api/projects/:id/export { height?, fps?, mediaQuality? }`

- `height`: 128–2160, default `min(2160, project.height)` (a 4K project defaults to 2160p).
- `fps`: 1–60, default `min(project.fps, 60)` (a 60 fps project defaults to 60).
- `width`: derived from the project aspect, forced even, capped at 3840 (if capped, height is recomputed; max output is 3840×2160).
- `mediaQuality`: `auto` (default) or `proxy`.

Jobs move through two phases (`job.status`: `preparing` → `running` → `done`/`failed`; `job.stage` is human text; `job.progress` is 0–1):

```
1. prepareExportMedia()   status "preparing"   progress 0 → 0.10
   ├─ photos  : extract one master RGBA frame from <media>/source at fitWithin(source, export W×H) (≤3840×2160)
   ├─ videos  : extract raw RGBA frames from <media>/source for [trim_in, trim_in+dur) at the export fps
   │            full tier = fitWithin(source, export W×H); half tier = half those dimensions; or proxy
   │            chosen by the temp byte budget BLOODCUT_MASTER_TMP_BUDGET_MB (default 6144 MB)
   └─ every clip gets an alias src "xN" under media/<pid>/.export-<jobId>/ (symlink to the proxy dir,
      symlink to an image master dir, or a real dir with extracted master frames). The export project
      clone carries matching src_w/src_h/src_frames/src_fps/trim_in_ms; the stored project is untouched.
2. exportVideo()          status "running"     progress 0.10 → 1.0
   hemocut-engine render-seq W H FPS 0 COUNT exportRoot ──PPM stream──▶ ffmpeg image2pipe → libx264 → MP4
3. cleanup                remove .export-<jobId>/ (masters + links)
```

`job.mediaPlan` reports, per media clip, `quality: "master"|"proxy"`, effective `width`/`height`, `fps`, extracted `frames` and a `reason` for proxy fallbacks. Extraction failures fall back to the next tier/proxy rather than failing the export. The master workspace is always removed in `finally`.

Output is H.264 High profile (`yuv420p`, `veryfast`, CRF 20, `+faststart`, level selected by x264; 4K60 uses level 5.2), video-only. Jobs live in server memory (max ~80) while files stay under `data/projects/<id>/exports/`.

Validation example (dev box, 12-core x86-64): the stock 12 s 4K60 demo exported 720 frames to a 3840×2160 H.264 High@5.2 MP4 in ~60 s; a 0.5 s 4K60 engine test exports 30 frames inside the automated test suite.

## Preview vs. engine renderer

The browser renders the live preview in `studio/public/js/render.js`; the engine renders exports in `engine/render.blood`. They implement the same layer order and formulas so the picture matches closely:

```
1. background gradient (top → bottom)
2. video tracks (array order, clips in track order)
3. 3D scene (all active objects, faces painter-sorted back to front)
4. overlay tracks (array order)
```

Details that matter for parity:

- **2D pose**: smoothstep keyframes, base fields when a clip has no keys; with keys the keys fully define x, y, scale, rotation, opacity.
- **Text**: cell = `floor(scale * H / 360 + 0.5)` px per font pixel, minimum 1, capped at 2048; glyph rows 8×8, bit 0 leftmost; lines advance 10 cells; line centred in the frame plus `x·W/project.width`; block centred vertically plus `y·W/project.width`; chars outside ASCII 32–126 render as `?`; rotation ignored.
- **Media**: cover-fit (source cropped to the frame aspect then drawn into the frame rectangle), transform `x,y` scaled by render width / project width, clockwise-positive rotation, inverse sampling in the engine (bilinear), browser `drawImage` with cover crop.
- **Background / colour clips**: vertical gradient with `opacity`.
- **3D**: object rotation `Rz·Ry·Rx`, camera view = `Rx(-rx)·Ry(-ry)·(p − C)`, focal = `(H/2)/tan(fov/2)`, near plane `z = −0.1` clipped with Sutherland–Hodgman, backface culling for boxes, double-sided planes, flat shading `0.30 + 0.72·max(0, N·L)` with `L = normalize(0.35, 0.82, 0.55)`, opacity blend.
- **Fill differences**: the engine fills pixels with nearest-integer truncation and hard edges; the browser uses Canvas anti-aliased polygons and image smoothing. Colours, layout and timing are the same.

Canvas preview resolution is 768 px wide (height derived from the project aspect). Export uses the requested size.

## Studio client state model

- `state.project` is the live document; the server copy is authoritative after every save/apply.
- **Structural edits and AI plans** go through `/apply` (engine-generated ids for splits, explicit `c_ui_*`/`t_ui_*` ids for user actions, `c_ai_*` ids from the Director).
- **Continuous edits** (sliders, colour pickers, typing, timeline drags, trim) mutate a local clone for instant preview and persist via `PUT /api/projects/:id`; a gesture pushes one undo snapshot and schedules one debounced save. Invalid saves roll the client back to the last server-confirmed JSON.
- **Project settings** (Projects sheet) edit name, duration, resolution preset, fps (24/30/60), and backdrop gradient. Changing resolution rescales every 2D clip's base `x/y` and keyframe `x/y` by `newW/oldW`, `newH/oldH` so existing compositions stay put; 3D is resolution-independent. New projects come from the engine template at 3840×2160 @ 60 fps.
- **Keyed items**: moving a slider on a clip/object that already has keyframes upserts a key at the playhead locally and sends `key_clip` / `key_object` on release.
- **Timeline rules**: clips on one track may not overlap. Adding text, cards or media picks the first compatible track with a free gap, otherwise adds a new track in the same plan. Dragging onto another track is allowed only between compatible kinds (text ↔ overlay, media/colour ↔ video); conflicting drops are rejected client-side and by the engine.
- **Undo/redo** keeps up to 40 JSON snapshots locally; applying a snapshot saves it back through the engine validator.

## Failure handling

| Failure | Behaviour |
| --- | --- |
| Engine binary missing | Server reports `engine.available = false`; app shows the build hint instead of an editor |
| Invalid edit op (UI or AI) | HTTP 422 with the engine's message; project untouched; toast / plan stays unapplied |
| Invalid PUT | Same validation path; client rolls back |
| ffmpeg missing | `/api/health` reports it; media import/export/frame PNG disabled with a clear message; timeline and engine still work |
| Go 401/402/403/429/5xx | Mapped message as SSE `error` or JSON; no partial assistant plan is applied |
| Go unreachable | Model list falls back to the bundled snapshot; chat reports a connection error |
| Browser disconnect mid-chat | Upstream request aborted; no stray work |
| Export failure | Job status `failed` with ffmpeg/engine stderr tail; `.export-<id>` workspace cleaned |
| Master extraction fails / budget too small | That clip drops to the half tier or proxy; job continues and `mediaPlan[].reason` explains why |

## Deliberate non-goals for v0.1

Audio tracks/mix, transitions, keyframe editing in curves, multi-user auth, native Android/iOS packages, non-chat-completions model adapters, cloud storage, and real-time collaboration are out of scope right now. See [roadmap.md](roadmap.md).
