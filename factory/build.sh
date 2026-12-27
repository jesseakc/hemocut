#!/usr/bin/env bash
# Hemocut promo video factory.
#
#   1. Blood factory composits screenshot footage, writes 8 shot projects in the
#      Hemocut engine schema, and synthesizes a 40 s 120 BPM soundtrack.
#   2. The Blood engine renders every frame (render-seq -> PPM).
#   3. ffmpeg only encodes codec I/O, concatenates the shots, and muxes audio.
#
# Usage:
#   bash factory/build.sh [--rebuild]
#
# Output:
#   factory/out/hemocut-promo.mp4
#   factory/out/hemocut-promo-poster.png
#
# Optional env:
#   PROMO_OUT_DIR, PROMO_BUILD_DIR, FFMPEG, JOBS
set -euo pipefail

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
OUT_DIR="${PROMO_OUT_DIR:-$ROOT/factory/out}"
BUILD_DIR="${PROMO_BUILD_DIR:-$ROOT/factory/build}"
FFMPEG="${FFMPEG:-ffmpeg}"
JOBS="${JOBS:-8}"
REBUILD=0

for arg in "$@"; do
    case "$arg" in
        --rebuild) REBUILD=1 ;;
        -h|--help)
            sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *) echo "hemocut-factory: unknown option '$arg'" >&2; exit 2 ;;
    esac
done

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

echo "==> Generating footage, shot projects, and soundtrack in Blood"
"$ROOT/bin/hemocut-factory" build \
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
# Final master: single re-encode from the per-shot renders through concat so the
# timeline has clean CFR timestamps with no B-frames. H.264 Main@4.0 yuv420p +
# AAC-LC stereo + faststart plays in browsers, iOS/Android, QuickTime, VLC, etc.
inputs=()
filter=""
n=0
while IFS=$'\t' read -r id dur fps w h proj vid; do
    [ "$id" = "id" ] && continue
    inputs+=(-i "$BUILD_DIR/renders/$id.mp4")
    filter="${filter}[$n:v:0]"
    n=$((n + 1))
done < "$BUILD_DIR/plan.tsv"
filter="${filter}concat=n=$n:v=1:a=0[v]"
inputs+=(-i "$BUILD_DIR/soundtrack.wav")

FINAL="$OUT_DIR/hemocut-promo.mp4"
"$FFMPEG" -hide_banner -loglevel error -y \
    "${inputs[@]}" \
    -filter_complex "$filter" \
    -map "[v]" -map "$n:a:0" \
    -c:v libx264 -preset medium -crf 18 -profile:v main -level 4.0 \
    -pix_fmt yuv420p -r 30 -fps_mode cfr -g 60 -bf 0 -tag:v avc1 \
    -af "loudnorm=I=-14:TP=-1.0:LRA=9,aresample=48000" -c:a aac -b:a 192k -ar 48000 -ac 2 \
    -shortest -movflags +faststart \
    -metadata title="Hemocut - CUT THE NIGHT" \
    "$FINAL"

POSTER="$OUT_DIR/hemocut-promo-poster.png"
"$FFMPEG" -hide_banner -loglevel error -y -ss 36.5 -i "$FINAL" -frames:v 1 "$POSTER"

echo
echo "==> Promo built"
echo "  video:  $FINAL"
echo "  poster: $POSTER"
"$FFMPEG" -hide_banner -i "$FINAL" 2>&1 | grep -E "Duration|Video:|Audio:" || true
ls -lh "$FINAL" "$POSTER" | awk '{print "  " $5 "  " $9}'
