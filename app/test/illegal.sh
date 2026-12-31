#!/usr/bin/env bash
# Illegal moves, images without a move and false alarms, in random games composed from the real photos.
# Takes a few minutes, two processes run in parallel. Below each summary every miss is listed.
# The exit code is 1 if there was a false alarm.
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ ! -d "$here/../../private/photos" ]; then
  echo "Skipped: needs private/photos (see docs/detection.md)"
  exit 0
fi
[ -f "$here/work/normal_start.png" ] || python3 "$here/prepare_photos.py" || exit 1

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

# run <set of photos, see composed.js> <seeds>
run() {
  ILL="$1" SEEDS="$2" timeout 900 node "$here/composed.js" >"$out/$1.txt" 2>&1 ||
    echo "stopped with exit code $?" >>"$out/$1.txt"
}

run 1 51,52 &
run 2 53,54 &
wait
cat "$out"/1.txt "$out"/2.txt | cut -c1-400
[ "$(cat "$out"/*.txt | grep -c 'false alarms 0/')" -eq 2 ]
