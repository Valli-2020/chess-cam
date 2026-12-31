"""Rule check: an illegal move and a clock tap without a move stop the clock and can be undone.

Also covers the optional photo of the empty board during set-up and the log of the game as a ZIP file.
"""

import io
import json
import zipfile

from common import (
    BASE_URL,
    BLACK,
    FRAME_MOVES,
    accept_alignment,
    check,
    check_equal,
    clock_state,
    moves,
    play,
    run,
    screenshot,
    show,
    tap_remote,
    tap_side,
    wait_for_alignment,
)

ALERT = "({ title: $('ill-t').textContent, move: $('ill-m').textContent, why: $('ill-w').textContent })"


def set_up_with_empty_board(cam, clock):
    """Align the camera and take the photo of the empty board that makes the recognition safer."""
    wait_for_alignment(clock)
    clock.wait_for_timeout(700)
    screenshot(clock, "illegal-1-aligned")
    info = cam.evaluate("cand.info")
    check("board found, seen from above", info["ok"] and info["elev"] > 80, f"{info['elev']:.0f} degrees")

    tap_remote(clock, "empty")
    clock.wait_for_function("st.cam.mode === 'empty'")
    clock.wait_for_timeout(300)
    tap_remote(clock, "shoot")
    clock.wait_for_function("st.cam.err", timeout=9_000)
    refused = clock.evaluate("st.cam.mode") == "empty"
    check("photo refused while pieces are on the board", refused, clock.evaluate("st.cam.err"))

    show(cam, "empty")
    clock.wait_for_timeout(500)
    screenshot(clock, "illegal-2-empty-board")
    tap_remote(clock, "shoot")
    clock.wait_for_function("st.cam.mode === 'refill'", timeout=9_000)
    clock.wait_for_timeout(500)
    screenshot(clock, "illegal-3-set-up-again")

    show(cam, "start2")
    clock.wait_for_timeout(600)
    accept_alignment(clock)
    check("photo of the empty board taken", cam.evaluate("!!act.empty"))


def take_back(cam, clock, moves_left):
    """Tap "Move taken back" and wait until the camera has removed the move."""
    clock.tap("#ill-u")
    cam.wait_for_function(
        "count => !game.illegal && game.moves.length === count", arg=moves_left, timeout=20_000
    )
    clock.wait_for_timeout(500)


def play_illegal_move(cam, clock):
    """Black moves a rook like no rook can move, sees the alert and takes the move back."""
    play(cam, clock, 1, hand=True)
    check_equal("first move", moves(cam), ["e4"])
    white_time = clock.evaluate("rem[0]")

    play(cam, clock, 2, picture="illegal", hand=True)
    clock.wait_for_function("$('ill').open", timeout=9_000)
    alert = clock.evaluate(ALERT)
    check_equal("illegal move: title of the alert", alert["title"], "Illegal move")
    named = all(word in alert["move"] for word in ("Black", "a8", "b5")) and "rook" in alert["move"].lower()
    check("illegal move: alert names side, piece and squares", named, alert["move"])
    check("illegal move: alert gives the reason", "rook" in alert["why"].lower(), alert["why"])
    check("illegal move: clock stopped", not clock_state(clock)["running"])
    screenshot(clock, "illegal-4-alert")

    show(cam, "undone")
    take_back(cam, clock, moves_left=1)
    check_equal("move taken back on the camera", moves(cam), ["e4"])
    check_equal(
        "move taken back on the clock",
        clock_state(clock),
        {"active": BLACK, "moves": [1, 0], "running": False},
    )
    check_equal("White's time unchanged", clock.evaluate("rem[0]"), white_time)
    tap_side(clock, BLACK)  # resumes the clock
    clock.wait_for_timeout(200)


def tap_without_moving(cam, clock):
    """Black taps the clock but has not moved any piece."""
    play(cam, clock, 8, picture=7)
    clock.wait_for_function("$('ill').open", timeout=9_000)
    alert = clock.evaluate(ALERT)
    check("no move: alert has another title", alert["title"] not in ("", "Illegal move"), alert["title"])
    check_equal("no move: alert names no piece", alert["move"], "")
    check("no move: alert gives the reason", alert["why"], alert["why"])
    screenshot(clock, "illegal-5-no-move")

    take_back(cam, clock, moves_left=7)
    check_equal("no move: move list unchanged", moves(cam), FRAME_MOVES[:7])
    check_equal(
        "no move: still Black's turn",
        clock_state(clock),
        {"active": BLACK, "moves": [4, 3], "running": False},
    )
    tap_side(clock, BLACK)
    clock.wait_for_timeout(200)


def check_log(clock):
    """End the game, download its log and look for the alarms, moves and pictures."""
    clock.tap("#game")
    clock.wait_for_timeout(500)
    clock.evaluate("""document.querySelector('[data-r="1-0"]').click()""")
    clock.wait_for_timeout(2_500)
    clock.evaluate("document.querySelector('.rv-main').scrollTop = 9999")
    clock.wait_for_timeout(300)
    screenshot(clock, "illegal-6-log")

    link = clock.evaluate("document.querySelector('.rv-log a').getAttribute('href')")
    response = clock.request.get(BASE_URL + link)
    file_name = response.headers.get("content-disposition", "")
    check_equal("log download", response.status, 200)
    check("log file name", 'filename="chesscam-log-' in file_name and ".zip" in file_name, file_name)

    log = zipfile.ZipFile(io.BytesIO(response.body()))
    pictures = {"aligned.jpg", "photo.jpg", "empty.jpg", *(f"{ply:03}.jpg" for ply in range(15))}
    check_equal("pictures missing in the log", sorted(pictures - set(log.namelist())), [])

    entries = [json.loads(line) for line in log.read("log.jsonl").decode().splitlines()]
    alarms = [(entry["ply"], entry["odd"]["kind"]) for entry in entries if entry["e"] == "alarm"]
    check_equal("alarms in the log", alarms, [(2, "illegal"), (8, "none")])
    seen = {entry["ply"]: entry["san"] for entry in entries if entry["e"] == "move"}
    check_equal("moves in the log", [seen.get(ply) for ply in range(1, 15)], FRAME_MOVES)


def test(session):
    cam = session.open_camera("start")
    clock = session.open_clock()
    set_up_with_empty_board(cam, clock)
    clock.wait_for_timeout(1_500)

    tap_side(clock, BLACK)  # Black starts White's clock
    clock.wait_for_timeout(1_500)
    play_illegal_move(cam, clock)
    seconds = [play(cam, clock, ply, hand=True) for ply in range(2, 8)]
    check_equal("moves 2 to 7 recognized", moves(cam), FRAME_MOVES[:7])

    tap_without_moving(cam, clock)
    seconds += [play(cam, clock, ply, hand=True) for ply in range(8, 15)]
    clock.wait_for_timeout(2_500)
    check_equal("all 14 moves recognized", moves(cam), FRAME_MOVES)
    check("no move took longer than 15 seconds", max(seconds) < 15, f"slowest {max(seconds):.1f} s")
    check_log(clock)


if __name__ == "__main__":
    run(test)
