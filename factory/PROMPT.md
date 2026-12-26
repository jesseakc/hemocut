# Hemocut — "CUT THE NIGHT" launch trailer

## The master prompt (art direction + edit brief)

> **Make a 40-second, 1920×1080, 30 fps launch trailer for Hemocut — the AI
> video + 3D editor that runs from your phone. It is made with Hemocut's own
> Blood engine: flat-shaded primitives, pixel-font titles, real app
> screenshots, and an original synthwave soundtrack synthesized in Blood.**
>
> **Mood:** a night edit bay at 2 a.m. — ink-black rooms, oxblood crimson
> glow, amber, cyan and violet accents, film grain, faint grid, heavy beats.
> Think product launch energy crossed with an arcade attract mode.
>
> **Brand palette:** ink `#05050a` / `#07070b`, crimson `#ff2e51` and deep
> crimson `#c8102e`, rose `#ff5c76`, amber `#ffb547`, cyan `#57e6ff`, violet
> `#8b6cff`, green `#6ee7a8`, paper white `#f4f1ec`.
>
> **Typography:** the public-domain 8×8 pixel font from Hemocut's engine,
> uppercase, large and loud. Titles slam in with scale overshoot and fade
> out; captions pop in with a soft 18 px rise. Never use more than two lines
> of copy on screen at once.
>
> **3D language:** only boxes and double-sided planes, lit flat with the
> engine's built-in key light. Build the Hemocut "H" mark from three blocks
> (two crimson pillars + an amber crossbar) and spin it like a turntable.
> Use a giant kinetic cut mark (two crossing crimson blades + a spinning amber
> core) for the hook. Use floating colored timeline bars and a travelling
> white playhead for the feature blitz. Orbit rings of small cubes (cyan,
> amber, violet, green, white, rose) around every hero. Grid floor planes,
> crimson runways and rising light pillars frame the type.
>
> **Footage:** composite the real Hemocut screenshots into rounded cards and
> phone mockups with soft shadows and colored glow, over the branded night
> backdrop. Never show a raw screenshot flat; it should feel like a product
> hero shot. Pair desktop + mobile where possible.
>
> **Editing rhythm:** 120 BPM. 40 seconds = 20 bars = 8 shots. Every cut
> lands on a bar line: **0, 4, 8, 14, 20, 26, 30, 34, 40 s**. Hard cuts only,
> each with a low sub impact; risers lift into the drop and the end card.
>
> **Soundtrack:** original Blood-synthesized synthwave in A minor (Am–F–C–G,
> ending F–C–G–Am). Four-on-the-floor kick, snare on 2 and 4, 8th hats (16ths
> from bar 6), side-chained 16th-note saw bass, detuned stereo saw pad,
> ping-pong 16th pluck arp, noise + sine risers, sub impacts at every shot
> boundary. Master around −14 LUFS, stereo 48 kHz.
>
> **No external assets, no stock footage, no third-party music, no AI image
> generator.** Every frame is rendered by Hemocut's Blood engine; every
> screenshot is a real screenshot from `docs/assets/`; every sample is
> synthesized in Blood.

## Shot list (40.0 s @ 30 fps = 1,200 frames)

| # | Time | Length | Title / copy | 3D + footage | Beat |
| --- | --- | --- | --- | --- | --- |
| 1 | 0–4 s | 4 s | `CUT THE NIGHT` / `A HEMOCUT PICTURE` / top tag `NIGHT EDIT BAY // 2026` | Grid floor + crimson runway, 12 rising light pillars, giant X-shaped cut blades opening and closing, spinning amber core, 8 orbiting cubes, crimson flash on frame 0 | Impact + sub drone + riser into drop |
| 2 | 4–8 s | 4 s | `HEMOCUT` / `AI VIDEO + 3D FROM YOUR PHONE` / `CUT. DIRECT. RENDER.` | The 3D Hemocut H mark pops up and spins on a turntable, 8 orbiting cubes, 8 background pillars, crimson runway | Full beat drops: kick, snare, bass, pad, arp |
| 3 | 8–14 s | 6 s | `AI DIRECTOR` / `PROMPT > PLAN > APPLY` | `director_pair` footage (desktop-chat-plan + desktop-chat-applied cards), corner cubes orbiting | Groove continues, arp upfront |
| 4 | 14–20 s | 6 s | `3D IN YOUR POCKET` / `BOXES + PLANES // KEYFRAMED // LIT` | `scene_duo` footage (desktop-scene card + mobile-scene phone), amber/cyan cubes hovering in the gap | Chord lift, bright plucks |
| 5 | 20–26 s | 6 s | `BUILT FOR THE PHONE` / `TOUCH TIMELINE // DIRECTOR // PREVIEW` | `mobile_trio` footage: three glowing phone mockups (stage, timeline, Director), orbiting corner cubes | Third loop, 16th hats join |
| 6 | 26–30 s | 4 s | `KEYFRAMES` → `TITLES` → `3D SCENE` → `INSTANT` (one word per beat) / `ONE TIMELINE // EVERYTHING IS A LAYER` | 3D timeline: six rows of multicolored bars fly into place, a tilted white playhead sweeps across, six fly-by cubes | Build: riser + snare energy |
| 7 | 30–34 s | 4 s | `DROP FOOTAGE` + `PHOTOS + VIDEO > LAYERS`, then `RENDER TO MP4` + `4K UHD // 60 FPS // FROM YOUR PHONE` | Two 2-second cuts: `media_pair` (desktop-media + mobile-projects phone), then `export_pair` (4K export panels: desktop-export-4k + mobile-export-4k phone) | Drop impact at 30 s; second hit at 32 s |
| 8 | 34–40 s | 6 s | `HEMOCUT` / `AI VIDEO + 3D FROM YOUR PHONE` / `CUT. DIRECT. RENDER.` / `v0.1 // BUILT ON THE BLOOD ENGINE` | H mark turntable, inner + outer rings of orbiting cubes, 8 rising pillars, crimson runway | Final resolve: C–G–Am, big hit at 34 s and 38 s, tail fade |

## Micro-copy bank

- `CUT THE NIGHT`
- `AI VIDEO + 3D FROM YOUR PHONE`
- `CUT. DIRECT. RENDER.`
- `PROMPT > PLAN > APPLY`
- `BOXES + PLANES // KEYFRAMED // LIT`
- `BUILT FOR THE PHONE`
- `TOUCH TIMELINE // DIRECTOR // PREVIEW`
- `ONE TIMELINE // EVERYTHING IS A LAYER`
- `DROP FOOTAGE`
- `RENDER TO MP4`
- `4K UHD // 60 FPS // FROM YOUR PHONE`
- `v0.1 // BUILT ON THE BLOOD ENGINE`

## Remix prompts

Use these when briefing OpenCode, the Hemocut Director, or a human editor:

- **New hook in 4 s:** "Keep the 120 BPM 40 s structure. Replace shot 1 with a
  giant 3D play triangle built from nine boxes that snaps together from
  scattered cubes, while 'PRESS PLAY ON THE NIGHT' slams in over it."
- **Swap the hero footage:** "Drop new screenshots into `factory/footage/`
  using the same filenames as `docs/assets/` (or edit
  `factory/media.blood`) and rebuild with `bash factory/build.sh` — keep the
  same 8 shots, cards and glow."
- **Different vibe:** "Same shots and timings, but make it daylight
  cyberpunk: backdrops from `#f4f1ec` to `#ffd7de`, crimson and violet 3D
  marks, soft long shadows."

## How the prompt maps to code

| Prompt idea | Blood implementation |
| --- | --- |
| Branded night backdrops, cards, phone mockups, shadows, glow | `factory/canvas.blood` |
| Screenshot decode/resize + footage drop folder | `factory/media.blood` |
| 8 shot documents, 3D choreography, copy, camera | `factory/promo.blood`, `factory/kit.blood` |
| Original 120 BPM soundtrack + WAV writer | `factory/audio.blood` |
| Frame-accurate rendering | `hemocut-engine render-seq` (existing Blood engine) |
| H.264/AAC mux and concat only | `factory/build.sh` (ffmpeg) |
