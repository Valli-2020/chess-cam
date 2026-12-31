#!/usr/bin/env bash
# Starts the app's web server on this computer, for tests and for trying out the pages in a browser:
# camera page http://localhost:8088/cam.html, clock http://localhost:8088/?k=test
#
#   server.sh [URL]   compile and (re)start; URL replaces the chess.com interface (chesscom_mock.py)
#   server.sh stop    stop
#
# Process id, output and the logs of the games are kept in ${TMPDIR:-/tmp}/chesscam-test.
set -u
cd "$(dirname "$0")/.." || exit 1

PORT=8088
WORK_DIR="${TMPDIR:-/tmp}/chesscam-test"
PID_FILE="$WORK_DIR/server.pid"
OUTPUT="$WORK_DIR/server.log"
GAME_LOGS="$WORK_DIR/game-logs"

port_is_open() { (: <"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; }

stop_server() {
  [ -f "$PID_FILE" ] || return 0
  kill "$(cat "$PID_FILE")" 2>/dev/null
  rm -f "$PID_FILE"
  for _ in {1..50}; do
    port_is_open || return 0
    sleep 0.1
  done
}

stop_server
[ "${1:-}" = stop ] && exit 0

if port_is_open; then
  echo "Port $PORT is already in use by another program." >&2
  exit 1
fi

mkdir -p out "$GAME_LOGS"
if ! messages=$(javac -d out java/io/github/valli2020/chesscam/Server.java 2>&1); then
  echo "$messages" >&2
  exit 1
fi

nohup java -cp out io.github.valli2020.chesscam.Server www "$GAME_LOGS" "$@" >"$OUTPUT" 2>&1 &
pid=$!
echo "$pid" >"$PID_FILE"

for _ in {1..100}; do
  port_is_open && exit 0
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
echo "The server did not start:" >&2
cat "$OUTPUT" >&2
exit 1
