#!/data/data/com.termux/files/usr/bin/sh
# Launch Hemocut on-device in Termux (Android arm64 engine + Node studio).
# Usage: sh start-hemocut.sh [--no-open]
#   --no-open   don't launch the browser (used when the Hemocut APK starts us)
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PORT="${BLOODCUT_PORT:-8787}"
HOST="${BLOODCUT_HOST:-127.0.0.1}"
NO_OPEN=0
for arg in "$@"; do
    case "$arg" in
        --no-open) NO_OPEN=1 ;;
    esac
done

if ! command -v node >/dev/null 2>&1 || ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
    echo "==> Installing Termux packages: nodejs ffmpeg"
    pkg install -y nodejs ffmpeg
fi

if ! command -v node >/dev/null 2>&1; then
    echo "error: node is still missing; run: pkg install nodejs" >&2
    exit 1
fi
if ! command -v ffmpeg >/dev/null 2>&1; then
    echo "note: ffmpeg is missing; editing/preview works, media import + export are disabled" >&2
fi

ENGINE="$ROOT/bin/hemocut-engine"
if [ ! -x "$ENGINE" ]; then
    chmod +x "$ENGINE" 2>/dev/null || true
fi
if [ ! -x "$ENGINE" ]; then
    echo "error: engine binary missing at $ENGINE" >&2
    exit 1
fi

# Keep Android from suspending the server when Termux is in the background.
if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock >/dev/null 2>&1 || true
fi

export BLOODCUT_ENGINE="$ENGINE"
export BLOODCUT_DATA_DIR="${BLOODCUT_DATA_DIR:-$ROOT/data}"
export BLOODCUT_HOST="$HOST"
export BLOODCUT_PORT="$PORT"
mkdir -p "$BLOODCUT_DATA_DIR"

echo "==> Starting Hemocut on this phone"
echo "    engine: $ENGINE ($(uname -m))"
echo "    data:   $BLOODCUT_DATA_DIR"
echo "    open:   http://127.0.0.1:$PORT"
echo "    tip:    Chrome menu -> Add to Home screen; keep Termux awake with: termux-wake-lock"
echo "    stop:   Ctrl+C in this Termux session"
echo

if [ "$NO_OPEN" != "1" ] && command -v termux-open-url >/dev/null 2>&1 && [ "$HOST" = "127.0.0.1" ]; then
    ( sleep 2; termux-open-url "http://127.0.0.1:$PORT" >/dev/null 2>&1 || true ) &
fi

cd "$ROOT/studio"
exec node server.mjs
