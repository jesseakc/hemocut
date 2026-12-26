# Roadmap

Hemocut v0.1 is a complete *vertical slice*: phone PWA → Director plan → Blood engine validation/application → engine-rendered frames → **4K UHD 60 fps MP4**. The next milestones deepen the editor without diluting that contract (Blood owns edits and frames; AI proposes; the user approves).

## Near term (v0.2)

- **Audio**: audio tracks, per-clip gain, fades, original clip audio in exports (engine timeline + ffmpeg filter graph), mute/solo and waveform strips in the timeline.
- **Transitions**: cross-dissolve, dip-to-black, slide/whip between adjacent clips as first-class engine ops + preview/export parity.
- **More 3D**: spheres (low-poly, flat shaded), torus/cylinder, per-face palette or two-tone shading, camera keyframes, lights (directional presets), and wireframe/texture-lite patterns driven by deterministic hash colours.
- **Transforms & text**: text rotation, outline/shadow bands, alignment presets, font-size bundling with the bitmap font; media "object-fit" modes (cover/contain) and crop handles.
- **Timeline polish**: multi-select, snapping to clip edges/markers, ripple delete, copy/paste, marker pins, drag-to-reorder tracks, tap-and-hold tooltips.
- **Project thumbnails**: render frame 0 via the engine for the project picker.

## AI Director

- **Adapters** for Anthropic-messages (Claude, Qwen), OpenAI Responses (Grok, GPT) and Gemini models from the same Go key, so the whole Go catalog is usable.
- **Video input**: send short proxy clips or sampled frame contact sheets to models that accept `video/*` (Kimi K3.x, GLM-5.3-Flash, MiMo, Qwen, Gemini) for "find the best 6 seconds" style requests.
- **Plan repair loop**: on engine rejection, feed the validation message back to the model once for a corrected plan (still user-approved), toggleable for cost control.
- **Templates & memory**: saved style presets ("teaser", "product promo") and per-project Director notes.
- **Auto-captions**: transcribe with OpenCode Go transcription models, then generate timed bitmap title clips; requires audio ingest first.

## Platform & performance

- **On-device packaging**: Android app wrapper (TWA/WebView) with a bundled `android-arm64` engine build via JNI; Termux quick-start script; CI job cross-compiling the engine for Android ARM64.
- **Hardware acceleration**: keep the CPU engine as the reference; add an optional GPU/WebGPU preview or native backend behind the same project/ops contract.
- **Smarter master media**: currently 4K60 master frames are raw RGBA extracted per export into a temp workspace (large: ~25 MB per 4K frame; budgeted and cleaned up). Move to compressed intermediate master frames (e.g. JPEG/FFV1 decoders in Blood) or a streaming frame server so long 4K60 clips need far less temp disk and time; add per-clip quality overrides and a progress readout per clip.
- **Encoders & containers**: optional HEVC (H.265) / AV1 and hardware encoders where available, PNG frame-sequence export, project archive export/import, and audio muxing at 4K60.
- **Renderer parity tests**: golden-frame comparison between `render.js` and `engine/render.blood` (tolerance-based) in CI, driven by Playwright or a Canvas-free reference.

## Reliability, security, collaboration

- Optional access token / passcode for LAN mode; HTTPS guidance and a first-run setup flow.
- Persistent export queue (survive server restarts) with resumable job status and cancellation.
- More engine tests around pathological inputs (extreme coordinates, huge durations, Unicode text, malformed media files) and fuzzing the JSON decoder boundary through `apply`.
- Request-size and rate limiting for exposed deployments; audit logging without key material.

## Explicitly not planned for now

Cloud rendering/accounts, real-time multiplayer, proprietary LUTs/codecs, a native iOS app, and an asset marketplace. If the community wants them, they belong in separate packages/plugins rather than the core.
