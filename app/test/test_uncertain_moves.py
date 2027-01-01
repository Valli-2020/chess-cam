"""Uncertain moves: the camera checks them again, and the players can confirm or correct them."""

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
    show,
    start_game,
    tap_side,
)

GREEN = "rgb(124, 196, 127)"

# Makes the next window.doubts results of the recognition uncertain and counts the looks at a move
DOUBTS = """
() => {
  const receive = visionWorker.onmessage;
  const post = visionWorker.postMessage.bind(visionWorker);
  const pushes = new Set();
  window.doubts = 0;
  window.looks = 0;
  visionWorker.postMessage = (m) => {
    if (m.t === 'push') {
      pushes.add(m.id);
    }
    post(m);
  };
  visionWorker.onmessage = (event) => {
    const result = event.data.ok;
    if (pushes.has(event.data.id) && result) {
      looks++;
      if (doubts-- > 0) {
        result.moves.at(-1).sure = false;
      }
    }
    receive.call(visionWorker, event);
  };
}
"""
# Hands the camera page three results: move 6 is uncertain and the last one, then move 7 follows, then 6 is sure
KEPT_CANDIDATES = """
() => {
  const list = game.moves.map((move) => ({ ...move, sure: true }));
  const apply = (count, alts) => {
    applyResult({ moves: list.slice(0, count), fen: game.fen, alts, bad: null });
    return game.alts[6];
  };
  list[5].sure = false;
  apply(6, ['a6', 'h6']);
  const uncertain = apply(7, ['Bxc6']);
  list[5].sure = true;
  return [uncertain, apply(7, ['Bxc6'])];
}
"""
NOTICE = "$('msg').hidden ? '' : $('msg').textContent"
CONFIRM = ".rv-check .yes"


def doubt(cam, count):
    """The next `count` looks are uncertain."""
    cam.evaluate("count => { doubts = count; looks = 0; }", count)


def press_and_wait_for_check(cam, clock, ply):
    """Play a half-move and return while the camera is still checking it again."""
    show(cam, ply)
    cam.wait_for_timeout(300)
    tap_side(clock, WHITE if ply % 2 else BLACK)
    clock.wait_for_function("ply => st.checking === ply", arg=ply, timeout=15_000)


def check_button_on_the_clock(cam, clock):
    """An uncertain move can be confirmed next to the notice, and the clock keeps running."""
    check("no button without a question", clock.locator("#yes").is_hidden())
    doubt(cam, 99)
    play(cam, clock, 2)
    check_equal("five looks at most", cam.evaluate("looks"), 5)
    check_equal("the move stays uncertain", moves(cam), [FRAME_MOVES[0], FRAME_MOVES[1] + "?"])
    notice = clock.locator("#msg").bounding_box()
    button = clock.locator("#yes").bounding_box()
    check("the button is next to the notice", abs(notice["y"] - button["y"]) < 1 and button["x"] > notice["x"])
    check("both fit on the screen", button["x"] + button["width"] <= clock.evaluate("innerWidth"))
    screenshot(clock, "uncertain-clock")
    clock.tap("#yes")
    clock.wait_for_function("st.moves[1].sure", timeout=10_000)
    check_equal("the move is confirmed", moves(cam), FRAME_MOVES[:2])
    check_equal("no question is left", clock.evaluate(NOTICE), "")
    check("the button is gone", clock.locator("#yes").is_hidden())
    check("the clock is still running", clock.evaluate("running && !rv.opened"))


def close_game(clock):
    """Close the game view and let the clock run again, opening the view has paused it."""
    clock.evaluate("document.querySelector('.rv [data-a=close]').click()")
    clock.tap("#pause")


def check_repeated_looks(cam, clock):
    """The checks end as soon as the camera is sure."""
    doubt(cam, 2)
    press_and_wait_for_check(cam, clock, 1)
    check_equal("the move is already shown during the check", clock.evaluate("st.moves[0].san"), FRAME_MOVES[0])
    check_equal("notice during the check", clock.evaluate(NOTICE), f"Checking {FRAME_MOVES[0]} again…")
    clock.wait_for_function("!st.checking", timeout=15_000)
    check_equal("the third look was sure", cam.evaluate("looks"), 3)
    check_equal("the move is not uncertain any more", moves(cam), FRAME_MOVES[:1])
    check_equal("no question is left", clock.evaluate(NOTICE), "")


def check_buttons_in_the_game(cam, clock):
    """A move that stays uncertain can be confirmed next to "Fix move", and the likely move is green."""
    doubt(cam, 99)
    play(cam, clock, 3)
    clock.tap("#msg")
    clock.wait_for_selector(CONFIRM)
    fix = clock.locator(".rv-check [data-a=fix]").bounding_box()
    confirm = clock.locator(CONFIRM).bounding_box()
    check("both buttons are next to each other", abs(fix["y"] - confirm["y"]) < 1 and confirm["x"] > fix["x"])
    green = clock.evaluate(
        """green => [...document.querySelectorAll('.rv-fix button')]
          .map((button, i) => [i, button.textContent, getComputedStyle(button).backgroundColor])
          .filter((button) => button[2] === green).map((button) => button.slice(0, 2))""",
        GREEN,
    )
    check_equal("only the most likely move is green, and it comes first", green, [[0, FRAME_MOVES[2]]])
    screenshot(clock, "uncertain")
    clock.tap(CONFIRM)
    clock.wait_for_function("st.moves[2].sure", timeout=10_000)
    check("the button disappears after confirming", clock.locator(CONFIRM).is_hidden())
    check("the list is closed", clock.locator(".rv-fix").is_hidden())
    check_equal("the move is confirmed", moves(cam), FRAME_MOVES[:3])
    close_game(clock)
    check_equal("no question is left", clock.evaluate(NOTICE), "")


def check_confirming_during_the_check(cam, clock):
    """The players do not have to wait for the end of the checks."""
    doubt(cam, 99)
    press_and_wait_for_check(cam, clock, 4)
    clock.tap("#yes")
    clock.wait_for_function("st.moves[3].sure && !st.checking", timeout=10_000)
    check("confirming ends the checks", cam.evaluate("looks") < 5, cam.evaluate("looks"))
    cam.wait_for_timeout(1_500)
    check_equal("the move stays confirmed", moves(cam), FRAME_MOVES[:4])


def check_next_move_during_the_check(cam, clock):
    """Pictures of the next move are not used for the uncertain one, and the game can go on at any time."""
    doubt(cam, 99)
    press_and_wait_for_check(cam, clock, 5)
    show(cam, 6)
    clock.wait_for_function("!st.checking", timeout=15_000)
    check("pictures of the next move are left out", cam.evaluate("looks") <= 3, cam.evaluate("looks"))
    check_equal("the uncertain move has not changed", moves(cam, mark_unsure=False), FRAME_MOVES[:5])
    play(cam, clock, 6)

    press_and_wait_for_check(cam, clock, 7)
    doubt(cam, 0)
    play(cam, clock, 8)
    check_equal("moves played during the checks are right", moves(cam, mark_unsure=False), FRAME_MOVES[:8])


def test(session):
    cam, clock = start_game(session)
    cam.evaluate(DOUBTS)
    tap_side(clock, BLACK)  # starts the game
    clock.wait_for_timeout(1_200)
    check_repeated_looks(cam, clock)
    check_button_on_the_clock(cam, clock)
    check_buttons_in_the_game(cam, clock)
    check_confirming_during_the_check(cam, clock)
    check_next_move_during_the_check(cam, clock)
    check_equal(
        "the candidates are kept as long as a move is uncertain",
        cam.evaluate(KEPT_CANDIDATES),
        [["a6", "h6"], None],
    )


run(test)
