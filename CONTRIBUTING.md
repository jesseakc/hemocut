# Contributing

Thanks for being interested in Hemocut! Issues and PRs are welcome. This is an early project, so small focused changes with tests land fastest.

## Setup

```sh
# Engine (Blood 0.0.23 + Clang 16+)
cd engine
blood test
blood check && blood lint
blood build hemocut.main -o ../bin/hemocut-engine

# Studio (Node 20+; no npm install needed)
cd ../studio
npm test
npm start          # http://127.0.0.1:8787
```

ffmpeg/ffprobe enable media import, PNG frame checks and MP4 export; engine tests, timeline edits and previews work without them.

## What to work on

- Check open issues, especially the roadmap themes in [docs/roadmap.md](docs/roadmap.md).
- Good first PRs: new Director quick prompts, additional 3D primitives (add engine + preview + tests), UI polish on small screens, docs fixes.
- Bigger changes (new ops, model adapters, on-device packaging): open an issue first so we can agree on the contract.

## Ground rules

1. **The Blood engine stays the authority** for project validity, edit semantics and exported frames. New editing features get an engine op (or validator rule) + tests; the browser preview mirrors the same maths in `studio/public/js/render.js` so scrubbing stays instant.
2. **No new npm dependencies.** The studio is deliberately zero-dependency Node ESM + browser ES modules. Vendored browser assets need an open license and a note in `README.md`.
3. **No secrets or user data in the repo.** Never commit `data/`, API keys, or uploads. Tests use temporary directories and local stubs.
4. **Model output is untrusted.** Anything coming from the Director goes through plan parsing and `hemocut-engine apply`; do not add code paths that mutate projects directly from model text.
5. **Keep docs in sync.** If you add or change an op: update `engine/edit.blood`, the Director prompt in `studio/lib/director.mjs`, the tables in `docs/engine.md` and `docs/ai-director.md`, and tests.
6. **Blood style** for engine code: `pub`/`priv` explicit, `let` (no `let mut`), `is .Some(x)` patterns, `fails` after `needs`, `///` docs; run `blood lint --fix` before the final `blood check && blood lint && blood test`.
7. **JS style**: two-space indent, single quotes, no semicolons, `const`/`let`, escape interpolated strings with `esc()` when building HTML.

## Tests and verification

- Engine: `cd engine && blood test` (15 tests, including a full 4K UHD frame render) and the finish gate `blood check && blood lint`.
- Studio: `cd studio && npm test` (22 tests: parser, Go client with a local stub, engine bridge, server E2E including media upload, media favorites persistence, master-tier export, proxy fallback, and a real 4K60 MP4 export probed with ffprobe).
- UI changes: run the server and check mobile (390×844) and desktop (1440×900). If you touch the preview renderer or CSS, include before/after screenshots in the PR description.
- Do not call the live OpenCode Go API from automated tests. The server test suite uses an in-process stub that asserts the UA, auth, session header and request body shape.

## PR checklist

- [ ] `blood test`, `blood check`, `blood lint` pass in `engine/`
- [ ] `npm test` passes in `studio/`
- [ ] No secrets, `data/`, `bin/` or `node_modules/` staged
- [ ] Docs/op tables updated when behaviour changed
- [ ] Screenshots attached for visible UI changes

By contributing you agree your contributions are licensed under the MIT License.
