# The AI Director (OpenCode Go)

The Director turns a natural-language request into a **plan** — a JSON array of Hemocut engine ops — using models from your own [OpenCode Go](https://opencode.ai/docs/console/go/) subscription. It never edits the project directly. The flow is always:

```
your message (+ optional preview frame)  →  model reply  →  plan card  →  you tap Apply  →  hemocut-engine validates & applies  →  undoable project change
```

## Setup

- API key: OpenCode Console → **API keys** → paste in Hemocut **Settings**, or set `OPENCODE_API_KEY` / `BLOODCUT_OPENCODE_API_KEY` (environment overrides the stored key). Cleared keys fall back to the environment if present.
- Stored location: `data/config.json`, mode `0600`, field `opencodeApiKey`. The browser only ever sees `{ configured, keySource, model }`.
- Endpoint: `https://opencode.ai/inference/go` (override with `BLOODCUT_OPENCODE_BASE_URL` for tests/proxies).
- Models: the server fetches `GET /v1/models` (10-minute cache, optional key) and keeps only `type: "chat"` entries that expose `api["chat-completions"]`. If the request fails it falls back to the bundled snapshot in `studio/lib/fallback-models.mjs`. Choosing an unavailable model returns HTTP 400 before any upstream call.

### Supported models in v0.1

Only **OpenAI chat-completions** models are wired up. From the December 2026 catalog (21): `deepseek-v4.1-flash` (default, text + image), `deepseek-v4.1-flash-fast`, `deepseek-v4-pro`, `glm-5.3`, `glm-5.3-flash`, `glm-5.3-fast`, `glm-5.4`, `hy4`, `hy4-flash`, `kimi-k3`, `kimi-k3.1-pro`, `kimi-k3.1-pro-fast`, `kimi-k3.2-flash`, `longcat-2.5`, `mimo-v2.6-flash`, `mimo-v2.6-pro`, `minimax-m3.1-flash`, `minimax-m4`, `step-5`, plus contributor/free models. Vision models (input includes image/*) receive the optional preview frame; video-capable models are flagged in the picker but video input is not sent yet. Anthropic-messages (Claude, Qwen), Responses (Grok, GPT) and Gemini models are filtered out until their adapters exist.

### Request shape and etiquette

- `POST {base}/openai/v1/chat/completions` with `Authorization: Bearer <key>`, `Content-Type: application/json`, `Accept: text/event-stream`.
- `User-Agent: hemocut/0.1 (+https://github.com/jesseakc/hemocut)` on every OpenCode request — the Go docs ask clients to identify themselves with their own user agent instead of a generic SDK name.
- `x-opencode-session`: a stable id per project conversation. The browser creates `hc_<16 hex>` for a chat session (reset when switching projects); the server validates it against `[A-Za-z0-9_-]{6,64}` and otherwise uses `hemocut-<projectId>`.
- `stream: true`, `stream_options: { include_usage: true }` so cost/allowance arrives in the final chunk (`usage.opencode`, e.g. `billing_source`, `list_cost`, `allowance`).
- `GET {base}/v1/usage` powers the 5h / weekly / monthly bars in the Director header and Settings.
- Go is a paid subscription for coding-agent-style workloads and is monitored for abuse. Hemocut sends one normal chat request per user message, no background polling, no automatic retries; the usage meters and `429` messages are shown verbatim. Use your own account and quota.

## What the model sees

The system prompt (built fresh every turn by `studio/lib/director.mjs`) contains:

1. Role: "Hemocut Director, a senior video editor and 3D motion designer embedded in a mobile video + 3D editor."
2. The op reference: every op with its fields, coordinate conventions, keyframe semantics, the no-overlap rule, and an example fade plan. It tells the model to read `width`/`height`/`fps` from the project JSON (starter projects are 4K UHD 60 fps; others may be 1080p or vertical) and that text `x/y` offsets are in project pixels — e.g. a top title sits near `y ≈ -0.18 × height` (−390 on 4K 16:9, −195 on 1080p), a lower third near `+0.3 × height` — while text `scale` is resolution-independent (4–6 for titles, 1.2–1.8 for captions). Timing stays in integer milliseconds regardless of fps.
3. Reply format rules: 1–2 short sentences of plain text, plus **at most one** fenced ```plan``` block containing `{"ops": [...]}` (≤24 requested, server accepts up to 64); no comments/trailing commas; omit the block when no edit is needed.
4. The current **project JSON** (complete document) and a compact **media library** list (`id, name, kind, src_w, src_h, src_fps, src_frames, duration_ms`) so it can add uploaded media.
5. Optional vision input: when the selected model accepts images and **Frame** is enabled, the current preview canvas is sent as a JPEG (`data:image/jpeg;base64,…`) alongside the user's text. The browser caps it at 2.5 MB; the server validates the data-URL prefix and size; non-vision models silently skip it (`imageAttached: false`).

Conversation history is kept in the browser (last 8 user/assistant turns, assistant content is the plain-text `say` without the plan block). Because the project JSON is rebuilt each turn, the model always sees the result of previously applied plans.

### Live example

Prompt: *"Add a bold title that says LIVE FROM THE PHONE with a quick fade in and out near the start. Keep the existing look."* — on the 1080p template used for this run, `deepseek-v4.1-flash` replied in ~5 s with:

```json
{"ops":[
  {"op":"add_track","kind":"overlay","name":"Live Title","id":"t_ai_live"},
  {"op":"add_clip","track":"t_ai_live","kind":"text","id":"c_live","name":"Live tag","text":"LIVE FROM THE PHONE","at_ms":600,"dur_ms":1800,"x":0,"y":-140,"scale":3,"color":"#ffffff"},
  {"op":"key_clip","clip":"c_live","at_ms":600,"opacity":0},
  {"op":"key_clip","clip":"c_live","at_ms":850,"opacity":1},
  {"op":"key_clip","clip":"c_live","at_ms":2100,"opacity":1},
  {"op":"key_clip","clip":"c_live","at_ms":2400,"opacity":0}
]}
```

The engine applied all six ops in one step (tracks 3 → 4, clips 5 → 6) and rendered the new title with the 3D scene beneath it. (On today's 4K UHD 60 fps template the prompt guides the model to double pixel offsets such as `y` while keeping `scale` the same.)

## Reply parsing (`extractPlan`)

1. Scan fenced blocks tagged `plan`, `json`, or untagged; every block is `JSON.parse`d; the **last** block that yields a valid plan wins. A valid plan is an object with an `ops` array; ops must be objects with a string `op` field; the list is capped at 64.
2. If no fenced block works, scan for balanced `{…}` objects in the text (string/escape aware) and take the last one that parses to a valid plan (handles models that ignore the fence request).
3. Malformed JSON, missing `ops`, empty `ops`, or non-plan JSON are ignored → the message is shown as plain advice.
4. `stripPlanBlock` removes fenced blocks from the visible chat text. `say` is the clean text; if empty and a plan exists the card shows "Plan ready."

The parser is defensive, not trusting: it never executes model output. **The engine's validator is the security boundary** — every op is a closed-vocabulary instruction, fields are type-checked by Blood's JSON decoder, values are range-checked, and ids are checked for collisions. Strings from the model are only ever stored as data (titles, names, colours); the app HTML-escapes all interpolated text.

## The plan card and Apply

- Each op is summarised for humans (`op name` + key arguments) — up to 8 rows, then "+ N more".
- **Apply plan** posts `{ ops }` to `/api/projects/:id/apply`; the engine applies all ops or none. On success the card shows `✓ Applied · N edits`, the project refreshes (timeline, preview, inspector), and the action becomes one undo step. On failure the engine's message is toasted, the card returns to its unapplied state, and the project is unchanged.
- **Dismiss** hides the card (the chat text stays).
- While a plan is applying, buttons are disabled. Applying does not require the preview to stop playing, but the project updates atomically at the end.

## Guardrails and failure modes

| Situation | What happens |
| --- | --- |
| No API key | Chat endpoint returns `400 {error:"ai_not_configured"}`; app opens Settings |
| Unknown / unsupported model | `400` with a hint listing available chat models |
| Key invalid / no Go plan | Upstream 401/403 mapped to a plain message as SSE `error` |
| Go limit reached | Upstream 429 message surfaced (usage bars also turn amber/red at 75/95%) |
| Balance exhausted | Upstream 402 mapped to a clear message |
| Stream drops or browser cancels | Partial text is kept and marked stopped; no plan is applied |
| Model returns invalid JSON | No plan card; message shown as text |
| Model invents conflicting ids, overlaps clips, puts text on a video track, uses bad colours, or any other invalid op | Engine rejects the whole plan with a specific message (e.g. `clip c_ai overlaps clip c3 on track t2`) |
| Model tries to access files / URLs | Impossible: ops only reference declared fields; media paths are validated ids under the project's media folder |

## Known limitations

- One-shot plans only: no tool loop or multi-step self-correction. If a plan is rejected the user can tell the Director what the error was and ask again.
- Plans are capped at 24 ops by prompt (64 accepted) so they stay reviewable on a phone.
- Only the current frame is sent as an image; video clips, audio and full transcripts are not sent. Models with native video input are listed but not fed video yet.
- Token usage is displayed only through Go's `opencode.allowance`/cost fields when the API returns them; no local billing ledger.
