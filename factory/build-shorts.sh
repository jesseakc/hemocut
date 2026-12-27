#!/usr/bin/env bash
# Hemocut short-form drops — the "post 3x a day" starter pack.
#
# Builds three 12 s vertical (1080x1920, 30 fps, 120 BPM) videos in Blood:
#   short-01-content-factory.mp4   real potter footage -> 10-minute edit + clay H
#   short-02-media-favorites.mp4   Media Favorites (star it / filter it)
#   short-03-android-edit-bay.mp4  real potter footage -> Android Edit Bay + clay H
#
# Usage:
#   bash factory/build-shorts.sh [--rebuild]
#
# Output: factory/out/shorts/*.mp4 + *-poster.png
set -euo pipefail

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
OUT_DIR="${SHORTS_OUT_DIR:-$ROOT/factory/out/shorts}"
BUILD_ROOT="${SHORTS_BUILD_DIR:-$ROOT/factory/build-shorts}"
FFMPEG="${FFMPEG:-ffmpeg}"
JOBS="${JOBS:-8}"
REBUILD=0

for arg in "$@"; do
    case "$arg" in
        --rebuild) REBUILD=1 ;;
        -h|--help)
            sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *) echo "hemocut-shorts: unknown option '$arg'" >&2; exit 2 ;;
    esac
done

find_blood() {
    if command -v blood >/dev/null 2>&1; then command -v blood; return; fi
    if [ -x "$HOME/.blood/bin/blood" ]; then echo "$HOME/.blood/bin/blood"; return; fi
    return 1
}

stale() {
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
mkdir -p "$OUT_DIR" "$BUILD_ROOT"

render_shot() {
    local id="$1" dur="$2" fps="$3" w="$4" h="$5" proj="$6" dir="$7"
    local frames=$(( dur * fps / 1000 ))
    local out="$dir/renders/$id.mp4"
    "$ROOT/bin/hemocut-engine" render-seq "$w" "$h" "$fps" 0 "$frames" "$dir/media" \
        < "$dir/$proj" \
        | "$FFMPEG" -hide_banner -loglevel error -y \
            -f image2pipe -vcodec ppm -framerate "$fps" -i pipe:0 \
            -an -c:v libx264 -preset ultrafast -crf 12 -pix_fmt yuv420p \
            -g 60 -bf 0 -r "$fps" -video_track_timescale 15360 "$out"
    echo "  rendered $id ($frames frames)"
}

extract_vertical() {
    local name="$1" frames="$2" outdir="$3"
    local src="$ROOT/factory/footage/real/$name.mp4"
    [ -f "$src" ] || { echo "error: missing real footage $src" >&2; exit 1; }
    mkdir -p "$outdir"
    rm -f "$outdir"/*.rgba
    "$FFMPEG" -hide_banner -loglevel error -y -i "$src" \
        -vf "fps=24,scale=810:1440" -frames:v "$frames" -f rawvideo -pix_fmt rgba - \
        | split -b $((810 * 1440 * 4)) -d -a 5 --additional-suffix=.rgba - "$outdir/"
}

build_one() {
    local variant="$1" slug="$2"
    local dir="$BUILD_ROOT/$slug"
    mkdir -p "$dir" "$dir/renders"
    echo "==> Short $variant: $slug"
    if [ "$variant" = "1" ]; then
        echo "  extracting real pottery footage (vertical: wheel + trim)"
        extract_vertical real_wheel 96 "$dir/media/real_wheel"
        extract_vertical real_trim 96 "$dir/media/real_trim"
    elif [ "$variant" = "3" ]; then
        echo "  extracting real pottery footage (vertical: potter + shelves)"
        extract_vertical real_man 96 "$dir/media/real_man"
        extract_vertical real_shelf 96 "$dir/media/real_shelf"
    fi
    "$ROOT/bin/hemocut-factory" build --promo "short$variant" \
        --out "$dir" --assets "$ROOT/docs/assets" --footage "$ROOT/factory/footage"

    local pids=() count=0
    while IFS=$'\t' read -r id dur fps w h proj vid; do
        [ "$id" = "id" ] && continue
        if [ "$count" -ge "$JOBS" ]; then
            wait "${pids[0]}" || { echo "render failed" >&2; exit 1; }
            pids=("${pids[@]:1}")
            count=$((count - 1))
        fi
        render_shot "$id" "$dur" "$fps" "$w" "$h" "$proj" "$dir" &
        pids+=("$!")
        count=$((count + 1))
    done < "$dir/plan.tsv"
    for p in "${pids[@]}"; do
        wait "$p" || { echo "render failed" >&2; exit 1; }
    done

    local inputs=() filter="" n=0
    while IFS=$'\t' read -r id dur fps w h proj vid; do
        [ "$id" = "id" ] && continue
        inputs+=(-i "$dir/renders/$id.mp4")
        filter="${filter}[$n:v:0]"
        n=$((n + 1))
    done < "$dir/plan.tsv"
    filter="${filter}concat=n=$n:v=1:a=0[v]"
    inputs+=(-i "$dir/soundtrack.wav")

    local final="$OUT_DIR/$slug.mp4"
    local poster="$OUT_DIR/$slug-poster.png"
    "$FFMPEG" -hide_banner -loglevel error -y \
        "${inputs[@]}" \
        -filter_complex "$filter" \
        -map "[v]" -map "$n:a:0" \
        -c:v libx264 -preset medium -crf 18 -profile:v main -level 4.2 \
        -pix_fmt yuv420p -r 30 -fps_mode cfr -g 60 -bf 0 -tag:v avc1 \
        -af "loudnorm=I=-14:TP=-1.0:LRA=9,aresample=48000" -c:a aac -b:a 192k -ar 48000 -ac 2 \
        -shortest -movflags +faststart \
        -metadata title="Hemocut Short - $slug" \
        "$final"
    "$FFMPEG" -hide_banner -loglevel error -y -ss 10.6 -i "$final" -frames:v 1 "$poster"
    echo "  built $final"
}

build_one 1 "short-01-content-factory"
build_one 2 "short-02-media-favorites"
build_one 3 "short-03-android-edit-bay"

echo
echo "==> Short-form drops built"
ls -lh "$OUT_DIR"/*.mp4 "$OUT_DIR"/*-poster.png | awk '{print "  " $5 "  " $9}'
