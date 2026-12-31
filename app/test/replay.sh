#!/usr/bin/env bash
# Evaluates recorded games again and compares the result with the moves that were really played.
#
#   replay.sh [folder name ...]     folders in private/logs, all of them by default
#
# A folder contains the unpacked log of a game: log.jsonl, 000.jpg, 001.jpg, ... and moves.txt with the
# true moves in SAN, separated by spaces. The exit code is 1 if a move was not recognized.
set -u -o pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
logs="$here/../../private/logs"

if [ "$#" -eq 0 ]; then
  for file in "$logs"/*/log.jsonl; do
    [ -e "$file" ] && set -- "$@" "$(basename "$(dirname "$file")")"
  done
fi
if [ "$#" -eq 0 ]; then
  echo "Skipped: needs private/logs (see docs/detection.md)"
  exit 0
fi

status=0
for name in "$@"; do
  folder="$logs/$name"
  if [ ! -f "$folder/log.jsonl" ]; then
    echo "No log.jsonl in private/logs/$name"
    status=1
    continue
  fi
  moves=""
  [ -f "$folder/moves.txt" ] && moves="$(cat "$folder/moves.txt")"
  echo "$name"
  # Leave out the details of the alignment, and "odd null" (nothing unusual)
  node "$here/replay.js" "$folder" "$moves" 2>&1 |
    grep -E '^[0-9]+ |^correct|rror' |
    sed -E 's/\{"how[^}]*\}//; s/odd null//' || status=1
done
exit "$status"
