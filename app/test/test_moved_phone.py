"""The phone is moved between finding the board and calculating the outlines.

The corners then belong to the earlier picture. The app has to notice that and look for the board again, instead
of showing outlines that do not fit.
"""

from common import check, frame, run, wait_for_alignment

# Waits for the calibration and then shows the same board further to the right and lower
MOVE_DURING_CALIBRATION = """async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#b0a070';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, image.width * 0.1, image.height * 0.12, image.width * 0.8, image.height * 0.8);
    const moved = canvas.toDataURL('image/jpeg', 0.95);
    window.timesMoved = 0;
    const timer = setInterval(() => {
        if (mode === 'busy') {
            clearInterval(timer);
            timesMoved++;
            fakeCamera.show(moved);
        }
    }, 5);
}"""


def test(session):
    cam = session.open_camera("start")
    clock = session.open_clock()
    wait_for_alignment(clock)
    before = cam.evaluate("cand.corners")

    cam.evaluate(MOVE_DURING_CALIBRATION, frame("start"))
    cam.evaluate("messageHandlers.find()")
    cam.wait_for_function("window.timesMoved === 1", timeout=9_000)
    wait_for_alignment(clock)
    clock.wait_for_timeout(1_500)
    after = cam.evaluate("cand.corners")
    check("outlines fit the new picture", cam.evaluate("mode === 'check' && cand.info.ok"))
    # The board is 0.8 times as large, all corners are in another place
    size = [max(p[0] for p in c) - min(p[0] for p in c) for c in (before, after)]
    check("corners of the new picture", abs(size[1] / size[0] - 0.8) < 0.03, f"{size[1] / size[0]:.2f}")


if __name__ == "__main__":
    run(test)
