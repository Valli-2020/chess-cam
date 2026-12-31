"""A game against the bot: its move cards, a wrongly executed bot move, rating and analysis.

The bot's replies are replaced by the moves of the game in frames/. At the end the real bot opens
a few games with White at different strengths.
"""

import time

from common import (
    BLACK,
    FRAME_MOVES,
    WHITE,
    check,
    check_equal,
    clock_state,
    moves,
    run,
    screenshot,
    show,
    start_game,
    tap_side,
)

BOT_ELO = 800
STRENGTHS = (400, 1000, 1300, 1500, 2500)

# Black's moves of the game in frames/ by the number of half-moves played before
SCRIPTED_BOT = """
(() => {
  const replies = { 1: 'e7e5', 3: 'b8c6', 5: 'a7a6', 7: 'd7c6', 9: 'c8g4', 11: 'd8d7', 13: 'e8c8' };
  window.realWeakPick = weakPick;
  weakPick = (lines) => {
    window.lineCount = lines.length;
    return replies[game.moves.length];
  };
})()
"""
CARD_TITLE = "document.querySelector('.bp h3').textContent"
CARD_STEPS = "[...document.querySelectorAll('.bp ol li span')].map((step) => step.textContent)"


def choose_bot(clock, bot_side, elo):
    """Pick the bot as opponent in the settings and start a new game."""
    clock.tap("#settings")
    clock.select_option("#foe", str(bot_side))
    clock.evaluate("elo => { $('elo').value = elo; $('elo').oninput(); }", elo)


def confirm_settings(clock, elo):
    """Apply the settings and wait until the camera has started the new game."""
    clock.tap("#form .primary")
    clock.wait_for_function("elo => st.bot && st.bot.elo === elo && !st.moves.length", arg=elo, timeout=5_000)


def play_human_move(cam, clock, ply):
    """Play a White move and return the seconds until the bot's card with its reply is on the screen."""
    show(cam, ply)
    cam.wait_for_timeout(250)
    started = time.monotonic()
    tap_side(clock, WHITE)
    clock.wait_for_function("bp.opened", timeout=20_000)
    return time.monotonic() - started


def tap_done(clock):
    """Tell the clock that the bot's move has been made on the board."""
    clock.evaluate("document.querySelector('.bp .pri').click()")


def check_card(clock, ply):
    """The card names the bot's move and describes how to execute it, captures and castling included."""
    san = FRAME_MOVES[ply - 1]
    title = clock.evaluate(CARD_TITLE)
    steps = clock.evaluate(CARD_STEPS)
    step_count = 2 if "x" in san or san.startswith("O-O") else 1
    check(f"card for {san}", title == f"Bot ({BOT_ELO}) plays {san}", title)
    check(f"steps for {san}", len(steps) == step_count, " / ".join(steps))


def execute_wrongly(cam, clock):
    """Make another move than the bot wanted, see the alert and put the pieces back."""
    show(cam, "illegal")
    clock.wait_for_timeout(300)
    tap_done(clock)
    clock.wait_for_function("$('ill').open", timeout=15_000)
    wanted, seen = clock.evaluate("[$('ill-m').textContent, $('ill-w').textContent]")
    check("wrong bot move: alert says what the bot wanted", "e5" in wanted, wanted)
    check("wrong bot move: alert says what is on the board", "a8" in seen and "b5" in seen, seen)
    check("wrong bot move: clock stopped", not clock_state(clock)["running"])
    screenshot(clock, "bot-3-wrong-move")

    show(cam, "undone")
    clock.tap("#ill-u")
    clock.wait_for_function("bp.opened", timeout=9_000)
    check_equal("card is back after undoing", moves(cam), ["e4"])
    check_equal(
        "still the bot's turn", clock_state(clock), {"active": BLACK, "moves": [1, 0], "running": False}
    )


def play_scripted_game(cam, clock):
    """Play the game in frames/ with the human as White."""
    cam.evaluate(SCRIPTED_BOT)
    clock.wait_for_timeout(1_200)
    tap_side(clock, BLACK)
    clock.wait_for_timeout(1_000)

    seconds = [play_human_move(cam, clock, 1)]
    clock.wait_for_timeout(300)
    check_card(clock, 2)
    check("no clock runs while the bot waits for its move", not clock_state(clock)["running"])
    screenshot(clock, "bot-2-card")
    execute_wrongly(cam, clock)

    for ply in range(2, 15):
        if ply % 2:
            seconds.append(play_human_move(cam, clock, ply))
            clock.wait_for_timeout(200)
            check_card(clock, ply + 1)
            if ply in (7, 13):
                screenshot(clock, f"bot-4-card-{ply + 1}")
        else:
            show(cam, ply)
            clock.wait_for_timeout(300)
            tap_done(clock)
            clock.wait_for_function(
                "ply => st.moves.length >= ply && st.moves[ply - 1].sure", arg=ply, timeout=20_000
            )
    check_equal("all 14 moves recognized", moves(cam), FRAME_MOVES)
    check_equal("human to move", clock_state(clock), {"active": WHITE, "moves": [7, 7], "running": True})
    check("no reply took longer than 15 seconds", max(seconds) < 15, f"slowest {max(seconds):.1f} s")
    check_equal("candidate moves for the weak bot", cam.evaluate("lineCount"), 14)


def check_unsure_question(clock):
    """If the human's move was not recognized safely, the clock asks before the bot replies."""
    clock.evaluate("""
        st.moves.at(-1).sure = false;
        active = 1;
        moves = [8, 7];
        running = false;
        st.moves = st.moves.concat([{ san: 'd4', sure: false }]);
        bp.hide();
        botStep();
        """)
    clock.wait_for_timeout(300)
    steps = clock.evaluate(CARD_STEPS)
    check("unsure move: clock asks", clock.evaluate("bp.opened") and "d4" in steps[0], steps)
    screenshot(clock, "bot-5-unsure")
    clock.evaluate("active = 0; moves = [7, 7]; bp.hide()")


def end_game(cam, clock):
    """White wins: check the rating, the analysis and the PGN, then the list of past games."""
    clock.evaluate("send({ t: 'over', result: '1-0' })")
    cam.wait_for_function("Object.keys(game.analysis).length >= 15", timeout=60_000)
    clock.wait_for_timeout(800)
    clock.tap("#game")
    clock.wait_for_timeout(500)
    screenshot(clock, "bot-6-review")

    check_equal(
        "Anna's new rating", clock.evaluate("st.rating"), [{"name": "Anna", "from": 1000, "to": 1010}, None]
    )
    rating = clock.evaluate("document.querySelector('.rv-perf').innerText")
    check("review shows the rating", "Anna" in rating and "1010" in rating, rating)
    pgn = clock.evaluate("pgn(st)")
    tags = ('[White "Anna"]', '[Black "Bot"]', '[WhiteElo "1010"]', '[BlackElo "800"]', '[Result "1-0"]')
    check_equal("tags missing in the PGN", [tag for tag in tags if tag not in pgn], [])
    check("PGN has evaluations and clock times", "1. e4 { [%eval " in pgn and "[%clk 0:0" in pgn)

    clock.evaluate("document.querySelector('.rv [data-a=close]').click()")
    clock.evaluate("send({ t: 'games' })")
    clock.wait_for_timeout(500)
    games = clock.evaluate("document.querySelectorAll('.rv-games > button').length")
    check_equal("past games", games, 1)
    screenshot(clock, "bot-7-games")
    clock.evaluate("document.querySelector('.gl').remove()")


def open_with_white(cam, clock):
    """The real bot plays the first move at different strengths; its card can be closed and reopened."""
    cam.evaluate("weakPick = realWeakPick; 0")
    show(cam, "start2")
    legal = cam.evaluate("new Chess().moves()")
    for elo in STRENGTHS:
        choose_bot(clock, WHITE, elo)
        confirm_settings(clock, elo)
        clock.wait_for_timeout(300)
        started = time.monotonic()
        tap_side(clock, WHITE)
        clock.wait_for_function("bp.opened", timeout=20_000)
        san = clock.evaluate("st.bot.move.san")
        check(f"bot with {elo} Elo opens", san in legal, f"{san} after {time.monotonic() - started:.1f} s")
        if elo == STRENGTHS[-1]:
            screenshot(clock, "bot-8-white")
        clock.evaluate("document.querySelector('.bp .x').click()")
        clock.wait_for_timeout(200)
        closed, hint = clock.evaluate("[!bp.opened, $('msg').textContent]")
        check("closed card leaves a hint", closed and hint, hint)


def test(session):
    cam, clock = start_game(session)
    choose_bot(clock, BLACK, BOT_ELO)
    clock.fill("#n0", "Anna")
    clock.wait_for_timeout(200)
    screenshot(clock, "bot-1-settings")
    confirm_settings(clock, BOT_ELO)
    check_equal(
        "players",
        clock.evaluate("st.players"),
        [{"name": "Anna", "elo": 1000}, {"name": "Bot", "elo": BOT_ELO, "bot": True}],
    )
    play_scripted_game(cam, clock)
    check_unsure_question(clock)
    end_game(cam, clock)
    open_with_white(cam, clock)


if __name__ == "__main__":
    run(test)
