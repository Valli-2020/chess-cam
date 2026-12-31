"""Past games on the camera phone and on second devices of all sizes, connected by the numeric code.

Covers the list of games, analysis of an old game, sharing and saving as PGN, the back button, pairing
with a wrong and a right code and the limit on wrong codes.
"""

from pathlib import Path

from common import BASE_URL, CAMERA_URL, check, check_equal, run, screenshot

CHROMIUM_TEST_CAMERA = ("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream")

# Two stored games: a finished one without analysis and an unfinished one with clock times
FINISHED_DATE = 1798700000000
STORE_GAMES = """
(() => {
  const list = (sans, clk) => sans.split(' ').map((san) => ({ san, sure: true, clk }));
  const common = { analysis: {}, bot: null, rating: null };
  store.set('games', [
    {
      ...common,
      date: 1798700000000,
      moves: list('e4 e5 Bc4 Na6 Qh5 b5 Qxf7#', null),
      result: '1-0',
      why: 'Checkmate',
      names: ['Anna', 'Ben'],
      players: [{ name: 'Anna', elo: 1000 }, { name: 'Ben', elo: 1000 }],
    },
    {
      ...common,
      date: 1798600000000,
      moves: list('d4 d5 c4', 290000),
      result: '*',
      why: '',
      names: ['', ''],
      players: [{ name: 'White', elo: null }, { name: 'Black', elo: null }],
    },
  ]);
})()
"""

# Stands in for the bridge to the Android app and records what the page hands over
FAKE_APP = """
window.appCalls = [];
window.App = {
  share: (text) => appCalls.push({ call: 'share', text }),
  saveText: (name, text) => {
    appCalls.push({ call: 'saveText', name, text });
    return 'Saved to Downloads: ' + name;
  },
  saveLog: () => 'ok',
  dim() {},
};
"""

RELEASE_NOTES = "\n".join(["- A change that needs a longer explanation, which does not fit into one line."] * 5)

FINISHED_GAME = ".rv-games > button >> text=1-0"
UNFINISHED_GAME = ".rv-games > button >> text=unfinished"
INFO = "document.querySelector('.rv-info').innerText"
# Class of the full-screen view in the middle of the page: 'rv' is a game, 'rv gl' the list of games
TOP_VIEW = "document.elementFromPoint(innerWidth / 2, innerHeight / 2).closest('.rv')?.className"

DEVICES = (  # name, width, height, touch screen
    ("laptop", 1366, 768, False),
    ("tablet", 820, 1180, True),
    ("phone-landscape", 844, 390, True),
    ("small-phone", 360, 740, True),
)


def check_update_card(cam):
    """The update notice lies over the page: it fits on the screen and takes no space from the preview."""
    preview = "$('pre').getBoundingClientRect().height"
    card = "(() => { const r = $('update').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })()"
    # Show a QR code even if this computer has no address in a local network
    cam.evaluate("window.realGetUrls = getUrls; window.realUrls = urls; getUrls = () => {}; 0")
    cam.evaluate("urls = ['http://192.168.1.23:8088/?k=abcdefghij1234567890']; ui()")
    for width, height in ((360, 729), (412, 860)):
        cam.set_viewport_size({"width": width, "height": height})
        before = cam.evaluate(preview)
        cam.evaluate("notes => onUpdate({ state: 'available', version: '99', notes, url: '' })", RELEASE_NOTES)
        left, top, right, bottom = cam.evaluate(card)
        qr_code_end = cam.evaluate("$('qr').getBoundingClientRect().bottom")
        size = f"{width}x{height}"
        check_equal(f"update card, {size}: preview keeps its size", cam.evaluate(preview), before)
        check(f"update card, {size}: on the screen", left >= 0 and right <= width and bottom <= height)
        check(f"update card, {size}: QR code and address stay visible", top >= qr_code_end, f"{top:.0f}")
        cam.evaluate("closeUpdate()")
    cam.evaluate("getUrls = realGetUrls; urls = realUrls; ui()")


def check_list(cam):
    """Open the list of past games on the camera phone and export all of them."""
    cam.click("#btns [data-b=old]")
    cam.wait_for_timeout(300)
    screenshot(cam, "past-2-list")
    check_equal("games in the list", cam.locator(".rv-games > button").count(), 2)
    cam.click(".rv-exp button")
    export = cam.evaluate("appCalls.at(-1)")
    check("export of all games: file name", export["name"].endswith(".pgn"), export["name"])
    check_equal("export of all games: number of games", export["text"].count("[Event "), 2)


def check_analysis(cam):
    """An old game gets analyzed as soon as it is opened."""
    cam.click(FINISHED_GAME)
    cam.wait_for_timeout(500)
    check_equal("game opens above the list", cam.evaluate(TOP_VIEW), "rv")
    screenshot(cam, "past-3-analysis-running")
    cam.wait_for_function(
        "date => Object.keys(store.get('games').find((game) => game.date === date).analysis).length >= 8",
        arg=FINISHED_DATE,
        timeout=40_000,
    )
    cam.wait_for_timeout(300)
    for _ in range(5):
        cam.click(".rv [data-a=next]")
    screenshot(cam, "past-4-analysis-done")
    info = cam.evaluate(INFO)
    check("move and its evaluation", info.startswith("3. Qh5") and len(info.splitlines()) > 1, info)
    accuracy = cam.locator(".rv-mat small").all_inner_texts()
    check("accuracy of both sides", len(accuracy) == 2 and "Accuracy" in accuracy[0], accuracy)


def check_sharing(cam):
    """Share the game as text and save it as a file through the Android app."""
    cam.click(".rv [data-a=copy]")
    cam.click(".rv [data-a=file]")
    shared, saved = cam.evaluate("appCalls.slice(-2)")
    check("PGN shared with evaluations", shared["call"] == "share" and "%eval" in shared["text"])
    check("PGN saved", saved["call"] == "saveText" and saved["name"].endswith(".pgn"), saved["name"])
    note = cam.evaluate(INFO).splitlines()[-1]
    check_equal("message of the app is shown", note, f"Saved to Downloads: {saved['name']}")


def check_back_button(cam):
    """The back button closes the game, then the list, then leaves the app."""
    check("back: game closed", cam.evaluate("goBack()"))
    check_equal("back: list is on top", cam.evaluate(TOP_VIEW), "rv gl")
    check("back: list closed", cam.evaluate("goBack()") and cam.locator(".gl").count() == 0)
    check_equal("back: nothing left to close", cam.evaluate("goBack()"), False)


def pair(device, name, code):
    """Connect a device without a key by typing the code from the camera phone."""
    device.goto(f"{BASE_URL}/")
    device.wait_for_function("$('pair').open", timeout=9_000)
    if name == "laptop":
        device.fill("#pc", "000000" if code != "000000" else "111111")
        device.press("#pc", "Enter")
        device.wait_for_function("/[^…]$/.test($('pe').textContent)", timeout=5_000)
        check("wrong code refused", device.evaluate("$('pair').open && peers < 1"), device.inner_text("#pe"))
    screenshot(device, f"past-5-{name}-code")
    device.fill("#pc", f"{code[:3]} {code[3:]}")
    device.press("#pc", "Enter")
    device.wait_for_function("peers > 0", timeout=9_000)
    check(f"{name}: connected with the code", device.evaluate("!$('pair').open"))
    device.wait_for_timeout(700)
    screenshot(device, f"past-6-{name}-camera")
    device.evaluate("rm.opened && document.querySelector('.rm [data-a=close]').click()")
    device.wait_for_timeout(300)
    screenshot(device, f"past-7-{name}-clock")


def check_download(device):
    """The analysis arrives live from the camera phone, then the game can be downloaded as PGN."""
    device.wait_for_function(f"!{INFO}.includes('Analyzing')", timeout=20_000)
    check("laptop: analysis received", device.evaluate("!!document.querySelector('.rv-graph path')"))
    with device.expect_download() as download:
        device.click(".rv [data-a=file]")
    pgn = Path(download.value.path()).read_text(encoding="utf-8")
    check(
        "laptop: PGN downloaded",
        "1. d4" in pgn and "[%clk 0:04:50]" in pgn,
        download.value.suggested_filename,
    )


def check_device(session, name, width, height, touch, code):
    """Pair one kind of device and open a past game on it."""
    device = session.open_page(name, width, height, has_touch=touch, accept_downloads=True)
    pair(device, name, code)
    device.evaluate("send({ t: 'games' })")
    device.wait_for_selector(".gl .rv-games button")
    device.click(UNFINISHED_GAME if name == "laptop" else FINISHED_GAME)
    device.wait_for_timeout(500)
    if name == "laptop":
        check_download(device)
    device.click(".rv [data-a=last]")
    check_equal(f"{name}: game on top", device.evaluate(TOP_VIEW), "rv")
    overflow = device.evaluate("document.documentElement.scrollWidth - innerWidth")
    check(f"{name}: nothing wider than the screen", overflow <= 0, f"{overflow} px")
    screenshot(device, f"past-8-{name}-game")
    device.close()


def check_rate_limit(cam, code):
    """After six wrong codes within a minute the server refuses every code."""
    status = "code => fetch('/api/pair?c=' + code).then((response) => response.status)"
    answers = [cam.evaluate(status, "x") for _ in range(7)]
    refused = answers.count(403)
    limited = refused in (5, 6) and answers == [403] * refused + [429] * (7 - refused)
    check("wrong codes are limited", limited, answers)
    check_equal("right code refused as well while limited", cam.evaluate(status, code), 429)


def test(session):
    cam = session.open_page("camera", 412, 860, accept_downloads=True)
    cam.add_init_script(FAKE_APP)
    cam.goto(CAMERA_URL)
    cam.evaluate(STORE_GAMES)
    cam.wait_for_timeout(1_500)
    code = cam.evaluate("code")
    check("camera phone shows a six-digit code", len(code) == 6 and code.isdigit())
    screenshot(cam, "past-1-code")

    check_update_card(cam)
    check_list(cam)
    check_analysis(cam)
    check_sharing(cam)
    check_back_button(cam)
    for name, width, height, touch in DEVICES:
        check_device(session, name, width, height, touch, code)
    check_rate_limit(cam, code)


if __name__ == "__main__":
    # Wrong codes and devices without a key are part of this test
    run(test, CHROMIUM_TEST_CAMERA, expected_errors=("status of 403", "status of 429"))
