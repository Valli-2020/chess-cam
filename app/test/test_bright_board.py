"""Finding a small and overexposed board without any help from the player.

On a dark table the automatic exposure of a camera makes the board far too bright. The app then has to lower
the brightness by itself, until the player takes over with the slider.
"""

import base64
import io

from PIL import Image

from common import TEST_DIR, check, check_equal, run, screenshot, show, tap_remote, wait_for_alignment

BRIGHTNESS = "advanced.exposureCompensation ?? 0"
SLIDER = "+document.querySelector('[data-k=ev] input').value"


def small_board():
    """The starting position on a dark table, in the upper half of the picture and not in its middle."""
    board = Image.open(TEST_DIR / "frames" / "start.jpg").convert("RGB")
    picture = Image.new("RGB", (960, 1280), (22, 22, 24))
    picture.paste(board.resize((432, 576), Image.LANCZOS), (250, 60))
    buffer = io.BytesIO()
    picture.save(buffer, "JPEG", quality=95)
    return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()


def move_slider(clock, value):
    clock.evaluate(
        """value => {
          const slider = document.querySelector('[data-k=ev] input');
          slider.value = value;
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }""",
        value,
    )


def check_overexposed_board(cam, clock):
    """The board is found and its picture is not blown out any more."""
    wait_for_alignment(clock)
    brightness = cam.evaluate(BRIGHTNESS)
    check("overexposed: found with a lower brightness", brightness < 0, brightness)
    check("overexposed: starting position recognized", cam.evaluate("cand.info.ok"))
    check_equal("overexposed: the slider shows the brightness", clock.evaluate(SLIDER), brightness)
    corners = cam.evaluate("cand.corners.map((c) => toPx(c, W, H, cand.view))")
    blown = cam.evaluate("corners => blownShare(cand.img, W, H, corners)", corners)
    check("overexposed: board not blown out", blown <= 0.04, f"{blown:.3f}")
    clock.wait_for_timeout(500)  # the outlines come with the next picture
    screenshot(clock, "bright-1-found")


def check_slider(cam, clock):
    """The player decides, and the outlines are calculated again for the new brightness."""
    before = cam.evaluate("alignRun")
    move_slider(clock, -1.5)
    clock.wait_for_function("st.cam.mode === 'busy'", timeout=8_000)
    wait_for_alignment(clock)
    check("slider: aligned again", cam.evaluate("alignRun") > before)
    check_equal("slider: brightness kept", cam.evaluate(BRIGHTNESS), -1.5)

    move_slider(clock, 0)
    clock.wait_for_timeout(4_000)
    check_equal("slider: not changed by the app", cam.evaluate(BRIGHTNESS), 0)

    # While the outlines are being calculated, a change must not get lost. A slow phone needs a few seconds.
    cam.evaluate("""() => {
        window.post = visionWorker.postMessage.bind(visionWorker);
        window.calculating = false;
        visionWorker.postMessage = (message) => {
          calculating ||= message.t === 'calibrate';
          setTimeout(() => post(message), message.t === 'calibrate' ? 2_500 : 0);
        };
    }""")
    move_slider(clock, 0.5)
    cam.wait_for_function("calculating", timeout=8_000)
    cam.evaluate("messageHandlers.set({ k: 'ae' })")
    clock.wait_for_function("st.cam.mode === 'check' && st.cam.ev.val < 0", timeout=30_000)
    check("automatic again: brightness lowered", cam.evaluate("autoBrightness"))
    cam.evaluate("() => { visionWorker.postMessage = post; }")


def check_failed_calculation(cam, clock):
    """If the outlines cannot be calculated for the board that was found, the search goes on."""
    cam.evaluate("""() => {
        const post = visionWorker.postMessage.bind(visionWorker);
        window.calculations = 0;
        visionWorker.postMessage = (message) => {
          const fails = message.t === 'calibrate' && ++calculations === 1;
          post(fails ? { ...message, corners: null } : message);
        };
    }""")
    tap_remote(clock, "edit")
    clock.wait_for_function("st.cam.mode === 'align'", timeout=8_000)
    tap_remote(clock, "find")
    cam.wait_for_function("calculations > 1 && mode === 'check'", timeout=40_000)
    check("failed calculation: the search went on", cam.evaluate("cand.info.ok && auto === 'found'"))


def check_normal_light(cam, clock):
    """A picture that is fine keeps the normal brightness."""
    cam.evaluate("fakeCamera.light = 0")
    tap_remote(clock, "ae")
    clock.wait_for_timeout(1_500)
    wait_for_alignment(clock)
    check_equal("normal light: brightness not lowered", cam.evaluate(BRIGHTNESS), 0)


def test(session):
    cam = session.open_camera("start")
    cam.evaluate("fakeCamera.light = 2")
    show(cam, small_board())
    clock = session.open_clock()
    check_overexposed_board(cam, clock)
    check_slider(cam, clock)
    check_normal_light(cam, clock)
    check_failed_calculation(cam, clock)


if __name__ == "__main__":
    run(test)
