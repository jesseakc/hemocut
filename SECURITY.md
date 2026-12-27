# Security

Hemocut v0.1 is an early local-first tool, not an audited multi-user service. This page describes the model, what is in place, and what to watch for.

## Reporting

Please report vulnerabilities privately via GitHub Security Advisories on `jesseakc/hemocut` (Security → Report a vulnerability) rather than a public issue. Include reproduction steps and affected version/commit. This is a volunteer project; expect best-effort response times.

## Secrets: OpenCode Go API key

- Provided either through environment variables (`BLOODCUT_OPENCODE_API_KEY` or `OPENCODE_API_KEY`, which take precedence) or the Settings modal.
- Saved keys go to `data/config.json` written with mode `0600` inside the data directory; the directory is created `0700` when missing. On platforms without POSIX modes the chmod is best-effort.
- The server never includes the key in API responses, logs, error messages, or HTML. `GET /api/config` returns only `{ configured: boolean, keySource: "env" | "file" | null, model }`.
- Outbound OpenCode requests are made from Node's `fetch` (TLS via Node), not from Blood's pre-alpha TLS stack. Upstream error bodies are parsed for a message; they are not logged with headers.
- Clear a saved key from Settings ("Remove saved key") or delete the `opencodeApiKey` field. Environment keys cannot be removed from the UI; unset the variable.
- Never put real keys in `.env` files inside the repo, issues, screenshots, or AI prompts. `.gitignore` excludes `data/` and `bin/`.

## Studio server exposure

- Default bind is `127.0.0.1:8787`. Setting `BLOODCUT_HOST=0.0.0.0` exposes the studio to the network **without authentication in v0.1**; the startup banner warns when you do this.
- Anyone who can reach the port can read/modify/delete projects, upload media (up to 512 MB each), start renders/exports (CPU/disk), change the stored key/model, and spend your OpenCode Go allowance through `/api/ai/chat`.
- Recommended: keep the default localhost bind, or use a trusted LAN, or a private overlay (Tailscale/WireGuard). Do not port-forward it to the public internet.
- Mitigations in place: strict same-origin check for mutating requests with an `Origin` header (CSRF guard), restrictive Content-Security-Policy (`default-src 'self'`, `img-src 'self' data: blob:`, no inline scripts), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, JSON/upload size limits, id regex validation, static path traversal checks, media routes limited to `poster.jpg` / `NNNNN.jpg`.
- The Director/export APIs do not add CORS headers, so browsers treat them as same-origin only.

## Input handling and the AI boundary

- Model output is untrusted text. It is parsed defensively into a plan (≤64 ops with a string `op`); nothing is executed as code, HTML, shell or URLs.
- Every op is interpreted by the Blood engine with a closed vocabulary and typed fields. The engine validates ranges, references, id uniqueness and overlap before returning a project; failure returns no project. The server never writes an unvalidated project to disk.
- filenames from uploads are stored only as display metadata (truncated to 120 chars); on-disk paths use generated ids (`m_<hex>`). Engine media paths use the validated `src` id (`[a-z0-9_-]{1,64}`) under the server-supplied media root. Originals are kept as `data/media/<project>/<media>/source` (not routable over HTTP). During exports, the engine reads temporary aliases (`x<N>` symlinks under `data/media/<project>/.export-<jobId>/`) built by the server.
- ffmpeg/ffprobe are spawned with argument arrays (no shell), with timeouts and output caps. Uploaded files are untrusted input to ffmpeg: keep ffmpeg current, and run the studio under a low-privilege user account.
- The browser escapes all interpolated strings (project/clip/media names, chat text, op descriptions, error messages) before inserting HTML.
- The preview canvas is read with `toDataURL` only to attach the current frame for vision models when the user keeps the "Frame" toggle on.

## Resource limits

- JSON bodies: 4 MB default (64 KB for small controls, 3.5 MB for chat). Uploads: 512 MB streamed to disk. Export: height 128–2160, width ≤ 3840, fps 1–60, duration up to 1 hour (engine hard limit), default = project resolution/fps capped at 4K60. Export-time master extraction is bounded by `BLOODCUT_MASTER_TMP_BUDGET_MB` (default 6144 MB) and raw frames are deleted when the job ends. Engine/ffmpeg subprocesses have timeouts and kill on oversize output. A 4K60 export or master extraction is CPU-, disk- and memory-intensive by design; treat it like any local render farm job.
- Jobs are kept in memory (max ~80, completed jobs pruned first) and files under `data/projects/<id>/exports/`.
- In-memory models cache: 10 minutes.

## Known limitations / threat model exclusions

- No user accounts, roles, rate limits, CSRF tokens beyond Origin checking, or audit trail.
- Plain HTTP on LAN means anyone on the path can read traffic including project data and chat messages (the API key is never sent to clients, but requests to the server can be observed/modified). Use localhost or a private encrypted network.
- `data/` is not encrypted at rest. Uploaded originals are kept in `data/media/` for master exports and are only as protected as the data directory (0600-ish defaults depending on umask; the directory is created with process defaults in v0.1, so restrict the data directory/permissions yourself on shared machines).
- No sandboxing of engine/ffmpeg child processes beyond OS user permissions.
- OpenCode Go usage and billing depend on OpenCode's own service, terms, and limits.

## Dependency surface

- Studio: Node.js built-ins only, no npm dependencies.
- Engine: Blood `std` only, no third-party packages, no FFI; built with Clang.
- External binaries: `hemocut-engine` (built from this repo), `ffmpeg`, `ffprobe`.
- Browser assets: self-hosted JS/CSS/fonts/icons; no CDN or third-party requests. Fonts are OFL (Syne, IBM Plex, Press Start 2P); legacy font8x8 fallback is public domain.
