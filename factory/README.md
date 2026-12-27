# Hemocut Video Factory

A Blood-native promo video factory for Hemocut. It turns dropped-in screenshots
into complete 40-second trailers and 12-second vertical short-form drops —
`promo` ("CUT THE NIGHT"), `android` ("ANDROID EDIT BAY", Blood + OpenCode +
Media Favorites), `content` ("CONTENT FACTORY": real human pottery footage
staged in Blood, UI zoom interactions with a 3D cursor, click bursts, timeline
keyframe diamonds, callout overlays, clay molding and "10-minute edit / 3
posts a day" copy) and `short1|short2|short3` (12 s vertical 1080×1920 drops):

- **Blood factory** (`bin/hemocut-factory`, package `factory/`):
  - composites screenshots into rounded desktop cards and phone mockups on
    branded backdrops (`canvas.blood`, `media.blood`, using `pkg/image`),
  - writes **8 shot projects** per landscape trailer and **3 shots** per
    vertical short in the Hemocut engine schema with 3D choreography,
    keyframes and pixel titles (`promo.blood` for CUT THE NIGHT; `android.blood`
    for ANDROID EDIT BAY with kinetic titles, 3D colour-bar wipes, a 3D
    sparkle star and the composited Media Favorites panel; `content.blood` for
    CONTENT FACTORY with full-bleed UI zoom plates, 3D diamond cursor +
    click sparks + keyframe diamonds, a 3D stage hero card and a 3D Scene live
    preview; `shorts.blood` for the vertical 1080×1920 drops; shared 3D/kit
    helpers in `kit.blood`, including flying-object and clay-press builders),
  - synthesizes an original **40 s, 120 BPM synthwave soundtrack** as a 48 kHz
    stereo WAV (`audio.blood`),
  - writes `build/plan.tsv`, `build/media/`, `build/shots/`, and
    `build/soundtrack.wav`.
- **Hemocut engine** (`bin/hemocut-engine`): renders every frame with
  `render-seq` (PPM stream on stdout). No frame is drawn by ffmpeg or a browser.
- **ffmpeg**: codec I/O only — encodes the PPM streams on each shot, then does
  one final concat + re-encode to a clean, phone-friendly master: H.264
  **Main@4.0**, yuv420p, CFR 30 fps, no B-frames, `faststart` (`moov` first),
  plus AAC-LC 48 kHz stereo with loudness normalized to −14 LUFS.

Output:

- `--promo promo` (default): `factory/out/hemocut-promo.mp4` + `hemocut-promo-poster.png`
- `--promo android`: `factory/out/hemocut-android-promo.mp4` + `hemocut-android-promo-poster.png`
- `--promo content`: `factory/out/hemocut-content-factory.mp4` + `hemocut-content-factory-poster.png`
- `--promo xcut`: `factory/out/hemocut-content-factory-vertical.mp4` + `hemocut-content-factory-vertical-poster.png` (vertical 1080×1920 X cut with real app edit recording, real pottery timeline screenshots and heavy zooms)
- `bash factory/build-shorts.sh`: `factory/out/shorts/short-01-content-factory.mp4`,
  `short-02-media-favorites.mp4`, `short-03-android-edit-bay.mp4` (+ posters)
- `--promo xcut`: `factory/out/hemocut-content-factory-vertical.mp4` +
  `hemocut-content-factory-vertical-poster.png` (40 s, 1080×1920 X cut)

Landscape masters are 1920×1080, 30 fps, 40 s, H.264 Main@4.0 / AAC-LC, ~24 MB.
Vertical shorts are 1080×1920, 30 fps, 12 s, H.264 Main@4.2 / AAC-LC, ~9–11 MB.
The 3x/day posting calendar and caption bank live in [`SHORTS.md`](SHORTS.md).
The Content Factory trailer and two vertical shorts include flying 3D objects
over the screenshots plus a clay blob molded into a chunky clay H under press
plates (`fly` / `clay_press_objects` in `content.blood`, reused by `shorts.blood`).

Real human footage lives in `factory/footage/real/` (muted vertical shortcut
clips; see its README). `build.sh --promo content` extracts raw 504×896 frames
for `real_man`, `real_wheel`, `real_trim`, `real_shelf` and
`make_real_stage_sequence` (`media.blood`) composites them into 1920×1080
stage-card sequences in Blood; `build-shorts.sh` extracts 810×1440 raw frames
straight into the short's media root (wheel + trim for drop 1, potter + shelves
for drop 3) for full-bleed footage. Engine projects reference these with
`video_clip_sized` (`kit.blood`); ffmpeg is codec I/O only.

The vertical X cut (`--promo xcut`, `build_xcut` in `shorts.blood`) also uses
`factory/footage/app/real_app_edit.mp4` — a real screen recording of the Hemocut
studio editing the pottery project. `build.sh --promo xcut` extracts raw frames
for the full app card (960×600) and a timeline-only crop (1040×329), and
`make_app_stage_sequence` composites both into 1080×1920 vertical stage
sequences in Blood; shots 3–4 zoom the timeline up to 2.6×. Shots 6–7 use the
real 1080×1920 mobile app screenshots (`docs/assets/mobile-pottery-*.webp`).

## Requirements

- Blood `0.0.23` (`blood` on `PATH` or `~/.blood/bin/blood`) and Clang 16+
  (only needed to rebuild the binaries; prebuilt `bin/` binaries work otherwise)
- `ffmpeg` (and `ffprobe`) on `PATH`
- Linux/macOS shell (tested on Linux x86-64). Node is not required.

The factory package depends only on Blood's first-party `image` package
(pinned in `factory/package.lock`, fetched with `blood pkg fetch`).

## Build

```sh
bash factory/build.sh                    # CUT THE NIGHT (uses existing bin/ binaries if present)
bash factory/build.sh --promo android    # ANDROID EDIT BAY
bash factory/build.sh --promo content    # CONTENT FACTORY (16:9 archive master)
bash factory/build.sh --promo xcut       # CONTENT FACTORY X cut (40 s, 1080x1920)
bash factory/build-shorts.sh             # 3x/day vertical shorts (1080x1920)
bash factory/build.sh --rebuild          # rebuilds bin/hemocut-engine and bin/hemocut-factory
```

The first run takes ~30 s on a 12-core desktop: compositing + soundtrack
synthesis ~1 s, engine rendering ~20 s across 8 parallel shots, encode/mux
~10 s.

Individual pieces:

```sh
# just regenerate footage, shot JSON, soundtrack and creative brief
./bin/hemocut-factory build --promo promo   --out factory/build         --assets docs/assets --footage factory/footage
./bin/hemocut-factory build --promo android --out factory/build-android --assets docs/assets --footage factory/footage
./bin/hemocut-factory build --promo content --out factory/build-content --assets docs/assets --footage factory/footage
./bin/hemocut-factory build --promo short1  --out factory/build-shorts/short-01 --assets docs/assets --footage factory/footage

# validate one shot with the engine
./bin/hemocut-engine info < factory/build/shots/01_hook.json

# render a single frame to PPM
./bin/hemocut-engine render 1920 1080 2500 factory/build/media \
  < factory/build/shots/03_director.json > /tmp/frame.ppm
```

## Drop footage

Screenshots come from two folders (first match wins):

1. **`factory/footage/`** — the drop folder. Put an image here with the same
   filename as a shipped screenshot to override it without touching
   `docs/assets/`.
2. `docs/assets/` — the repository's real Hemocut screenshots.

The trailer uses:

| Media id | Composition | Sources |
| --- | --- | --- |
| `director_pair` | Two desktop cards, plan + applied | `desktop-chat-plan.webp`, `desktop-chat-applied.webp` |
| `scene_duo` | Desktop card + phone mockup | `desktop-scene.webp`, `mobile-scene.webp` |
| `mobile_trio` | Three glowing phone mockups | `mobile-stage.webp`, `mobile-timeline.webp`, `mobile-chat-plan.webp` |
| `media_pair` | Desktop card + phone mockup | `desktop-media.webp`, `mobile-projects.webp` |
| `stage_card` | Single hero desktop card | `desktop-stage.webp` |
| `export_pair` | Desktop + phone 4K export panels | `desktop-export-4k.webp`, `mobile-export-4k.webp` |
| `backdrop_crimson` | Procedural Blood backdrop | none |

Images can be WebP/PNG/JPEG; `pkg/image` decodes and Lanczos-resizes them, then
the Blood canvas code draws cards, rounded corners, shadows, glow, grid
backdrop, vignette and film grain.

## Tuning the video

- **Copy, timing, 3D choreography:** `factory/promo.blood` (one function per
  shot). Times are milliseconds; shot lengths must stay multiples of 1000 ms
  to land on 120 BPM bar lines (2 s bars). Keep total at 40,000 ms unless you
  also change the soundtrack length passed to `write_soundtrack`.
- **Card sizes, colors, footage pairings:** `factory/media.blood` and
  `factory/canvas.blood`.
- **Colors, copy, camera and keyframe paths:** edit the shot functions in
  `factory/promo.blood`. Reusable key builders (`orbit_keys`,
  `turntable_piece_keys`, `fade_keys`, `slam_keys`) live in `factory/kit.blood`
  and `factory/promo.blood`.
- **Soundtrack:** `factory/audio.blood` — chord table, bass/arp patterns,
  drum envelopes, risers, impacts, mix levels. Change `total_ms` if you change
  the trailer length.
- **Creative direction / reusable prompts:** `factory/PROMPT.md`.

## Layout

```
factory/
  package.blood, package.lock   Blood package "hemocut_factory" + image dep
  main.blood                    CLI: build [--out DIR] [--assets DIR] [--footage DIR]
  model.blood                   JSON schema matching engine/model.blood
  kit.blood                     keyframe / track / object construction helpers
  canvas.blood                  backdrop, rounded cards, phones, shadows, glow
  media.blood                   image decode/resize + screenshot compositions
  promo.blood                   8 shot projects + plan.tsv writer
  audio.blood                   120 BPM A minor WAV synthesizer (pure Blood)
  build.sh                      factory -> engine render-seq -> ffmpeg pipeline
  PROMPT.md                     full creative brief + shot list + remix prompts
  footage/                      drop folder for overrides
  build/                        generated (ignored): media, shots, soundtrack
  out/                          generated (ignored): hemocut-promo.mp4 + poster
```

## Notes

- The engine camera is static per project, so each shot is its own project
  with its own camera; cuts between shots are hard cuts on bar lines.
- The engine supports boxes and double-sided planes, flat lighting, an 8×8
  bitmap font, image/video clips with pan/zoom/rotate/opacity keyframes, and
  smoothstep keyframes. The factory works inside those constraints on purpose.
- `ffmpeg` applies `loudnorm` only to the already-mixed Blood WAV; all sound
  creation is in Blood.
