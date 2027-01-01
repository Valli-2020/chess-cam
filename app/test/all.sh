#!/usr/bin/env bash
# Runs all tests one after another and exits with status 1 if one of them failed.
# Run "bash setup.sh" in the main folder once before.
#
#   all.sh           everything, about 12 minutes
#   all.sh --quick   only the fast browser tests, about 5 minutes
#
# Tests that need private photos or three.js skip themselves if these are missing.
set -u
cd "$(dirname "$0")" || exit 1

QUICK=false
case "${1:-}" in
  --quick) QUICK=true ;;
  "") ;;
  *)
    echo "Usage: all.sh [--quick]" >&2
    exit 2
    ;;
esac

STATIC_PORT=8099 # serves test/sim.html for test_full_game.py
MOCK_URL=http://127.0.0.1:8077/

work_dir=$(mktemp -d)
helpers=() # process ids of the static web server and the chess.com mock
failed=()

cleanup() {
  [ ${#helpers[@]} -gt 0 ] && kill "${helpers[@]}" 2>/dev/null
  bash server.sh stop
  rm -rf "$work_dir"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# run <title> <command...>: prints a heading, runs the command and remembers a failure
run() {
  local title=$1 start=$SECONDS
  shift
  printf '\n=== %s ===\n' "$title"
  if ! "$@"; then
    failed+=("$title")
    echo "*** failed: $title"
  fi
  echo "($((SECONDS - start)) s)"
}

# recognition_test <command...>: these scripts only print numbers. A test has failed if moves are missing
# (as in "correct 43/44"), a legal move raised an alarm or a board was not found.
recognition_test() {
  local output="$work_dir/output.txt"
  "$@" 2>&1 | tee "$output"
  [ "${PIPESTATUS[0]}" -eq 0 ] || return 1
  ! grep -qE 'false alarms [1-9]|not found|stopped with exit code|Error' "$output" &&
    grep -oE 'correct [0-9]+/[0-9]+' "$output" | awk -F '[ /]' '$2 != $3 { bad = 1 } END { exit bad }'
}

# browser_test <file> [chess.com URL]: every browser test gets a freshly started server
browser_test() {
  local file=$1
  shift
  bash server.sh "$@" && timeout --foreground 400 python3 "$file"
}

run "Recognition: WebAssembly and JavaScript give the same results" node kernels.js

if ! $QUICK; then
  run "Recognition: replay of a recorded game" recognition_test bash replay.sh
  run "Recognition: finding the board on photos" recognition_test node find-board.js
  run "Recognition: random games composed from photos (228 moves)" recognition_test bash composed.sh
  run "Recognition: illegal moves" recognition_test bash illegal.sh

  run "Recognition: castling, allowed and forbidden" recognition_test node castling.js

  if [ -d three ]; then
    python3 -m http.server "$STATIC_PORT" --bind 127.0.0.1 --directory .. >/dev/null 2>&1 &
    helpers+=($!)
    run "Browser: full game on a simulated board" browser_test test_full_game.py
  else
    printf '\n=== Browser: full game on a simulated board ===\n'
    echo "Skipped: app/test/three is missing. Run setup.sh to download three.js."
  fi
fi

run "Browser: empty board" browser_test test_empty_board.py
run "Browser: overexposed board" browser_test test_bright_board.py
run "Browser: phone moved while the board is being found" browser_test test_moved_phone.py
run "Browser: uncertain moves" browser_test test_uncertain_moves.py
run "Browser: switching lenses" browser_test test_lens_switch.py
run "Browser: illegal moves" browser_test test_illegal_moves.py
run "Browser: game against the bot" browser_test test_bot_game.py
run "Browser: past games and pairing" browser_test test_past_games.py
run "Browser: switching devices" browser_test test_device_switch.py
run "Browser: corrections" browser_test test_corrections.py

python3 chesscom_mock.py &
helpers+=($!)
run "Browser: ratings from chess.com" browser_test test_chesscom.py "$MOCK_URL"

printf '\n=== Summary ===\n'
if [ ${#failed[@]} -gt 0 ]; then
  printf 'Failed: %s\n' "${failed[@]}"
  exit 1
fi
echo "All tests passed."
