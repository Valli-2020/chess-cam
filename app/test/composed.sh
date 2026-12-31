#!/usr/bin/env bash
# Random games composed from the real photos, on three photos and with six seeds. These games were never
# used for tuning, so this is the most important number: 228 of 228 moves should be correct.
# Takes a few minutes, two processes run in parallel. The exit code is 1 if a move was missed.
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ ! -d "$here/../../private/photos" ]; then
  echo "Skipped: needs private/photos (see docs/detection.md)"
  exit 0
fi
[ -f "$here/work/normal_start.png" ] || python3 "$here/prepare_photos.py" || exit 1

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

# run <photo> <seeds>
run() {
  RANDOM=1 ONLY="$1 random" SEEDS="$2" timeout 900 node "$here/composed.js" >"$out/$1.txt" 2>&1 ||
    echo "$1: stopped with exit code $?" >>"$out/$1.txt"
}

run normal 31,32,33 &
(
  run wide 34
  run flash 35,36
) &
wait
cat "$out"/*.txt | cut -c1-240
# Every line must look like "normal random 31 correct 44/44 ..."
! grep -hqvE ' correct ([0-9]+)/\1 ' "$out"/*.txt
