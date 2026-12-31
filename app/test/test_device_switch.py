"""Another device takes over the clock in the middle of a game, and a reload does not lose anything."""

from common import (
    BLACK,
    CLOCK_URL,
    FRAME_MOVES,
    WHITE,
    check,
    check_equal,
    clock_state,
    play,
    run,
    screenshot,
    show,
    start_game,
    tap_side,
)

STORED_GAMES = "store.get('games', []).map((game) => [game.moves.map((move) => move.san), game.result])"


def open_second_clock(session, name, width, height, touch):
    """Open the clock on a further device and wait for the game from the camera phone."""
    clock = session.open_page(name, width, height, has_touch=touch)
    clock.goto(CLOCK_URL)
    clock.wait_for_function("st && st.on", timeout=9_000)
    clock.wait_for_timeout(500)
    return clock


def take_over(session, cam, phone):
    """Close the clock after three half-moves and continue on a laptop."""
    clock_times = phone.evaluate("st.moves.map((move) => move.clk)")
    phone.close()

    laptop = open_second_clock(session, "laptop", 1366, 768, False)
    check_equal(
        "laptop takes over the game",
        clock_state(laptop),
        {"active": BLACK, "moves": [2, 1], "running": False},
    )
    check_equal("laptop takes over the clock times", laptop.evaluate("rem"), [clock_times[2], clock_times[1]])
    check("camera stays aligned", not laptop.evaluate("rm.opened"))

    laptop.click("#s1")
    laptop.wait_for_timeout(300)
    show(cam, 4)
    laptop.wait_for_timeout(300)
    laptop.click("#s1")
    laptop.wait_for_function("st.moves.length >= 4", timeout=20_000)
    check_equal("game continues", laptop.evaluate("st.moves.map((move) => move.san)"), FRAME_MOVES[:4])
    check_equal("White to move", clock_state(laptop), {"active": WHITE, "moves": [2, 2], "running": True})
    return laptop


def check_arrow_keys(session):
    """A third device in landscape opens the game at move 3 and goes back with the arrow key."""
    phone = open_second_clock(session, "phone-landscape", 844, 390, True)
    phone.evaluate("openGame(3)")
    phone.wait_for_timeout(900)
    screenshot(phone, "switch-2-landscape")
    shown = "document.querySelector('.rv-info b').textContent"
    before = phone.evaluate(shown)
    phone.keyboard.press("ArrowLeft")
    after = phone.evaluate(shown)
    check("arrow key goes to the previous move", "Nf3" in before and "e5" in after, f"{before} to {after}")


def test(session):
    cam, phone = start_game(session)
    cam.evaluate("getUrls = () => {}; urls = ['http://192.168.43.1:8088/?k=abcdefghij1234567890']; ui()")
    cam.wait_for_timeout(300)
    screenshot(cam, "switch-1-camera")
    tap_side(phone, BLACK)
    phone.wait_for_timeout(1_200)
    for ply in range(1, 4):
        play(cam, phone, ply)
    check_equal(
        "running game is stored after every move", cam.evaluate(STORED_GAMES), [[FRAME_MOVES[:3], "*"]]
    )

    laptop = take_over(session, cam, phone)
    laptop.reload()
    laptop.wait_for_function("st && st.on")
    laptop.wait_for_timeout(500)
    check_equal(
        "reload keeps the game", clock_state(laptop), {"active": WHITE, "moves": [2, 2], "running": False}
    )
    check_arrow_keys(session)

    laptop.evaluate("reset(); send({ t: 'new', cfg: setupMsg() })")
    laptop.wait_for_timeout(800)
    check_equal("new game: clock", clock_state(laptop), {"active": None, "moves": [0, 0], "running": False})
    check_equal("new game: no moves", laptop.evaluate("[st.moves.length, st.on]"), [0, False])
    check_equal("old game stays in the list", cam.evaluate("store.get('games').length"), 1)


if __name__ == "__main__":
    run(test)
