# Real Hemocut app edit recording

`real_app_edit.mp4` is a real screen recording of the Hemocut studio editing a
pottery project — not a mockup. It was captured with Playwright against the
local studio server (1440×900, 24 fps, muted) with the real pottery clips
imported, a callout track, 3D scene objects, and a visible cursor overlay.

What happens in the recording:

1. Playhead scrubs into the real **wheel-throw** clip (pottery footage fills the
   live preview; timeline shows real clip thumbnails on the Footage track).
2. **Text** quick action adds a title at the playhead, the inspector opens, and
   `HAND-THROWN` is typed in. Closing the inspector shows the callout keyframes
   on the timeline and live preview.
3. **3D box** quick action opens the Box inspector and adds a new 3D object to
   the scene/3D layer.
4. The playhead scrubs through the trim clip and **Split** splits the title
   clip at the playhead (visible split + "Split at playhead" toast).
5. Playhead jumps to the **shelf-tour** clip showing finished pottery.

## How it is used (still 100% Blood-engine output)

`factory/build.sh --promo xcut` extracts raw frames with ffmpeg (codec I/O only):

- `app_full` — 7.5–13.5 s of the recording, scaled 960×600 → 144 frames @ 24 fps
- `app_timeline` — 10.2–15.6 s cropped to the timeline panel (995×315 spin-cropped
  to 1040×329) → 129 frames @ 24 fps

Then `make_app_stage_sequence` in `factory/media.blood` composites every frame
into a 1080×1920 vertical stage sequence in Blood (vivid backdrop + glowing
rounded bezel + app card). `factory/shorts.blood` (`build_xcut`) zooms and pans
those sequences hard (up to 2.6× on the timeline strip, 1.5× on the full app),
overlays titles/callouts, and renders every final frame in
`bin/hemocut-engine render-seq`.

The real screenshots next to this folder in `docs/assets/`
(`mobile-pottery-stage.webp`, `mobile-pottery-timeline.webp`,
`desktop-pottery-timeline.webp`) were captured from the same real project and
power shots 6–7 of the vertical X cut.
