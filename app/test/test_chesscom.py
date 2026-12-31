"""Fetching the ratings of chess.com users as a starting point for the players' own ratings.

chess.com is replaced by chesscom_mock.py. Start both first (all.sh does that):
    python3 chesscom_mock.py &
    bash server.sh http://127.0.0.1:8077/
"""

from common import (
    BLACK,
    FRAME_MOVES,
    WHITE,
    check,
    check_equal,
    moves,
    play,
    run,
    screenshot,
    start_game,
    tap_side,
)

OUTPUT = "side => $('cco' + side).innerText"


def fetch_ratings(clock, side, user):
    """Enter a user name, tap the button and return the answer shown below it."""
    clock.fill(f"#cc{side}", user)
    pending = clock.evaluate("side => { $('ccb' + side).click(); return $('cco' + side).textContent; }", side)
    clock.wait_for_function(
        "([side, pending]) => $('cco' + side).textContent !== pending", arg=[side, pending], timeout=15_000
    )
    clock.wait_for_timeout(200)
    return clock.evaluate(OUTPUT, side)


def is_error(clock, side):
    """Whether the answer is shown as an error."""
    return clock.evaluate("side => $('cco' + side).classList.contains('bad')", side)


def pick_rating(clock, side, kind):
    """Tap one of the offered ratings, for example 'Blitz'."""
    clock.locator(f"#cco{side} button", has_text=kind).evaluate("button => button.click()")


def check_errors(clock):
    """Unknown users, users without a rating and invalid names give a message and no name."""
    unknown = fetch_ratings(clock, WHITE, "does_not_exist")
    check("unknown user refused", is_error(clock, WHITE), unknown)
    unrated = fetch_ratings(clock, WHITE, "empty")
    check("user without a rating refused", is_error(clock, WHITE) and unrated != unknown, unrated)
    invalid = fetch_ratings(clock, WHITE, "../x")
    check("invalid user name refused", is_error(clock, WHITE), invalid)
    check_equal("name still empty", clock.input_value("#n0"), "")


def check_ratings(cam, clock):
    """The rapid rating is preselected, a tap takes another one."""
    answer = fetch_ratings(clock, WHITE, "@anna_test")
    check("rapid rating preselected", "1043" in answer.splitlines()[0], answer.splitlines()[0])
    check_equal("offered ratings", answer.splitlines()[1:], ["Rapid 1043", "Blitz 880"])
    check_equal("name filled in", clock.input_value("#n0"), "anna_test")
    clock.evaluate("$('cc0').scrollIntoView({ block: 'center' })")
    screenshot(clock, "chesscom-1-settings")

    pick_rating(clock, WHITE, "Blitz")
    answer = clock.evaluate(OUTPUT, WHITE)
    check("blitz rating chosen", "880" in answer.splitlines()[0], answer.splitlines()[0])
    clock.wait_for_timeout(300)
    player = cam.evaluate("store.get('players').anna_test")
    check_equal("rating stored on the camera phone", (player["elo"], player["cc"]["kind"]), (880, "Blitz"))
    pick_rating(clock, WHITE, "Rapid")


def start_rated_game(clock):
    """Give both players a name and start a game with their ratings."""
    clock.fill("#n0", "Anna")
    clock.fill("#n1", "Ben")
    answer = fetch_ratings(clock, BLACK, "blitzonly")
    check("user with a blitz rating only", "1210" in answer and not is_error(clock, BLACK), answer)
    check_equal("own name kept", clock.input_value("#n1"), "Ben")
    clock.tap("#form .primary")
    clock.wait_for_function("st.players[0].elo === 1043 && st.players[1].elo === 1210", timeout=5_000)
    clock.wait_for_timeout(300)
    labels = clock.evaluate(
        "[1, 0].map((side) => document.querySelector(`#s${side} .meta span`).textContent)"
    )
    check_equal("names and ratings on the clock", labels, ["Ben · 1210", "Anna · 1043"])
    screenshot(clock, "chesscom-2-clock")


def play_rated_game(cam, clock):
    """Anna beats the higher rated Ben after four half-moves."""
    tap_side(clock, BLACK)
    clock.wait_for_timeout(900)
    for ply in range(1, 5):
        play(cam, clock, ply)
    # Without the photo of the empty board the camera is right about Nc6, but not sure
    check_equal("moves", moves(cam, mark_unsure=False), FRAME_MOVES[:4])
    clock.evaluate("send({ t: 'over', result: '1-0' })")
    clock.wait_for_function("st.rating", timeout=8_000)
    check_equal(
        "new ratings",
        clock.evaluate("st.rating"),
        [{"name": "Anna", "from": 1043, "to": 1057}, {"name": "Ben", "from": 1210, "to": 1196}],
    )
    clock.evaluate("send({ t: 'games' })")
    clock.wait_for_timeout(500)
    ranking = clock.evaluate(
        "[...document.querySelectorAll('.rv-elo p')]"
        ".map((row) => [...row.children].map((cell) => cell.textContent))"
    )
    names_and_ratings = [(name, rating) for name, _, rating in ranking]
    check_equal("ranking", names_and_ratings, [("Ben", "1196"), ("Anna", "1057")])
    check("ranking names the source", "chess.com Rapid 1043" in ranking[1][1], ranking[1][1])
    screenshot(clock, "chesscom-3-ranking")


def test(session):
    cam, clock = start_game(session)
    clock.tap("#settings")
    check_errors(clock)
    check_ratings(cam, clock)
    start_rated_game(clock)
    play_rated_game(cam, clock)


if __name__ == "__main__":
    # The camera page logs the 404 answers for unknown users
    run(test, expected_errors=("status of 404",))
