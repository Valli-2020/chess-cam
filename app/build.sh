#!/usr/bin/env bash
# Baut Schachkamera.apk ohne Gradle. Bei neuer Version versionCode/versionName im Manifest UND VERSION in www/cam.html erhöhen.
set -e; cd "$(dirname "$0")"; SDK="${SDK:-$PWD/../sdk}"; BT=$SDK/android-14; AJ=$(find "$SDK/android-34" -name android.jar | head -1)
[ -n "$AJ" ] || { echo "Android-Werkzeuge fehlen. Erst: bash setup.sh"; exit 1; }
[ -f key.jks ] || { echo "key.jks fehlt. Mit einem anderen Schlüssel lässt sich die App nicht über die alte installieren."; exit 1; }
export JAVA_TOOL_OPTIONS= _JAVA_OPTIONS=
rm -f Schachkamera.apk; rm -rf b && mkdir -p b/cls b/dex b/assets && cp -r www b/assets/www
"$BT/aapt2" compile --dir res -o b/res.zip
"$BT/aapt2" link -o b/a.apk -I "$AJ" --manifest AndroidManifest.xml -A b/assets b/res.zip --min-sdk-version 26 --target-sdk-version 34 --java b/gen
javac -nowarn --release 11 -cp "$AJ" -d b/cls $(find java b/gen -name '*.java') 2>&1 | grep -v -i 'note\|warning' || true
[ -f b/cls/de/schachkamera/MainActivity.class ] || { echo JAVA-FEHLER; exit 1; }
java -cp "$SDK/r8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$AJ" --output b/dex $(find b/cls -name '*.class')
(cd b/dex && zip -q ../a.apk classes.dex)
"$BT/zipalign" -f 4 b/a.apk b/z.apk
"$BT/apksigner" sign --ks key.jks --ks-pass env:KEYSTORE_PASS --out Schachkamera.apk b/z.apk
"$BT/apksigner" verify -v --min-sdk-version 26 Schachkamera.apk | head -4
"$BT/aapt2" dump badging Schachkamera.apk | grep -E '^package'
rm -rf b/pruef && mkdir b/pruef && unzip -q Schachkamera.apk -d b/pruef && diff -rq www b/pruef/assets/www && echo "Inhalt stimmt mit www/ überein"
