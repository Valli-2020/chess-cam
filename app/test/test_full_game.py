"""A complete game with a realistic set-up, played on a simulated 3D board.

sim.html renders the "Opera Game" (Morphy, Paris 1858, 33 half-moves) from two points of view. The
test aligns the camera by hand and automatically, moves the camera in the middle of the game and
corrects an earlier move. Needs three.js in three/ (setup.sh downloads it) and a second web server for
the simulation:
    python3 -m http.server 8099 --bind 127.0.0.1 --directory app
"""

import math
import time

from common import (
    BASE_URL,
    BLACK,
    CLOCK_URL,
    accept_alignment,
    check,
    check_equal,
    moves,
    play,
    run,
    screenshot,
    show,
    tap_remote,
    tap_side,
    wait_for_alignment,
)

SIM_URL = "http://localhost:8099/test/sim.html"
SOFTWARE_GL = ("--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader")
MOVE_CAMERA_AFTER = 14  # half-moves


def render_game(session):
    """Render the game from both camera positions; returns two dicts with corners, pictures and moves."""
    sim = session.open_page("simulation", 1280, 720)
    sim.goto(SIM_URL)
    sim.wait_for_function("window.ready", timeout=60_000)
    # Arguments: elevation and azimuth of the camera in degrees, distance factor
    views = [
        sim.evaluate(
            "([elevation, azimuth, distance]) => frames_('opera', elevation, azimuth, distance)", view
        )
        for view in ((58, 0, 1.7), (52, -70, 1.4))
    ]
    sim.close()
    return [{"corners": view["P"], "pictures": view["o"], "moves": view["m"]} for view in views]


def corner_error(found, expected):
    """Largest distance of a found corner from the nearest real one, as a fraction of the picture size."""
    return max(min(math.dist(corner, real) for real in expected) for corner in found)


def check_qr_code(cam):
    """The camera phone shows a QR code until a second device is connected."""
    cam.evaluate("urls = ['http://192.168.43.1:8088/?k=abc123xyz']; getUrls = () => {}; ui()")
    cam.wait_for_timeout(1_500)
    check("QR code on the camera phone", cam.locator("#qr .code svg").is_visible())
    screenshot(cam, "full-1-qr-code")


def check_wrong_key(clock):
    """A device with a wrong key gets neither the game nor a picture."""
    clock.wait_for_timeout(1_500)
    check_equal("wrong key: connection refused", clock.evaluate("peers"), -2)
    check("wrong key: clock asks for the code", clock.evaluate("$('pair').open"))
    status = clock.evaluate("fetch('/api/frame?role=clock&k=wrong').then((response) => response.status)")
    check_equal("wrong key: no live picture", status, 403)


def align_automatically(cam, clock, corners):
    """The camera finds the board on its own as soon as the clock is connected."""
    started = time.monotonic()
    clock.goto(CLOCK_URL)
    clock.wait_for_function("rm.opened", timeout=8_000)
    wait_for_alignment(clock)
    seconds = time.monotonic() - started
    info = cam.evaluate("cand.info")
    check("board found on its own", info["ok"], f"{seconds:.1f} s")
    check("viewing angle", abs(info["elev"] - 58) < 3, f"{info['elev']:.0f} degrees, really 58")
    check_corners(cam, "corners found", corners)
    clock.wait_for_timeout(900)
    screenshot(clock, "full-2-aligned")
    screenshot(cam, "full-3-camera")


def check_corners(cam, name, corners):
    """Compare the corners of the current alignment with the real ones."""
    error = corner_error(cam.evaluate("cand.corners"), corners)
    check(name, error < 0.01, f"off by {error:.2%} of the picture")


def align_by_hand(cam, clock, corners):
    """Zoom, exposure, focus and dragging a corner on the second device."""
    clock.tap('[data-z="0.5"]')
    clock.wait_for_timeout(1_500)
    zoomed_out = cam.evaluate("[view.z, hw, mode]")
    check_equal("wide angle: view, zoom of the lens and mode", zoomed_out, [0.5, 0.5, "align"])
    screenshot(clock, "full-4-wide-angle")

    clock.tap('[data-z="1.5"]')
    clock.wait_for_timeout(1_500)
    check_equal("zoomed in: view and zoom of the lens", cam.evaluate("[view.z, hw]"), [1.5, 1])
    screenshot(clock, "full-5-zoomed-in")

    clock.evaluate("""
        const slider = document.querySelector('[data-k=ev] input');
        slider.value = 1;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        """)
    clock.wait_for_timeout(400)
    tap_remote(clock, "af")
    clock.wait_for_timeout(300)
    settings = cam.evaluate("fakeCamera.constraints.at(-1)")
    check_equal("exposure set with the slider", settings.get("exposureCompensation"), 1)
    check_equal("focus set to automatic", settings.get("focusMode"), "continuous")

    drag_corner(cam, clock)
    tap_remote(clock, "apply")
    clock.wait_for_function("st.cam.mode === 'check'", timeout=20_000)
    check_corners(cam, "corners snap back to the board", corners)


def drag_corner(cam, clock):
    """Drag the first corner a little to the right and up."""
    canvas = clock.locator(".rm-stage canvas").bounding_box()
    before = clock.evaluate("st.cam.corners")
    view = cam.evaluate("view")
    x = canvas["x"] + ((before[0][0] - view["cx"]) * view["z"] + 0.5) * canvas["width"]
    y = canvas["y"] + ((before[0][1] - view["cy"]) * view["z"] + 0.5) * canvas["height"]
    clock.mouse.move(x, y)
    clock.mouse.down()
    clock.mouse.move(x + 9, y - 7, steps=3)
    clock.wait_for_timeout(200)
    screenshot(clock, "full-6-drag")
    clock.mouse.up()
    clock.wait_for_timeout(500)
    after = cam.evaluate("corners")
    expected = (9 / canvas["width"] / view["z"], -7 / canvas["height"] / view["z"])
    shift = (after[0][0] - before[0][0], after[0][1] - before[0][1])
    check(
        "dragged corner follows the finger",
        math.dist(shift, expected) < 0.002,
        f"{shift[0]:.3f}, {shift[1]:.3f}",
    )
    check_equal("other corners stay", after[1:], before[1:])


def move_camera(cam, clock, picture):
    """Put the camera somewhere else during the game and align it again with the current position."""
    clock.tap("#cam")
    clock.wait_for_timeout(1_500)
    screenshot(clock, "full-8-live-view")
    show(cam, picture)
    tap_remote(clock, "edit")
    clock.wait_for_function("st.cam.mode === 'check'", timeout=30_000)
    clock.wait_for_timeout(700)
    info = cam.evaluate("cand.info")
    check("camera moved: board found again", info["ok"], f"{info['elev']:.0f} degrees, really 52")
    screenshot(clock, "full-9-aligned-again")
    accept_alignment(clock)
    clock.wait_for_timeout(1_800)
    clock.tap("#pause")


def correct_move(cam, clock, ply, san):
    """Correct an earlier move; the camera then judges all later pictures again, which takes a while."""
    clock.evaluate("([ply, san]) => send({ t: 'fix', ply, san })", [ply, san])
    clock.wait_for_function("([ply, san]) => st.moves[ply - 1].san === san", arg=[ply, san], timeout=40_000)
    clock.wait_for_timeout(500)
    return moves(cam, mark_unsure=False)


def cancel_alignment(clock):
    """Start a new alignment during the game and cancel it: the old one stays in use."""
    clock.tap("#cam")
    clock.wait_for_timeout(500)
    tap_remote(clock, "edit")
    clock.wait_for_timeout(300)
    tap_remote(clock, "close")
    clock.wait_for_function("st.ready", timeout=8_000)
    check("alignment cancelled", not clock.evaluate("rm.opened"))
    clock.wait_for_timeout(1_200)
    clock.tap("#pause")


def test(session):
    first_view, second_view = render_game(session)
    game = first_view["moves"]
    check_equal("half-moves in the simulated game", len(game), 33)

    cam = session.open_camera(first_view["pictures"][0])
    check_qr_code(cam)
    clock = session.open_clock(url=f"{BASE_URL}/?k=wrong")
    check_wrong_key(clock)
    align_automatically(cam, clock, first_view["corners"])
    align_by_hand(cam, clock, first_view["corners"])
    accept_alignment(clock)
    clock.wait_for_timeout(300)
    screenshot(clock, "full-7-clock")

    tap_side(clock, BLACK)
    clock.wait_for_timeout(700)
    for ply in range(1, MOVE_CAMERA_AFTER + 1):
        play(cam, clock, ply, first_view["pictures"][ply], hand=True)
    check_equal("moves before the camera is moved", moves(cam), game[:MOVE_CAMERA_AFTER])
    cam.wait_for_timeout(8_500)
    check("screen of the camera phone goes dark", cam.evaluate("dark"))

    move_camera(cam, clock, second_view["pictures"][MOVE_CAMERA_AFTER])
    for ply in range(MOVE_CAMERA_AFTER + 1, 25):
        play(cam, clock, ply, second_view["pictures"][ply], hand=True)
    check_equal("moves after the camera was moved", moves(cam), game[:24])

    corrected = correct_move(cam, clock, 14, "Qd7")
    check_equal("wrong correction: move replaced", corrected[:14], [*game[:13], "Qd7"])
    check_equal("wrong correction: number of moves unchanged", len(corrected), 24)
    check_equal("correction undone", correct_move(cam, clock, 14, "Qe7"), game[:24])

    cancel_alignment(clock)
    for ply in range(25, 34):
        play(cam, clock, ply, second_view["pictures"][ply], hand=True)
    recognized = moves(cam, mark_unsure=False)
    right = sum(seen == played for seen, played in zip(recognized, game))
    check("all 33 moves recognized", recognized == game, f"{right} of 33 right")
    check_equal(
        "result, reason and warning",
        cam.evaluate("[game.result, game.why, game.warn]"),
        ["1-0", "Checkmate", ""],
    )

    clock.evaluate("send({ t: 'games' })")
    clock.wait_for_timeout(600)
    check_equal("past games", clock.evaluate("document.querySelectorAll('.rv-games > button').length"), 1)


if __name__ == "__main__":
    run(test, SOFTWARE_GL, expected_errors=("status of 403",))
