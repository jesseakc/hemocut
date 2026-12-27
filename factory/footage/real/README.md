# Real footage drops (human B-roll)

Small muted 1080×1920 / 24 fps clips cut from the Alto Clayworks vertical footage
library for the Content Factory trailer and vertical shorts. Every selected
range was reviewed frame-by-frame: they show only the potter at work / showing a
piece, hands-on-clay close-ups and pottery/dog studio B-roll. **No clip includes
anyone who has asked not to appear on camera.**

| Clip | Length | What's in it | Used in |
| --- | --- | --- | --- |
| `real_man.mp4` | 4 s | Potter holding a large glazed vase in the studio | Trailer shot 1, Short 3A (0–2 s) |
| `real_wheel.mp4` | 6 s | Hands shaping a bowl on the potter's wheel | Trailer shot 5 (phase A), Short 1A (0–2 s) |
| `real_trim.mp4` | 4 s | Hands trimming a leather-hard pot | Trailer shot 5 (phase B), Short 1A (2–4 s) |
| `real_shelf.mp4` | 6 s | Shelves of finished pottery, slow pan | Trailer shot 5 (phase C), Short 3A (2–4 s) |
| `real_dog.mp4` | 4 s | Studio dog by the bisque bowls | Alternate / remix spare |

## How they enter the video (still 100% Blood-engine frames)

1. `factory/build.sh --promo content` extracts raw 504×896 RGBA frames (24 fps)
   from `real_man.mp4`, `real_wheel.mp4`, `real_trim.mp4` and `real_shelf.mp4`
   into `<build>/rawfootage/<clip>/` using ffmpeg purely as codec I/O.
2. The Blood factory (`make_real_stage_sequence` in `factory/media.blood`)
   composites every frame into a 1920×1080 3D-stage sequence: branded backdrop,
   amber/cyan glow, rounded bezel and the portrait footage card.
3. `factory/build.sh --promo content` / `factory/build-shorts.sh` render every
   output frame in `hemocut-engine render-seq`; 3D objects, callouts, titles,
   clay molding, wipes and the soundtrack are all Blood/engine work. ffmpeg only
   encodes/muxes.

`real_trim`, `real_shelf` and `real_dog` are spare drops for remixes
(`bash factory/build-shorts.sh`, or edit `factory/content.blood` /
`factory/shorts.blood`).
