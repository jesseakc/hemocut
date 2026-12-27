#!/usr/bin/env bash
# Build a signed, sideloadable Hemocut Android APK without Gradle.
#
# Requirements (all local, no npm/gradle downloads):
#   - Android SDK platform android-35 (android.jar) + build-tools 35.0.0
#   - JDK 17 (javac, keytool)
#   - python3 (only used to add classes.dex to the aapt2 APK)
#
# Environment overrides:
#   ANDROID_HOME   default ~/Android/Sdk
#   JAVA_HOME      default ~/Android/jdk17 (falls back to javac/keytool on PATH)
#   HEMOCUT_KEYSTORE       default ~/.android/hemocut-release.jks
#   HEMOCUT_KEYSTORE_PASS  default hemocut-local
#   HEMOCUT_KEY_ALIAS      default hemocut
#
# Output: dist/hemocut-<versionName>-android.apk (+ .sha256)
set -euo pipefail

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ANDROID_DIR="$ROOT/android"
ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
BUILD_TOOLS="$ANDROID_HOME/build-tools/35.0.0"
ANDROID_JAR="$ANDROID_HOME/platforms/android-35/android.jar"
if [ -d "${JAVA_HOME:-$HOME/Android/jdk17}/bin" ]; then
    export JAVA_HOME="${JAVA_HOME:-$HOME/Android/jdk17}"
    export PATH="$JAVA_HOME/bin:$PATH"
fi
AAPT2="$BUILD_TOOLS/aapt2"
D8="$BUILD_TOOLS/d8"
APKSIGNER="$BUILD_TOOLS/apksigner"
ZIPALIGN="$BUILD_TOOLS/zipalign"
BUILD="$ANDROID_DIR/build"
DIST="${HEMOCUT_DIST:-$ROOT/dist}"
KEYSTORE="${HEMOCUT_KEYSTORE:-$HOME/.android/hemocut-release.jks}"
KS_PASS="${HEMOCUT_KEYSTORE_PASS:-hemocut-local}"
KEY_ALIAS="${HEMOCUT_KEY_ALIAS:-hemocut}"
VERSION=$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' "$ANDROID_DIR/AndroidManifest.xml")
OUT="$DIST/hemocut-${VERSION}-android.apk"

for tool in "$AAPT2" "$D8" "$APKSIGNER" "$ZIPALIGN" "$ANDROID_JAR"; do
    [ -e "$tool" ] || { echo "error: missing $tool" >&2; exit 1; }
done
command -v javac >/dev/null || { echo "error: javac not found (set JAVA_HOME)" >&2; exit 1; }
command -v keytool >/dev/null || { echo "error: keytool not found (set JAVA_HOME)" >&2; exit 1; }
command -v python3 >/dev/null || { echo "error: python3 not found" >&2; exit 1; }

rm -rf "$BUILD"
mkdir -p "$BUILD/compiled" "$BUILD/gen" "$BUILD/classes" "$BUILD/dex" "$DIST"

echo "==> aapt2 compile resources"
"$AAPT2" compile --dir "$ANDROID_DIR/res" -o "$BUILD/compiled/res.zip"

echo "==> aapt2 link"
"$AAPT2" link \
    -o "$BUILD/base.apk" \
    -I "$ANDROID_JAR" \
    --manifest "$ANDROID_DIR/AndroidManifest.xml" \
    -R "$BUILD/compiled/res.zip" \
    --java "$BUILD/gen" \
    --auto-add-overlay \
    --version-code 1 --version-name "$VERSION"

echo "==> javac"
# shellcheck disable=SC2046
javac --release 11 -Xlint:-options \
    -classpath "$ANDROID_JAR" \
    -d "$BUILD/classes" \
    $(find "$ANDROID_DIR/src" "$BUILD/gen" -name '*.java')

echo "==> d8 (dex)"
"$D8" --release --lib "$ANDROID_JAR" --min-api 26 \
    --output "$BUILD/dex" \
    $(find "$BUILD/classes" -name '*.class')

echo "==> add classes.dex"
python3 - "$BUILD/base.apk" "$BUILD/dex/classes.dex" <<'PY'
import sys, zipfile
apk, dex = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(apk, 'a', zipfile.ZIP_DEFLATED) as z:
    z.write(dex, 'classes.dex')
PY

echo "==> zipalign"
"$ZIPALIGN" -f -p 4 "$BUILD/base.apk" "$BUILD/aligned.apk"

if [ ! -f "$KEYSTORE" ]; then
    echo "==> generating local release keystore at $KEYSTORE"
    mkdir -p "$(dirname -- "$KEYSTORE")"
    keytool -genkeypair -v \
        -keystore "$KEYSTORE" \
        -alias "$KEY_ALIAS" \
        -keyalg RSA -keysize 2048 -validity 10000 \
        -storepass "$KS_PASS" -keypass "$KS_PASS" \
        -dname "CN=Hemocut, OU=Hemocut, O=Hemocut, L=Local, C=US" >/dev/null 2>&1
    chmod 600 "$KEYSTORE"
fi

echo "==> apksigner sign"
"$APKSIGNER" sign \
    --ks "$KEYSTORE" \
    --ks-key-alias "$KEY_ALIAS" \
    --ks-pass "pass:$KS_PASS" \
    --key-pass "pass:$KS_PASS" \
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
    --out "$OUT" \
    "$BUILD/aligned.apk"

"$APKSIGNER" verify --verbose --print-certs "$OUT" | sed -n '1,12p'
( cd "$DIST" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256" )

echo
echo "APK:  $OUT"
ls -lh "$OUT"
cat "$DIST/$(basename "$OUT").sha256"
