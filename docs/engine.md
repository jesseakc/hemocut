# The Hemocut engine (Blood)

`engine/` is a Blood package (`name: "hemocut"`, entry `hemocut.main`) compiled to `bin/hemocut-engine`. It has no dependencies beyond `std` and declares capabilities `[.Fs, .Env, .Stdio]` (tests also use `.Clock`, `.Random`). It never opens a socket.

Tested with Blood `0.0.23` (`toolchain` pinned in `engine/package.blood`) and Clang 16+. The starter template is **4K UHD 3840×2160 @ 60 fps**; the engine accepts documents up to 4096×4096 and 120 fps, and renders frames up to 4096×4096.

## Commands

```sh
cd engine
blood test      # 15 tests: ops, validation, keyframes, media, 4K render, pixel checks
blood check
blood lint      # 0 findings (advice rules allowed in blood-lint.json)
blood build hemocut.main -o ../bin/hemocut-engine
```

The binary reads/writes JSON on stdin/stdout (`template`, `info`, `apply`, `render`, `render-seq`, `version`). See [architecture.md](architecture.md#engine-cli-contract-binhemocut-engine) for the contract.

## Project document

All times are integer milliseconds. JSON keys are snake_case exactly as the struct fields.

```jsonc
{
  "version": 1,
  "name": "Hemo Demo",
  "fps": 30, "width": 1920, "height": 1080,
  "duration_ms": 12000,
  "background": "#070711", "background2": "#1b1236",   // frame gradient, top → bottom
  "next_id": 6,                                         // counter for generated ids
  "tracks": [
    { "id": "t1", "name": "Footage", "kind": "video", "clips": [ /* Clip */ ] }
  ],
  "scene": { "camera": { /* Camera */ }, "objects": [ /* SceneObject */ ] }
}
```

### Clip

| field | default | meaning |
| --- | --- | --- |
| `id`, `kind`, `name` | `""`, `"color"`, `""` | `kind` ∈ `color` \| `image` \| `video` \| `text` |
| `start_ms`, `dur_ms` | 0, 3000 | position on the project timeline; active when `start ≤ t < start+dur` |
| `trim_in_ms` | 0 | offset into a video source |
| `src`, `src_kind` | `""` | media id (folder under `MEDIA_ROOT`) for image/video |
| `src_w`, `src_h`, `src_fps`, `src_frames` | 0 | source proxy metadata (required for image/video; fps ≥ 1 for video) |
| `text` | `""` | text clip content (`\n` for line breaks) |
| `color`, `color2` | `#ffffff`, `#000000` | text colour, or top/bottom gradient colours of a colour clip |
| `x`, `y` | 0 | pixel offset from frame centre in project pixels (media/text) |
| `scale`, `rotation`, `opacity` | 1, 0, 1 | transform (text ignores rotation; colour clips use only opacity) |
| `keyframes` | `[]` | `ClipKey { t_ms, x, y, scale, rotation, opacity }`, `t_ms` relative to clip start |

### Track

`{ id, name, kind: "video"|"overlay", clips: [...] }`.
- `video` tracks hold `color`, `image`, `video` clips.
- `overlay` tracks hold `text` clips.
- Clips on one track cannot overlap. Track order is layer order: video tracks are drawn in array order, then the 3D scene, then overlay tracks in array order.

### Scene object and camera

```jsonc
// SceneObject
{ "id":"o1", "kind":"box"|"plane", "name":"Hero cube",
  "x":0, "y":0, "z":0, "rx":0, "ry":0, "rz":0, "sx":1, "sy":1, "sz":1,
  "color":"#e85d75", "opacity":1, "start_ms":0, "dur_ms":3600000,
  "keyframes":[ { "t_ms":0, "x":0, "y":0, "z":0, "rx":0, "ry":0, "rz":0, "sx":1, "sy":1, "sz":1 } ] }

// Camera
{ "x":0.6, "y":1.8, "z":6.4, "rx":-10, "ry":8, "fov":50 }
```

- World: right-handed, +X right, +Y up, +Z toward the viewer. Camera sits at `(x,y,z)` and looks toward −Z by default.
- Rotation order for objects is X, then Y, then Z.
- Boxes are centred unit cubes scaled by `(sx,sy,sz)`. Planes are double-sided quads in the local XY plane (use `rx: -90` for a floor).
- Camera: `rx` is pitch in degrees (positive looks up), `ry` yaw (positive turns left), `fov` vertical field of view (10–120).
- Objects are active on `[start_ms, start_ms+dur_ms)`; the default one hour effectively means "always".

## Keyframes

- `keyframes[].t_ms` is relative to the clip/object's `start_ms` (range 0..=`dur_ms`).
- If an item has **no** keyframes its base transform is used. If it has **any** keyframes, the keyframes fully define the pose (base transform fields are ignored; `color`, `name`, `text`, `src`, timing remain base fields).
- Between two keys the pose is interpolated with cubic smoothstep (`t*t*(3-2t)`); before the first / after the last key the first / last key is held. Duplicate key times are collapsed by the key ops.
- Clip pose fields: `x, y, scale, rotation, opacity`. Object pose fields: `x, y, z, rx, ry, rz, sx, sy, sz` (object opacity is **not** keyable).

## Edit ops

`apply` takes `{"project": Project, "ops": [Op...]}`. `Op` is a flat JSON object; fields not relevant to the op are ignored. Optional numeric fields are omitted from JSON when unused. Unknown fields are ignored by the JSON codec; unknown `op` names fail.

| op | required fields | optional fields | behaviour |
| --- | --- | --- | --- |
| `add_track` | — | `kind` (`video` default), `name`, `id` | appends a track; returns id in the new project |
| `remove_track` | `track` | — | removes the track and its clips |
| `add_clip` | `track`, `kind` | `id`, `name`, `at_ms` (start, default 0), `dur_ms` (default 3000), `trim_in_ms`, `text`, `color`, `color2`, `src`, `src_kind`, `src_w`, `src_h`, `src_fps`, `src_frames`, `x`, `y`, `scale`, `rotation`, `opacity` | appends a clip to a compatible track; grows `duration_ms` if needed |
| `remove_clip` | `clip` | — | removes a clip |
| `split_clip` | `clip`, `at_ms` | — | `at_ms` strictly inside the clip; left keeps the id, right gets a fresh id; keys split and shift, video `trim_in_ms` advances, right adopts the sampled pose at the split |
| `move_clip` | `clip`, `at_ms` (new start) | `track` (new track), `trim_in_ms` | repositions and optionally moves the clip to another compatible track; grows duration |
| `set_clip_start` | `clip`, `at_ms` | `trim_in_ms` | moves within the same track |
| `resize_clip` | `clip`, `dur_ms` ≥ 1 | — | changes duration, drops keys past the new end, grows duration |
| `set_text` | `clip`, `text` | — | text clips only |
| `set_color` | `clip` | `color`, `color2` | patches colours |
| `set_clip_transform` | `clip` | `x`, `y`, `scale`, `rotation`, `opacity` | patches the base transform (ignored while the clip has keys) |
| `key_clip` | `clip`, `at_ms` (absolute project time within clip) | `x`, `y`, `scale`, `rotation`, `opacity` | inserts/replaces a key at `at_ms − start_ms`; omitted fields use the pose sampled at that time; keys sorted |
| `remove_key` | one of `clip`/`object`, `at_ms` (absolute) | — | removes the key at that time if present |
| `clear_keys` | one of `clip`/`object` | — | removes all keys |
| `set_project` | — | `name`, `fps`, `width`, `height`, `duration_ms`, `background`, `background2` | patches project fields |
| `add_object` | `kind` (`box` or `plane`) | `id`, `name`, `x`, `y`, `z`, `rx`, `ry`, `rz`, `sx`, `sy`, `sz`, `color`, `opacity`, `at_ms` (start), `dur_ms` (default 3 600 000) | appends an object |
| `set_object` | `object` | `x`, `y`, `z`, `rx`, `ry`, `rz`, `sx`, `sy`, `sz`, `opacity`, `color`, `name`, `start_ms`, `dur_ms` | patches base fields |
| `key_object` | `object`, `at_ms` | `x`, `y`, `z`, `rx`, `ry`, `rz`, `sx`, `sy`, `sz` | inserts/replaces an object key like `key_clip` |
| `remove_object` | `object` | — | removes an object |
| `set_camera` | — | `x`, `y`, `z`, `rx`, `ry`, `fov` | patches the camera |

**Ids.** Ops that create items accept an optional explicit `id` (1–48 chars of letters, digits, `_`, `-`, starting with a letter or `_`, not already in use). Without one, the engine mints `<prefix><n>` (`t`, `c`, `o`) from `next_id`, skipping collisions. Splits always mint fresh ids.

**Atomicity.** `apply_ops` runs the ops in order on an owned copy and validates once at the end. Any error drops the copy.

## Validation rules

- `version == 1`; non-empty name; `fps` 1–120; `width,height` 16–4096 (independently); `duration_ms` 1–3 600 000; valid `#rrggbb` colours; `next_id ≥ 1`.
- Unique non-empty track, clip and object ids.
- Clips: valid kind, compatible track kind, `dur_ms ≥ 1`, `start+dur ≤ duration_ms`, finite `x/y/rotation`, `scale` 0–100, `opacity` 0–1, valid colours; media clips need a valid `src` id, `src_w/src_h` 1–4096, `src_frames ≥ 1`, and `src_fps ≥ 1` for videos.
- Clip keys: `t_ms ≤ dur_ms`, finite transform, `scale` 0–100, `opacity` 0–1.
- **No overlapping clips on the same track** (sorted by start, `prev.end ≤ next.start`).
- Camera: finite fields, `fov` 10–120.
- Objects: valid kind, finite transforms, scales 0–1000, opacity 0–1, `dur_ms ≥ 1`, valid colour, key `t_ms ≤ dur_ms`, key scales 0–1000.

Errors are `Error.Bad { detail }` or `Error.Media { detail }` and become the CLI's single stderr line (server maps them to HTTP 422).

## Rendering

`render_rgba(project, w, h, t_ms, media_root)` returns `w*h*4` straight RGBA bytes; `render` writes PPM P6 (header + RGB).

1. **Background**: vertical gradient between `background` and `background2` across `h` rows (`f = y/(h−1)`).
2. **Video tracks**: for each clip active at `t_ms`, draw it (array/track order; overlaps impossible on a track).
   - `color`: full-frame vertical gradient `color → color2` with `opacity`.
   - `image`/`video`: read `<media_root>/<src>/<idx:05d>.rgba`; error `Error.Media` if unreadable or short. `idx = 0` unless `src_frames > 1 && src_fps > 0`, then `min(src_frames−1, (trim_in_ms + rel) * src_fps / 1000)`. Inverse-map each output pixel with rotation/scale/translation, skip outside the [0,1) frame rectangle, cover-fit the source into the frame, bilinear sample, blend with `opacity`.
   - `text`: 8×8 bitmap font; `cell = max(1, floor(scale * h / 360 + 0.5))` (capped 2048 px per font pixel); centre block at `(w/2 + x*w/project.width, h/2 + y*w/project.width)`; lines split on `\n`, advance 10 cells, each line centred; bit 0 = leftmost pixel; glyphs outside 32..126 draw `?`; colour with `opacity`.
3. **3D scene** (if any objects): for each active object sample its pose; build faces (6 for a box, 1 for a plane) with world-space outward normals; cull backfaces (planes flip to stay double-sided); light direction `normalize(0.35, 0.82, 0.55)`; intensity `min(1, 0.30 + 0.72·max(0, N·L))`; transform vertices to camera space, clip against `z ≤ −0.1`, project with `focal = (h/2)/tan(fov/2)`, sort all faces by mean depth **descending**, fill convex polygons scanline-style with alpha.
4. **Overlay tracks**: text clips as above.

Colours are blended in sRGB 8-bit: opaque fills/gradients truncate the computed channel after clamping and round to the nearest byte (`(v+0.5).floor()`), semi-transparent blends truncate, effective glyph/polygon coordinates use round-half-up. Opaque gradients take a row-wise fast path that writes straight RGBA bytes; media sampling uses the same bilinear cover-fit maths as before, expressed as affine coefficients updated incrementally per pixel (no trig or division in the inner loop). Both are pure optimisations: 4K demo frames dropped from ~0.09 s to ~0.05 s and full-frame proxy media frames from ~0.26 s to ~0.16 s on the dev box.

### Media root safety

`clip.src` must be a valid media id, so `<media_root>/<src>/<frame>.rgba` cannot traverse directories. The server separately validates every media name in URL routes.

## Tests (`engine/engine_tests.blood`)

15 tests cover: template validity + summary at 4K60; a full 3840×2160 RGBA render, PPM header and RGB packing; JSON round-trip; ordered apply/split/key shifting; move/resize auto-growing duration and clean rejection; unknown ops and invalid fields; explicit ids (accepted, duplicate rejected, bad format rejected); smoothstep sampling and key clamping; background/colour gradient pixels and opacity blending; bitmap text geometry and glyph hole; 3D lighting/culling and keyframed motion; near-plane culling of off-screen objects; overlap rejection; raw frame media sampling, time mapping, transforms, missing-media error; colour/src parsing.

Tests render tiny frames (e.g. 160×90) and inspect pixels directly, so they run fast with no external files; the media test writes two 2×2 RGBA frames into a temporary directory.

## Adding an op

1. Add fields to `Op` in `model.blood` if needed.
2. Write `fn op_x(move p: Project, op: Op) -> Project fails { Error }` in `edit.blood`; locate things with `require_*`, mint explicit/fresh ids with `take_or_make_id` / `fresh_id`, mutate, and keep validation in `validate` as the final gate.
3. Add the dispatch arm in `apply_op`, a test in `engine_tests.blood`, then run `blood test`, `blood check`, `blood lint`, rebuild.
4. Document it in the Director prompt (`studio/lib/director.mjs`), `docs/ai-director.md`, and the table above.
