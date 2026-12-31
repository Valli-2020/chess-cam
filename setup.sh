#!/usr/bin/env bash
# Lädt die Android-Werkzeuge (ohne Android Studio, ohne Gradle) und die Testabhängigkeiten.
# Braucht: JDK 17 oder neuer, Node 20+, Python 3, unzip, zip, curl. Nur Bauen: bash setup.sh --nur-bauen
set -e; cd "$(dirname "$0")"; SDK="${SDK:-$PWD/sdk}"; mkdir -p "$SDK"; G=https://dl.google.com
get(){ [ -s "$SDK/$2" ] || curl -fL --retry 3 -o "$SDK/$2" "$1"; }
get $G/android/repository/build-tools_r34-linux.zip build-tools.zip
get $G/android/repository/platform-34-ext7_r03.zip platform.zip
get $G/dl/android/maven2/com/android/tools/r8/8.7.18/r8-8.7.18.jar r8.jar
[ -d "$SDK/android-14" ] || unzip -q "$SDK/build-tools.zip" -d "$SDK"
[ -d "$SDK/android-34" ] || unzip -q "$SDK/platform.zip" -d "$SDK"
[ "$1" = --nur-bauen ] && exit 0
T=app/test; if [ ! -d $T/three ]; then (cd /tmp && npm pack --silent three@0.188.0 >/dev/null) && mkdir -p $T/three && tar -xzf /tmp/three-0.188.0.tgz -C /tmp && cp /tmp/package/build/* $T/three/; fi
[ -e $T/www ] || ln -s ../www $T/www
python3 -c 'import PIL, playwright' 2>/dev/null || pip install pillow playwright || pip install --break-system-packages pillow playwright
python3 -c 'from playwright.sync_api import sync_playwright as s
with s() as p: p.chromium.launch().close()' 2>/dev/null || python3 -m playwright install chromium
python3 $T/prep_daten.py; echo "Fertig. Bauen: bash app/build.sh   Testen: bash app/test/alles.sh"
