#!/usr/bin/env bash
# Downloads the Android tools (no Android Studio, no Gradle) and what the tests need, about 150 MB.
# Needs JDK 17 or newer, curl, zip and unzip; for the tests also Node.js 20 or newer and Python 3.
#
#   bash setup.sh                 everything
#   bash setup.sh --build-only    only what app/build.sh needs
set -euo pipefail
cd "$(dirname "$0")"

SDK="${SDK:-$PWD/sdk}"
GOOGLE=https://dl.google.com
THREE_VERSION=0.188.0
mkdir -p "$SDK"

download() { # URL, file name
  [ -s "$SDK/$2" ] || { curl -fL --retry 3 -o "$SDK/$2.part" "$1" && mv "$SDK/$2.part" "$SDK/$2"; }
}
download "$GOOGLE/android/repository/build-tools_r34-linux.zip" build-tools.zip
download "$GOOGLE/android/repository/platform-34-ext7_r03.zip" platform.zip
# The D8 compiler of build tools 34 crashes on JDK 21, so a newer one is used.
download "$GOOGLE/dl/android/maven2/com/android/tools/r8/8.7.18/r8-8.7.18.jar" r8.jar
[ -d "$SDK/android-14" ] || unzip -q "$SDK/build-tools.zip" -d "$SDK"
[ -d "$SDK/android-34" ] || unzip -q "$SDK/platform.zip" -d "$SDK"

if [ "${1:-}" = --build-only ]; then
  echo "Done. Build with: bash app/build.sh"
  exit 0
fi

TEST=app/test
if [ ! -d "$TEST/three" ]; then # 3D library for the simulated board
  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT
  curl -fsSL "https://registry.npmjs.org/three/-/three-$THREE_VERSION.tgz" | tar -xz -C "$TMP"
  mkdir -p "$TEST/three"
  cp "$TMP"/package/build/* "$TEST/three/"
fi
python3 -c 'import PIL, playwright' 2>/dev/null \
  || python3 -m pip install pillow playwright \
  || python3 -m pip install --break-system-packages pillow playwright
python3 - 2>/dev/null <<'PY' || python3 -m playwright install chromium
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    p.chromium.launch().close()
PY
[ -d private/photos ] && python3 "$TEST/prepare_photos.py"
echo "Done. Build with: bash app/build.sh   Test with: bash app/test/all.sh"
