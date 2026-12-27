#!/usr/bin/env bash
# Hemocut promo video factory.
#
#   1. Blood factory composites screenshot footage, writes 8 shot projects in
#      the Hemocut engine schema, and synthesizes a 40 s 120 BPM soundtrack.
#   2. The Blood engine renders every frame (render-seq -> PPM).
#   3. ffmpeg only encodes codec I/O, concatenates the shots, and muxes audio.
#
# Usage:
#   bash factory/build.sh [--promo promo|android|content|xcut] [--rebuild]
#
#   promo   CUT THE NIGHT launch trailer
#   android ANDROID EDIT BAY: Blood + OpenCode + Media Favorites
#   content CONTENT FACTORY: UI zooms, 3D stage, 3 posts a day
#   xcut    40 s vertical 1080x1920 X cut: real footage + real app edits
#
# Output:
#   promo   -> factory/out/hemocut-promo.mp4 + hemocut-promo-poster.png
#   android -> factory/out/hemocut-android-promo.mp4 + hemocut-android-promo-poster.png
#   content -> factory/out/hemocut-content-factory.mp4 + hemocut-content-factory-poster.png
#   xcut    -> factory/out/hemocut-content-factory-vertical.mp4 + -poster.png
#
# Optional env:
#   PROMO_OUT_DIR, PROMO_BUILD_DIR, FFMPEG, JOBS
set -euo pipefail

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
FFMPEG="${FFMPEG:-ffmpeg}"
JOBS="${JOBS:-8}"
REBUILD=0
PROMO="promo"

while [ "$#" -gt 0 ]; do
    case "$1" in
        --rebuild) REBUILD=1 ;;
        --promo)
            [ "$#" -ge 2 ] || { echo "hemocut-factory: --promo needs a value (promo or android)" >&2; exit 2; }
            PROMO="$2"
            shift
            ;;
        -h|--help)
            sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *) echo "hemocut-factory: unknown option '$1'" >&2; exit 2 ;;
    esac
    shift
done

case "$PROMO" in
    promo)
        DEFAULT_OUT="$ROOT/factory/out"
        DEFAULT_BUILD="$ROOT/factory/build"
        FINAL_NAME="hemocut-promo.mp4"
        POSTER_NAME="hemocut-promo-poster.png"
        TITLE_META="Hemocut - CUT THE NIGHT"
        POSTER_SS="36.5"
        ;;
    android)
        DEFAULT_OUT="$ROOT/factory/out"
        DEFAULT_BUILD="$ROOT/factory/build-android"
        FINAL_NAME="hemocut-android-promo.mp4"
        POSTER_NAME="hemocut-android-promo-poster.png"
        TITLE_META="Hemocut - ANDROID EDIT BAY"
        POSTER_SS="36.5"
        ;;
    content)
        DEFAULT_OUT="$ROOT/factory/out"
        DEFAULT_BUILD="$ROOT/factory/build-content"
        FINAL_NAME="hemocut-content-factory.mp4"
        POSTER_NAME="hemocut-content-factory-poster.png"
        TITLE_META="Hemocut - CONTENT FACTORY"
        POSTER_SS="38.8"
        ;;
    xcut)
        DEFAULT_OUT="$ROOT/factory/out"
        DEFAULT_BUILD="$ROOT/factory/build-xcut"
        FINAL_NAME="hemocut-content-factory-vertical.mp4"
        POSTER_NAME="hemocut-content-factory-vertical-poster.png"
        TITLE_META="Hemocut - CONTENT FACTORY (Vertical X Cut)"
        POSTER_SS="38.8"
        ;;
    *)
        echo "hemocut-factory: unknown promo '$PROMO' (expected promo, android, content or xcut)" >&2
        exit 2
        ;;
esac
OUT_DIR="${PROMO_OUT_DIR:-$DEFAULT_OUT}"
BUILD_DIR="${PROMO_BUILD_DIR:-$DEFAULT_BUILD}"

find_blood() {
    if command -v blood >/dev/null 2>&1; then command -v blood; return; fi
    if [ -x "$HOME/.blood/bin/blood" ]; then echo "$HOME/.blood/bin/blood"; return; fi
    return 1
}

stale() { # $1 = bin, $2... = source dirs
    local bin="$1"; shift
    [ -x "$bin" ] || return 0
    find "$@" \( -name '*.blood' -o -name 'package.blood' -o -name 'package.lock' \) -newer "$bin" -print -quit 2>/dev/null | grep -q . && return 0
    return 1
}

need_factory=0
need_engine=0
[ "$REBUILD" -eq 1 ] && need_factory=1 && need_engine=1
stale "$ROOT/bin/hemocut-factory" "$ROOT/factory" && need_factory=1
stale "$ROOT/bin/hemocut-engine" "$ROOT/engine" && need_engine=1
if [ "$need_factory" -eq 1 ] || [ "$need_engine" -eq 1 ]; then
    BLOOD=$(find_blood || true)
    if [ -z "$BLOOD" ]; then
        echo "error: Blood compiler not found on PATH or at ~/.blood/bin/blood" >&2
        echo "       install Blood 0.0.23 (and Clang 16+ for builds) first" >&2
        exit 1
    fi
    echo "==> Building the Blood binaries (engine + factory)"
    if [ "$need_engine" -eq 1 ]; then
        ( cd "$ROOT/engine" && "$BLOOD" build hemocut.main -o "$ROOT/bin/hemocut-engine" )
    fi
    if [ "$need_factory" -eq 1 ]; then
        ( cd "$ROOT/factory" && "$BLOOD" pkg fetch && "$BLOOD" build -o "$ROOT/bin/hemocut-factory" )
    fi
fi

command -v "$FFMPEG" >/dev/null 2>&1 || { echo "error: ffmpeg not found (set FFMPEG=/path/to/ffmpeg)" >&2; exit 1; }

mkdir -p "$BUILD_DIR" "$OUT_DIR" "$BUILD_DIR/renders"

if [ "$PROMO" = "content" ]; then
    echo "==> Extracting real human footage raw frames (ffmpeg codec I/O)"
    raw="$BUILD_DIR/rawfootage"
    mkdir -p "$raw"
    for spec in "real_man 96" "real_wheel 96" "real_trim 96" "real_shelf 96"; do
        name="${spec%% *}"
        frames="${spec##* }"
        src="$ROOT/factory/footage/real/$name.mp4"
        [ -f "$src" ] || { echo "error: missing real footage $src" >&2; exit 1; }
        out="$raw/$name"
        mkdir -p "$out"
        rm -f "$out"/*.rgba
        "$FFMPEG" -hide_banner -loglevel error -y -i "$src" \
            -vf "fps=24,scale=504:896" -frames:v "$frames" -f rawvideo -pix_fmt rgba - \
            | split -b $((504 * 896 * 4)) -d -a 5 --additional-suffix=.rgba - "$out/"
    done
elif [ "$PROMO" = "xcut" ]; then
    echo "==> Extracting real footage + real app recording frames (ffmpeg codec I/O)"
    for name in real_man real_wheel real_trim real_shelf; do
        src="$ROOT/factory/footage/real/$name.mp4"
        [ -f "$src" ] || { echo "error: missing real footage $src" >&2; exit 1; }
        out="$BUILD_DIR/media/$name"
        mkdir -p "$out"
        rm -f "$out"/*.rgba
        "$FFMPEG" -hide_banner -loglevel error -y -i "$src" \
            -vf "fps=24,scale=810:1440" -frames:v 96 -f rawvideo -pix_fmt rgba - \
            | split -b $((810 * 1440 * 4)) -d -a 5 --additional-suffix=.rgba - "$out/"
    done
    app="$ROOT/factory/footage/app/real_app_edit.mp4"
    [ -f "$app" ] || { echo "error: missing real app recording $app" >&2; exit 1; }
    out="$BUILD_DIR/rawfootage/app_full"
    mkdir -p "$out"; rm -f "$out"/*.rgba
    "$FFMPEG" -hide_banner -loglevel error -y -ss 7.5 -t 6 -i "$app" \
        -vf "fps=24,scale=960:600" -frames:v 144 -f rawvideo -pix_fmt rgba - \
        | split -b $((960 * 600 * 4)) -d -a 5 --additional-suffix=.rgba - "$out/"
    out="$BUILD_DIR/rawfootage/app_timeline"
    mkdir -p "$out"; rm -f "$out"/*.rgba
    "$FFMPEG" -hide_banner -loglevel error -y -ss 10.2 -t 6 -i "$app" \
        -vf "fps=24,crop=995:315:20:570,scale=1040:329" -frames:v 129 -f rawvideo -pix_fmt rgba - \
        | split -b $((1040 * 329 * 4)) -d -a 5 --additional-suffix=.rgba - "$out/"
fi

echo "==> Generating footage, shot projects, and soundtrack in Blood"
"$ROOT/bin/hemocut-factory" build \
    --promo "$PROMO" \
    --out "$BUILD_DIR" \
    --assets "$ROOT/docs/assets" \
    --footage "$ROOT/factory/footage"

render_shot() {
    local id="$1" dur="$2" fps="$3" w="$4" h="$5" proj="$6" vid="$7"
    local frames=$(( dur * fps / 1000 ))
    local out="$BUILD_DIR/renders/$id.mp4"
    "$ROOT/bin/hemocut-engine" render-seq "$w" "$h" "$fps" 0 "$frames" "$BUILD_DIR/media" \
        < "$BUILD_DIR/$proj" \
        | "$FFMPEG" -hide_banner -loglevel error -y \
            -f image2pipe -vcodec ppm -framerate "$fps" -i pipe:0 \
            -an -c:v libx264 -preset ultrafast -crf 12 -pix_fmt yuv420p \
            -g 60 -bf 0 -r "$fps" -video_track_timescale 15360 "$out"
    echo "  rendered $id ($frames frames)"
}

echo "==> Rendering shots with the Blood engine (parallel: $JOBS)"
pids=()
count=0
while IFS=$'\t' read -r id dur fps w h proj vid; do
    [ "$id" = "id" ] && continue
    if [ "$count" -ge "$JOBS" ]; then
        wait "${pids[0]}" || { echo "render failed" >&2; exit 1; }
        pids=("${pids[@]:1}")
        count=$((count - 1))
    fi
    render_shot "$id" "$dur" "$fps" "$w" "$h" "$proj" "$vid" &
    pids+=("$!")
    count=$((count + 1))
done < "$BUILD_DIR/plan.tsv"
for p in "${pids[@]}"; do
    wait "$p" || { echo "render failed" >&2; exit 1; }
done

echo "==> Concatenating shots and muxing the Blood soundtrack"
# Final master: concat demuxer over the per-shot renders, then a single clean
# re-encode so timestamps are CFR with no B-frames. H.264 Main@4.0 yuv420p +
# AAC-LC stereo + faststart plays in browsers, iOS/Android, QuickTime, VLC, etc.
: > "$BUILD_DIR/concat.txt"
while IFS=$'\t' read -r id dur fps w h proj vid; do
    [ "$id" = "id" ] && continue
    printf "file '%s'\n" "$BUILD_DIR/renders/$id.mp4" >> "$BUILD_DIR/concat.txt"
done < "$BUILD_DIR/plan.tsv"

FINAL="$OUT_DIR/$FINAL_NAME"
"$FFMPEG" -hide_banner -loglevel error -y \
    -f concat -safe 0 -i "$BUILD_DIR/concat.txt" \
    -i "$BUILD_DIR/soundtrack.wav" \
    -map 0:v:0 -map 1:a:0 \
    -vf "fps=30,format=yuv420p" \
    -c:v libx264 -preset medium -crf 18 -profile:v main -level 4.0 \
    -pix_fmt yuv420p -r 30 -fps_mode cfr -g 60 -bf 0 -tag:v avc1 \
    -af "loudnorm=I=-14:TP=-1.0:LRA=9,aresample=48000" -c:a aac -b:a 192k -ar 48000 -ac 2 \
    -shortest -movflags +faststart \
    -metadata title="$TITLE_META" \
    "$FINAL"

POSTER="$OUT_DIR/$POSTER_NAME"
"$FFMPEG" -hide_banner -loglevel error -y -ss "$POSTER_SS" -i "$FINAL" -frames:v 1 "$POSTER"

echo
echo "==> Promo built ($PROMO)"
echo "  video:  $FINAL"
echo "  poster: $POSTER"
"$FFMPEG" -hide_banner -i "$FINAL" 2>&1 | grep -E "Duration|Video:|Audio:" || true
ls -lh "$FINAL" "$POSTER" | awk '{print "  " $5 "  " $9}'
