#!/usr/bin/env bash
# Package the on-device Android Termux bundle (engine + studio + launcher).
# Requires bin/hemocut-engine-android (blood build hemocut.main --target android-arm64).
set -euo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
OUT="${1:-$ROOT/dist/phone}"
cargo_bin="$ROOT/bin/hemocut-engine-android"
[ -x "$cargo_bin" ] || { echo "error: missing $cargo_bin (build with blood build hemocut.main --target android-arm64)" >&2; exit 1; }
rm -rf "$OUT"
mkdir -p "$OUT/hemocut-phone/bin" "$OUT/hemocut-phone/studio"
cp "$cargo_bin" "$OUT/hemocut-phone/bin/hemocut-engine"
chmod +x "$OUT/hemocut-phone/bin/hemocut-engine"
cp "$ROOT/studio/server.mjs" "$ROOT/studio/package.json" "$OUT/hemocut-phone/studio/"
cp -R "$ROOT/studio/lib" "$ROOT/studio/public" "$OUT/hemocut-phone/studio/"
cp "$ROOT/phone/start-hemocut.sh" "$OUT/hemocut-phone/start-hemocut.sh"
chmod +x "$OUT/hemocut-phone/start-hemocut.sh"
cp "$ROOT/phone/README.md" "$OUT/hemocut-phone/README.md"
tar -czf "$OUT/hemocut-phone-bundle.tar.gz" -C "$OUT" hemocut-phone
( cd "$OUT" && sha256sum hemocut-phone-bundle.tar.gz > SHA256SUMS.txt )
echo "bundle: $OUT/hemocut-phone-bundle.tar.gz"
ls -lh "$OUT/hemocut-phone-bundle.tar.gz" "$OUT/SHA256SUMS.txt"
cat "$OUT/SHA256SUMS.txt"
