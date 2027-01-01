"""Shared parts of the end-to-end tests.

Two browser pages play the two devices: one opens cam.html (the phone with the camera), the other
one the chess clock. Both talk to the test server that server.sh starts. The camera page gets a fake
camera, and a test decides which picture it shows. A move is "played" by showing the picture of the
board after the move and tapping the clock.

The pictures in frames/ are composed from photos of a real board. They show one game, 1.jpg is the
board after the first half-move:
1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 5. O-O Bg4 6. h3 Qd7 7. d3 O-O-O
illegal.jpg shows a rook moved from a8 to b5 after 1. e4, undone.jpg the board after taking it back.
"""

import base64
import sys
import time
import traceback
from functools import lru_cache
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

BASE_URL = "http://localhost:8088"
CLOCK_URL = f"{BASE_URL}/?k=test"
CAMERA_URL = f"{BASE_URL}/cam.html"

TEST_DIR = Path(__file__).resolve().parent
SHOTS_DIR = TEST_DIR / "shots"

WHITE, BLACK = 0, 1
FRAME_MOVES = "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O Bg4 h3 Qd7 d3 O-O-O".split()

# Replaces the camera by a canvas. window.fakeCamera controls it:
#   show(dataUrl)  picture in front of the camera, resolves once it is loaded
#   hand(visible)  a hand that keeps moving above the board
#   light          how many stops the picture is too bright. The exposure set by the app then has an effect too,
#                  with null it has none
#   constraints    everything the app has set on the camera track (zoom, focus, exposure)
# Zooming out below 1x shows more table around the picture, like a wide-angle camera.
FAKE_CAMERA = """
(() => {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 1280;
  const ctx = canvas.getContext('2d');
  let picture = new Image();
  let handVisible = false;
  let zoom = 1;
  let exposure = 0;

  window.fakeCamera = {
    light: null,
    constraints: [],
    show: (dataUrl) =>
      new Promise((resolve) => {
        const image = new Image();
        image.onload = () => {
          picture = image;
          resolve();
        };
        image.src = dataUrl;
      }),
    hand: (visible) => {
      handVisible = visible;
    },
  };

  setInterval(() => {
    ctx.fillStyle = '#b0a070';
    ctx.fillRect(0, 0, 960, 1280);
    const stops = fakeCamera.light === null ? 0 : fakeCamera.light + exposure;
    ctx.filter = stops ? `brightness(${2 ** (stops / 2.2)})` : 'none';
    ctx.drawImage(picture, 480 - 480 * zoom, 640 - 640 * zoom, 960 * zoom, 1280 * zoom);
    ctx.filter = 'none';
    if (handVisible) {
      ctx.fillStyle = '#d9a27a';
      ctx.fillRect(420 + Math.random() * 50, 520 + Math.random() * 50, 540, 120);
    }
  }, 60);

  navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(15);
  MediaStreamTrack.prototype.getCapabilities = () => ({
    zoom: { min: 0.5, max: 8, step: 0.1 },
    exposureCompensation: { min: -2, max: 2, step: 0.1 },
    focusMode: ['manual', 'continuous'],
    focusDistance: { min: 0.1, max: 5, step: 0.01 },
  });
  MediaStreamTrack.prototype.applyConstraints = async (constraints) => {
    const settings = constraints.advanced[0];
    fakeCamera.constraints.push({ ...settings });
    if (settings.zoom) zoom = settings.zoom;
    exposure = settings.exposureCompensation || 0;
  };
})();
"""

_results = {"ok": 0, "failed": 0}


# ---------- Checks and the summary ----------


def check(name, condition, detail=None):
    """Print the result of one expectation and count it. `detail` is what was actually seen."""
    _results["ok" if condition else "failed"] += 1
    suffix = "" if detail is None else f"  [{detail}]"
    print(f"{'ok  ' if condition else 'FAIL'} {name}{suffix}", flush=True)
    return bool(condition)


def check_equal(name, actual, expected):
    """Like check(), with both values in the message if they differ."""
    same = actual == expected
    return check(name, same, None if same else f"expected {expected!r}, got {actual!r}")


class Session:
    """A browser whose pages report their JavaScript errors here."""

    def __init__(self, browser, expected_errors):
        self.browser = browser
        self.expected_errors = expected_errors
        self.pages = {}
        self.errors = []

    def open_page(self, name, width, height, **context_options):
        """Open an empty page in its own context, so that no two pages share their local storage."""
        context = self.browser.new_context(viewport={"width": width, "height": height}, **context_options)
        page = context.new_page()
        page.on("pageerror", lambda error: self._add_error(name, f"exception: {error}"))
        page.on("console", lambda message: message.type == "error" and self._add_error(name, message.text))
        self.pages[name] = page
        return page

    def _add_error(self, page_name, text):
        if not any(expected in text for expected in self.expected_errors):
            self.errors.append(f"{page_name}: {text[:300]}")

    def open_camera(self, picture="start"):
        """Open the camera page with the fake camera looking at a picture."""
        cam = self.open_page("camera", 412, 860, device_scale_factor=2)
        cam.add_init_script(FAKE_CAMERA)
        cam.goto(CAMERA_URL)
        show(cam, picture)
        return cam

    def open_clock(self, name="clock", url=None):
        """Open the clock on a phone with a touch screen, by default with the right key."""
        clock = self.open_page(name, 390, 760, device_scale_factor=2, has_touch=True, is_mobile=True)
        clock.goto(url or CLOCK_URL)
        return clock


def run(test, browser_args=(), expected_errors=()):
    """Run test(session), print a summary and exit with status 1 if anything went wrong.

    Errors in the browser console count as failures unless they contain one of `expected_errors`.
    """
    started = time.monotonic()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            args=["--autoplay-policy=no-user-gesture-required", *browser_args]
        )
        session = Session(browser, expected_errors)
        try:
            test(session)
        except Exception as error:
            traceback.print_exc(file=sys.stdout)
            check("the test ran to its end", False, str(error).splitlines()[0])
            _screenshot_open_pages(session)
        browser.close()
    errors = list(dict.fromkeys(session.errors))  # every message once
    check("no errors on the pages", not errors, "; ".join(errors) or None)
    print(f"{_results['ok']} ok, {_results['failed']} failed, {time.monotonic() - started:.0f} s")
    sys.exit(1 if _results["failed"] else 0)


def _screenshot_open_pages(session):
    """Show what was on the screens when a test stopped early."""
    for name, page in session.pages.items():
        try:
            screenshot(page, f"stopped-{name}")
        except PlaywrightError:
            pass  # already closed or crashed


def screenshot(page, name):
    """Save a picture of the page below shots/, for a look by a human."""
    SHOTS_DIR.mkdir(exist_ok=True)
    page.screenshot(path=SHOTS_DIR / f"{name}.png")


# ---------- Fake camera ----------


@lru_cache(maxsize=None)
def frame(name):
    """One of the pictures in frames/ as a data URL."""
    data = (TEST_DIR / "frames" / f"{name}.jpg").read_bytes()
    return "data:image/jpeg;base64," + base64.b64encode(data).decode()


def show(cam, picture):
    """Put a picture in front of the camera: the name of a frame or a data URL."""
    url = picture if str(picture).startswith("data:") else frame(picture)
    cam.evaluate("url => fakeCamera.show(url)", url)


# ---------- Camera alignment on the clock page ----------


def wait_for_alignment(clock):
    """Wait until the camera has found the board and the clock page asks whether it fits."""
    clock.wait_for_function("rm.opened && st.cam.mode === 'check'", timeout=40_000)


def tap_remote(clock, action):
    """Tap a button of the camera remote control, by its data-a attribute."""
    clock.evaluate("action => document.querySelector(`.rm [data-a=${action}]`).click()", action)


def accept_alignment(clock):
    """Confirm the alignment and wait until the clock is back on the screen."""
    tap_remote(clock, "accept")
    clock.wait_for_function("st.ready && !rm.opened", timeout=9_000)


def start_game(session, picture="start"):
    """Open both devices, align the camera and return (cam, clock), ready for the first move."""
    cam = session.open_camera(picture)
    clock = session.open_clock()
    wait_for_alignment(clock)
    accept_alignment(clock)
    clock.wait_for_timeout(800)
    return cam, clock


# ---------- Playing ----------


def tap_side(clock, side):
    """Tap the clock half of WHITE or BLACK."""
    clock.tap(f"#s{side}")


def play(cam, clock, ply, picture=None, hand=False):
    """Play one half-move and return how many seconds the recognition took.

    `ply` counts half-moves from 1 and decides who taps the clock. The picture defaults to the frame
    with the same number. With `hand`, a hand moves above the board before the piece has moved.
    Returns as soon as the move is in the list and not being checked any more, or the rule check has raised
    the alarm.
    """
    if hand:
        cam.evaluate("fakeCamera.hand(true)")
        cam.wait_for_timeout(200)
    show(cam, picture or ply)
    cam.evaluate("fakeCamera.hand(false)")
    cam.wait_for_timeout(150 if hand else 300)
    started = time.monotonic()
    tap_side(clock, WHITE if ply % 2 else BLACK)
    clock.wait_for_function(
        "ply => (st.moves.length >= ply && !st.checking) || $('ill').open", arg=ply, timeout=25_000
    )
    return time.monotonic() - started


def moves(cam, mark_unsure=True):
    """The recognized moves in standard notation; a question mark follows the unsure ones."""
    recognized = cam.evaluate("game.moves")
    return [move["san"] + ("?" if mark_unsure and not move["sure"] else "") for move in recognized]


def clock_state(clock):
    """Whose clock is active, the number of moves of both sides and whether the clock is running."""
    return clock.evaluate("({ active, moves, running })")
