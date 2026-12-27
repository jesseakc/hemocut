# Hemocut Short-Form Drops — post 3x a day

Three 12-second vertical (1080×1920, 30 fps, 120 BPM) videos built entirely in
Blood for the "Content Factory" campaign. Every frame is rendered by
`bin/hemocut-engine`; the 12 s soundtrack is synthesized in Blood; the stage
cards, screenshot plates and 3D objects are composited in Blood.

| Drop | File | Hook | Best slot |
| --- | --- | --- | --- |
| 1 | `factory/out/shorts/short-01-content-factory.mp4` | Real pottery footage full-bleed: hands on the wheel, then hands trimming a pot: `YOUR CONTENT` → `10 MINUTE EDIT` → `CALLOUTS + 3D` / `READY TO POST IN 10 MINUTES`; `ZOOM. KEYFRAME. CUT.` + clay blob pressed into a clay **H**; flying 3D cubes; end card `SHARE THE REPO`. | Morning (8–10 am) |
| 2 | `factory/out/shorts/short-02-media-favorites.mp4` | `MEDIA FAVORITES` → `STAR IT.` over the real favorites panel; `FILTER IT.` + `KEEP THE BEST.`; end card `SHARE THE REPO`. | Midday (12–2 pm) |
| 3 | `factory/out/shorts/short-03-android-edit-bay.mp4` | Real pottery footage full-bleed: potter showing a glazed vase, then shelves of finished pottery: `ANDROID` → `EDIT BAY` → `10-MINUTE EDIT` / `BLOOD + OPENCODE + 3D`; `MAKE IT MOVE.` + clay blob pressed into a clay **H**; flying 3D cubes; end card `ANDROID VIDEO EDITOR` + repo. | Evening (6–8 pm) |

Each short also ships a poster at `factory/out/shorts/<name>-poster.png`
(10.6 s, end card with the repo URL). X companion: the 40 s vertical X cut
`bash factory/build.sh --promo xcut` → `factory/out/hemocut-content-factory-vertical.mp4`
(1080×1920) with the real Hemocut app edit recording, zoomed timeline
screenshots and pottery footage. The 1920×1080 `--promo content` master is kept
as the landscape archive. Landscape companion:
`factory/out/hemocut-content-factory.mp4` (40 s, 1920×1080).

## Build

```sh
bash factory/build-shorts.sh            # builds all 3 vertical drops (~45 s)
bash factory/build-shorts.sh --rebuild  # rebuild Blood binaries first
```

The script calls `hemocut-factory build --promo short1|short2|short3` (see
`factory/shorts.blood`), renders every shot with `hemocut-engine render-seq`,
and muxes the Blood-synthesized 12 s WAV with ffmpeg (H.264 Main@4.2,
yuv420p, CFR 30 fps, no B-frames, `faststart`, AAC-LC stereo, −14 LUFS).

## 3x a day posting cadence

Post **native vertical MP4s** (not links) at three consistent slots in your
audience's timezone; cycle the three drops daily and rotate the captions so
each slot feels fresh. Reply to your own post with the repo link so the
algorithm keeps the link out of the main caption.

| Slot | Local time | Day A | Day B | Day C | CTA reply |
| --- | --- | --- | --- | --- | --- |
| Morning | 08:30 | Drop 1 · Caption A1 | Drop 2 · Caption A2 | Drop 3 · Caption A3 | `★ github.com/jesseakc/hemocut` |
| Midday | 12:30 | Drop 2 · Caption B2 | Drop 3 · Caption B3 | Drop 1 · Caption B1 | `Built on Blood + OpenCode — source in bio` |
| Evening | 18:30 | Drop 3 · Caption C3 | Drop 1 · Caption C1 | Drop 2 · Caption C2 | `Reply “FACTORY” and I’ll drop the repo` |

Repeat the 3-day rotation for the week; swap the hook line on the first line
each day so the quote-post/share cadence doesn't look copy-pasted.

### 7-day calendar (3 posts/day = 21 posts)

| Day | Morning 08:30 | Midday 12:30 | Evening 18:30 |
| --- | --- | --- | --- |
| Mon | Drop 1 · A1 — new launch hook | Drop 2 · B2 — favorites feature | Drop 3 · C3 — Android edit bay |
| Tue | Drop 2 · A2 — "star your best shots" | Drop 3 · B3 — "Blood + OpenCode" | Drop 1 · C1 — "3 posts a day" |
| Wed | Drop 3 · A3 — "Android editor" | Drop 1 · B1 — "zooms + keyframes" | Drop 2 · C2 — "filter in one tap" |
| Thu | Drop 1 · B1 — "content factory" | Drop 2 · C2 — "one tap favorites" | Drop 3 · A3 — "make it move" |
| Fri | Drop 2 · C2 — "star it, filter it" | Drop 3 · A3 — "built on Blood" | Drop 1 · A1 — "short form daily" |
| Sat | Drop 3 · B3 — "Android edit bay" | Drop 1 · C1 — "one timeline" | Drop 2 · B2 — "star your best clips" |
| Sun | Drop 1 · C1 — "build your factory" | Drop 2 · A2 — "media favorites" | Drop 3 · C3 — "share the repo" |

## Caption bank

Keep each caption under 280 characters; attach the vertical MP4 directly.

**Drop 1 — Content Factory**
- **A1:** `Real footage in. Full edit out in 10 minutes — callouts, 3D assets, keyframes, all on one timeline. Built in Blood. 🎬 github.com/jesseakc/hemocut`
- **B1:** `Zoom. Keyframe. Cut. AI adds the callouts + 3D assets; you tap Apply. A full 10-minute edit on one timeline.`
- **C1:** `Post 3x a day without a timeline headache. Hemocut is the open-source content factory for your phone.`

**Drop 2 — Media Favorites**
- **A2:** `Star your best shots. ⭐ Media Favorites keeps the clips you actually reuse one tap away.`
- **B2:** `NEW: Media Favorites. Star it → filter it → post it. Built in Blood, free and open source.`
- **C2:** `Filter in one tap. Favorites only. No scrolling through last week's uploads.`

**Drop 3 — Android Edit Bay**
- **A3:** `The Android video editor built on Blood + OpenCode. Drop your footage, tap Apply, get a 10-minute edit with callouts + 3D assets.`
- **B3:** `Prompt > Plan > Apply. Blood does the rest. Make it move — from your phone.`
- **C3:** `Android edit bay. 3D stage. 4K60 export. Open source. github.com/jesseakc/hemocut`

**Alt text (for all three):** `Vertical 12-second Hemocut promo: real pottery footage with hands on the wheel or a potter holding a vase, neon 3D stage, glowing cubes flying in and out, a clay H pressed into shape, bold pixel titles, and an end card with github.com/jesseakc/hemocut.`

**Hashtags (2 max):** `#opensource #BloodLang` or `#buildinpublic #videoediting`

## Measurement & iteration

Track 3 things per slot for the first week: 3-second hold rate, replies per
1k views, and profile clicks. Double down on whichever hook wins the morning
slot; keep the evening slot for repo/share CTAs. Rebuild fresh variants by
editing `factory/shorts.blood` and running `bash factory/build-shorts.sh`.

> Note: posting to X is intentionally manual/scheduled with your own account
> (X's scheduler, Typefully, Buffer, etc.) — this repo does not store X
> credentials or auto-post.
