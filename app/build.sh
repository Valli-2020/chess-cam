#!/usr/bin/env bash
# Builds ChessCam.apk without Gradle. Run setup.sh once before.
#
# Signing: with a release key (KEYSTORE and KEYSTORE_PASS, or private/release.jks and
# private/keystore.env) the result is app/ChessCam.apk. Without one, the script creates a debug key
# and builds app/ChessCam-debug.apk. Android only installs an update that is signed with the same key
# as the installed app, so the debug build cannot replace a released version or the other way round.
set -euo pipefail
cd "$(dirname "$0")"

SDK="${SDK:-$PWD/../sdk}"
TOOLS="$SDK/android-14"
PRIVATE="$PWD/../private"
MIN_SDK=26
TARGET_SDK=34
export JAVA_TOOL_OPTIONS='' _JAVA_OPTIONS=''

ANDROID_JAR=$(find "$SDK/android-34" -name android.jar 2>/dev/null | head -1 || true)
[ -n "$ANDROID_JAR" ] || { echo "The Android tools are missing. Run this first: bash setup.sh"; exit 1; }

# ---------- Key ----------
KEYSTORE="${KEYSTORE:-$PRIVATE/release.jks}"
if [ -f "$KEYSTORE" ]; then
  APK=ChessCam.apk
  # shellcheck source=/dev/null
  [ -n "${KEYSTORE_PASS:-}" ] || . "$PRIVATE/keystore.env"
else
  APK=ChessCam-debug.apk
  KEYSTORE="$PWD/debug.jks"
  KEYSTORE_PASS=android
  [ -f "$KEYSTORE" ] || keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEYSTORE_PASS" \
    -alias debug -dname "CN=ChessCam debug" -keyalg RSA -keysize 2048 -validity 10000
fi
export KEYSTORE_PASS

# ---------- Compile ----------
rm -rf b "$APK"   # Never leave an old APK behind that could be mistaken for the new one.
mkdir -p b/classes b/dex b/assets
cp -r www b/assets/www
"$TOOLS/aapt2" compile --dir res -o b/res.zip
"$TOOLS/aapt2" link -o b/unsigned.apk -I "$ANDROID_JAR" --manifest AndroidManifest.xml -A b/assets b/res.zip \
  --min-sdk-version "$MIN_SDK" --target-sdk-version "$TARGET_SDK" --java b/generated
find java b/generated -name '*.java' > b/sources.txt
javac -nowarn -Xlint:-options --release 11 -cp "$ANDROID_JAR" -d b/classes @b/sources.txt
find b/classes -name '*.class' > b/classes.txt
java -cp "$SDK/r8.jar" com.android.tools.r8.D8 --release --min-api "$MIN_SDK" --lib "$ANDROID_JAR" \
  --output b/dex @b/classes.txt
(cd b/dex && zip -q ../unsigned.apk classes.dex)

# ---------- Sign and check ----------
"$TOOLS/zipalign" -f 4 b/unsigned.apk b/aligned.apk
"$TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out "$APK" b/aligned.apk
rm -f "$APK.idsig"
"$TOOLS/apksigner" verify --min-sdk-version "$MIN_SDK" --print-certs "$APK" | grep -E 'DN|SHA-256'
"$TOOLS/aapt2" dump badging "$APK" | grep -E '^package'
mkdir b/check
unzip -q "$APK" -d b/check
diff -rq www b/check/assets/www
echo "Done: app/$APK"
