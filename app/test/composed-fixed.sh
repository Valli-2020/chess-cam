#!/usr/bin/env bash
# Two famous games composed from the real photos, on three photos and with two seeds each.
# Takes a few minutes, two processes run in parallel.
#
#   composed-fixed.sh [maximum line length]
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ ! -d "$here/../../private/photos" ]; then
  echo "Skipped: needs private/photos (see docs/detection.md)"
  exit 0
fi
[ -f "$here/work/normal_start.png" ] || python3 "$here/prepare_photos.py" || exit 1

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

# run <photo> <game>
run() {
  ONLY="$1 $2" timeout 900 node "$here/composed.js" >"$out/$1_$2.txt" 2>&1 ||
    echo "$1 $2: stopped with exit code $?" >>"$out/$1_$2.txt"
}

(
  run normal opera
  run wide short
  run flash opera
) &
(
  run normal short
  run wide opera
  run flash short
) &
wait
cat "$out"/*.txt | cut -c1-"${1:-230}"
! grep -q 'stopped with exit code' "$out"/*.txt
