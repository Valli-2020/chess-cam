"""Aligning the camera when there are no pieces on the board.

An empty board must never pass as the starting position, even if a lamp makes one side of it brighter.
And it does not matter whether the board is cleared before or after tapping the button for its picture.
"""

import base64
import io

from PIL import Image, ImageChops

from common import (
    TEST_DIR,
    accept_alignment,
    check,
    check_equal,
    run,
    screenshot,
    show,
    tap_remote,
    wait_for_alignment,
)

MODE = "st.cam.mode"
MESSAGE = "document.querySelector('.rm-txt').textContent"


def load(name):
    return Image.open(TEST_DIR / "frames" / f"{name}.jpg").convert("RGB")


def data_url(image):
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=95)
    return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()


def lamp_from_the_side(image):
    """The same picture, much brighter on the right than on the left."""
    ramp = Image.linear_gradient("L").rotate(90).resize(image.size)
    light = ramp.point(lambda value: 110 + value * 145 // 255)
    return ImageChops.multiply(image, Image.merge("RGB", (light, light, light)))


def half_cleared():
    """The pieces are gone on the left half only."""
    image = load("start")
    width, height = image.size
    image.paste(load("empty").crop((0, 0, width // 2, height)), (0, 0))
    return image


def wait_for_message(clock, text):
    clock.wait_for_function(f"text => {MESSAGE}.includes(text)", arg=text, timeout=20_000)


def check_empty_board_at_start(cam, clock):
    """Nothing is aligned until the pieces are there, then it goes on without a tap."""
    wait_for_message(clock, "looks empty")
    clock.wait_for_timeout(3_000)
    check_equal("empty board: not taken for the starting position", clock.evaluate(MODE), "align")
    check("empty board: no corners suggested", clock.evaluate("!st.cam.corners"))
    screenshot(clock, "empty-1-no-pieces")
    show(cam, "start")
    wait_for_alignment(clock)
    check("pieces set up: board found", cam.evaluate("cand.info.ok"))


def check_clearing_before_the_tap(cam, clock):
    """Taking the pieces off while the outlines are shown leads to the picture of the empty board."""
    clock.wait_for_timeout(700)
    show(cam, data_url(half_cleared()))
    clock.wait_for_timeout(2_500)
    check_equal("half cleared: alignment is kept", clock.evaluate(MODE), "check")
    show(cam, "empty")
    clock.wait_for_function(f"{MODE} === 'empty'", timeout=9_000)
    check("cleared: app asks for the picture", "Take all pieces off" in clock.evaluate(MESSAGE))


def check_picture(cam, clock):
    """Pieces and a moved phone are refused, the empty board is accepted."""
    show(cam, data_url(half_cleared()))
    clock.wait_for_timeout(500)
    tap_remote(clock, "shoot")
    wait_for_message(clock, "still seem to be pieces")
    check_equal("some pieces left: picture refused", clock.evaluate(MODE), "empty")

    empty = load("empty")
    show(cam, data_url(ImageChops.offset(empty, empty.width // 25, 0)))
    clock.wait_for_timeout(500)
    tap_remote(clock, "shoot")
    wait_for_message(clock, "has moved")
    check_equal("phone moved: picture refused", clock.evaluate(MODE), "empty")
    screenshot(clock, "empty-2-moved")

    show(cam, "empty")
    clock.wait_for_timeout(500)
    tap_remote(clock, "shoot")
    clock.wait_for_function(f"{MODE} === 'refill'", timeout=9_000)
    show(cam, "start2")
    clock.wait_for_timeout(600)
    accept_alignment(clock)
    check("picture of the empty board is used", cam.evaluate("!!act.empty"))


def check_corners_by_hand(cam, clock):
    """On an empty board there is a warning, and it goes on by itself once the pieces are there."""
    clock.tap("#cam")
    clock.wait_for_timeout(500)
    tap_remote(clock, "edit")
    show(cam, data_url(lamp_from_the_side(load("empty"))))
    wait_for_message(clock, "looks empty")
    cam.evaluate("corners = act.corners.map((corner) => corner.slice()); messageHandlers.hand()")
    clock.wait_for_function("st.cam.corners && st.cam.auto === 'off'", timeout=5_000)
    tap_remote(clock, "apply")
    clock.wait_for_function(f"{MODE} === 'check'", timeout=9_000)
    wait_for_message(clock, "looks empty")
    check("corners by hand: warning on an empty board", clock.evaluate("!st.cam.info.ok"))
    show(cam, "start")
    clock.wait_for_function("st.cam.info && st.cam.info.ok", timeout=9_000)
    check_equal("corners by hand: kept when the pieces are there", cam.evaluate("auto"), "off")


def test(session):
    cam = session.open_camera(data_url(lamp_from_the_side(load("empty"))))
    clock = session.open_clock()
    check_empty_board_at_start(cam, clock)
    check_clearing_before_the_tap(cam, clock)
    check_picture(cam, clock)
    check_corners_by_hand(cam, clock)


if __name__ == "__main__":
    run(test)
