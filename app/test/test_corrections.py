"""Corrections of recognized moves: after the camera was realigned, and after a wrong end of the game.

Also checks that the R key does not throw away a running game.
"""

from common import (
    BLACK,
    FRAME_MOVES,
    WHITE,
    accept_alignment,
    check,
    check_equal,
    clock_state,
    moves,
    play,
    run,
    start_game,
    tap_remote,
    tap_side,
)

CORRECTION = "([ply, san]) => send({ t: 'fix', ply, san })"
STORED_RESULT = "store.get('games', [])[0].result"
RATINGS = "Object.values(store.get('players', {})).map((player) => [player.elo, player.games])"

# Positions with White to move for every end the app detects by itself: position, result
ENDINGS = {
    "Stalemate": ("8/8/8/8/8/5kq1/8/7K w - - 0 1", "1/2-1/2"),
    "Insufficient material": ("7k/8/8/8/8/8/8/K7 w - - 0 1", "1/2-1/2"),
    "Checkmate": ("8/8/8/8/8/6k1/6q1/6K1 w - - 0 1", "0-1"),
}
NORMAL_POSITION = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

# Hands the camera page a recognition result: the real moves, but another position on the board
APPLY_POSITION = """
(fen) => applyResult({ moves: game.moves.map((move) => ({ ...move, sure: true })), fen, alts: [], bad: null })
"""


def check_reset_key(clock):
    """R works like the reset button: the first press only pauses a running clock."""
    clock.keyboard.press("r")
    clock.wait_for_timeout(400)
    check_equal(
        "R pauses the running clock", clock_state(clock), {"active": WHITE, "moves": [2, 2], "running": False}
    )
    check_equal("R keeps the moves", clock.evaluate("st.moves.length"), 4)


def realign(clock):
    """Align the camera again in the middle of the game."""
    clock.tap("#cam")
    clock.wait_for_timeout(500)
    tap_remote(clock, "edit")
    clock.wait_for_function("st.cam.mode === 'check'", timeout=30_000)
    clock.wait_for_timeout(500)
    accept_alignment(clock)
    clock.wait_for_timeout(1_200)


def correct(clock, ply, san):
    """Correct a move and wait until everything after it has been evaluated again."""
    clock.evaluate(CORRECTION, [ply, san])
    clock.wait_for_function("([ply, san]) => st.moves[ply - 1].san === san", arg=[ply, san], timeout=40_000)
    clock.wait_for_timeout(500)


def check_corrections_after_realigning(cam, clock):
    """Correcting a move from before the realignment keeps the corrections made after it."""
    realign(clock)
    clock.tap("#pause")
    for ply in (5, 6):
        play(cam, clock, ply)
    check_equal("moves on both sides of the realignment", moves(cam, mark_unsure=False), FRAME_MOVES[:6])

    correct(clock, 6, "h6")
    correct(clock, 4, "Na6")
    check_equal(
        "later correction survives an earlier one",
        moves(cam, mark_unsure=False),
        [*FRAME_MOVES[:3], "Na6", "Bb5", "h6"],
    )
    check_equal(
        "both moves count as corrected",
        cam.evaluate("game.moves.map((move) => move.fixed)"),
        [False, False, False, True, False, True],
    )

    # After 4... Nf6 there is no black knight on b8 or c6 that could go to e7 or d4
    correct(clock, 4, "Nc6")
    correct(clock, 6, "Nd4")
    correct(clock, 4, "Nf6")
    corrected = moves(cam, mark_unsure=False)
    check_equal("number of moves unchanged", len(corrected), 6)
    check("a correction that has become impossible is dropped", corrected[5] != "Nd4", corrected)
    check("the game still fits", "no longer fits" not in cam.evaluate("game.warn"), cam.evaluate("game.warn"))

    correct(clock, 4, "Nc6")
    correct(clock, 6, "a6")
    check_equal("everything corrected back", moves(cam, mark_unsure=False), FRAME_MOVES[:6])


def check_wrong_ending(cam, clock, why):
    """A wrongly recognized end of the game is taken back by a correction, and the game goes on."""
    fen, result = ENDINGS[why]
    before = cam.evaluate(RATINGS)
    if not clock_state(clock)["running"]:
        clock.tap("#pause")
    cam.evaluate(APPLY_POSITION, fen)
    clock.wait_for_function("result => st.result === result", arg=result, timeout=5_000)
    clock.wait_for_timeout(300)
    check_equal(f"{why}: reason", cam.evaluate("game.why"), why)
    check(f"{why}: clock stopped", clock.evaluate("over && !running"))
    check(f"{why}: ratings changed", cam.evaluate(RATINGS) != before)
    check_equal(f"{why}: stored result", cam.evaluate(STORED_RESULT), result)

    cam.evaluate(APPLY_POSITION, NORMAL_POSITION)
    clock.wait_for_timeout(800)
    check_equal(f"{why}: taken back", cam.evaluate("[game.result, game.why]"), [None, ""])
    check_equal(f"{why}: stored game is open again", cam.evaluate(STORED_RESULT), "*")
    if before:
        check_equal(f"{why}: ratings restored", cam.evaluate(RATINGS), before)
    check(f"{why}: clock is paused, not over", clock.evaluate("!over && !running"))
    clock.tap("#pause")
    check(f"{why}: clock runs again", clock_state(clock)["running"])


def check_changed_ending(cam, clock):
    """A correction can also turn one end of the game into another one."""
    cam.evaluate(APPLY_POSITION, ENDINGS["Checkmate"][0])
    cam.evaluate(APPLY_POSITION, ENDINGS["Stalemate"][0])
    check_equal(
        "checkmate becomes stalemate", cam.evaluate("[game.result, game.why]"), ["1/2-1/2", "Stalemate"]
    )
    cam.evaluate(APPLY_POSITION, NORMAL_POSITION)
    clock.wait_for_timeout(500)


def check_real_ending(cam, clock):
    """An end that a player entered is not touched by corrections."""
    clock.evaluate("send({ t: 'over', result: '0-1', why: 'Resignation' })")
    clock.wait_for_function("st.result === '0-1' && over", timeout=5_000)
    cam.evaluate(APPLY_POSITION, NORMAL_POSITION)
    clock.wait_for_timeout(500)
    check_equal(
        "resignation stays", cam.evaluate("[game.result, game.why]"), ["0-1", "Resignation"]
    )
    check("clock stays over", clock.evaluate("over"))


def test(session):
    cam, clock = start_game(session)
    clock.tap("#settings")
    clock.fill("#n0", "Anna")
    clock.fill("#n1", "Ben")
    clock.tap("#form .primary")
    clock.wait_for_function("st.names && st.names[0] === 'Anna' && !st.moves.length", timeout=5_000)
    clock.wait_for_timeout(500)
    tap_side(clock, BLACK)
    clock.wait_for_timeout(1_200)
    for ply in range(1, 5):
        play(cam, clock, ply)

    check_reset_key(clock)
    check_corrections_after_realigning(cam, clock)
    for why in ENDINGS:
        check_wrong_ending(cam, clock, why)
    check_changed_ending(cam, clock)
    check_real_ending(cam, clock)

    clock.keyboard.press("r")
    clock.wait_for_timeout(600)
    check_equal("R starts a new game once the clock is stopped", clock.evaluate("st.moves.length"), 0)


if __name__ == "__main__":
    run(test)
