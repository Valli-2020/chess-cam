"""Switching between the rear cameras of a phone.

The second fake lens is a wide one: it shows the same board smaller and can have another aspect ratio. Real
phones need a moment to release a camera, until then the next one cannot be opened.
"""

from common import (
    CAMERA_URL,
    FAKE_CAMERA,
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

# window.fakeLenses controls the two fake cameras:
#   opened    device ids in the order in which they were opened
#   failures  how many of the next attempts fail, as if the camera was still in use
#   broken    device id of a camera that never opens
TWO_LENSES = """
(() => {
  const createStream = navigator.mediaDevices.getUserMedia;
  const applyConstraints = MediaStreamTrack.prototype.applyConstraints;
  window.fakeLenses = { opened: [], failures: 0, broken: '', wideHeight: 1280 };
  const tracks = new WeakMap();
  navigator.mediaDevices.enumerateDevices = async () => [
    { kind: 'videoinput', deviceId: 'selfie', label: 'camera 1, facing front' },
    { kind: 'videoinput', deviceId: 'main', label: 'camera 0, facing back' },
    { kind: 'videoinput', deviceId: 'wide', label: 'camera 2, facing back' },
  ];
  navigator.mediaDevices.getUserMedia = async (request) => {
    const id = request.video.deviceId ? request.video.deviceId.exact : 'main';
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (id === fakeLenses.broken || fakeLenses.failures > 0) {
      fakeLenses.failures--;
      throw new DOMException('Could not start video source', 'NotReadableError');
    }
    fakeLenses.opened.push(id);
    const main = await createStream();
    let stream = main;
    if (id === 'wide') {
      const video = document.createElement('video');
      video.muted = true;
      video.srcObject = main;
      await video.play();
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = fakeLenses.wideHeight;
      const ctx = canvas.getContext('2d');
      const timer = setInterval(() => {
        ctx.fillStyle = '#b0a070';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(video, 240, canvas.height / 2 - 320, 480, 640);
      }, 60);
      stream = canvas.captureStream(15);
      const track = stream.getVideoTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => {
        clearInterval(timer);
        stop();
      };
    }
    tracks.set(stream.getVideoTracks()[0], id);
    return stream;
  };
  const getSettings = MediaStreamTrack.prototype.getSettings;
  MediaStreamTrack.prototype.getSettings = function () {
    return { ...getSettings.call(this), deviceId: tracks.get(this) };
  };
  // Like many phones: no zoom of the hardware
  MediaStreamTrack.prototype.getCapabilities = () => ({
    exposureCompensation: { min: -2, max: 2, step: 0.1 },
  });
  MediaStreamTrack.prototype.applyConstraints = applyConstraints;
})();
"""


def open_camera(session):
    cam = session.open_page("camera", 412, 860, device_scale_factor=2)
    cam.add_init_script(FAKE_CAMERA)
    cam.add_init_script(TWO_LENSES)
    cam.goto(CAMERA_URL)
    show(cam, "start")
    return cam


def switch_lens(clock):
    """Tap the button and wait until the camera has started and found the board again."""
    tap_remote(clock, "lens")
    clock.wait_for_function(f"{MODE} !== 'check'", timeout=5_000)
    wait_for_alignment(clock)


def check_switching(cam, clock):
    """Back and forth. The second device shows that the camera starts, and its picture must not jump."""
    clock.evaluate("""() => {
        window.jumps = [];
        window.modes = new Set();
        const canvas = document.querySelector('.rm canvas');
        let settled = canvas.getBoundingClientRect().height;
        window.watcher = setInterval(() => {
            const { mode } = st.cam;
            const { height } = canvas.getBoundingClientRect();
            modes.add(mode);
            if (mode !== 'start' && mode !== 'busy') {
                settled = height;
            } else if (Math.abs(height - settled) > 2) {
                jumps.push([mode, settled, height]);
            }
        }, 20);
    }""")
    cam.evaluate("messageHandlers.set({ k: 'ev', v: -2 })")
    switch_lens(clock)
    brightness = cam.evaluate("fakeCamera.constraints.at(-1).exposureCompensation")
    check_equal("brightness is kept", [brightness, clock.evaluate("st.cam.ev.val")], [-2, -2])
    check_equal("switched to the wide lens", cam.evaluate("[lens, lenses.length]"), [1, 2])
    check("board found on the wide lens", cam.evaluate("cand.info.ok"))
    screenshot(clock, "lens-1-wide")
    switch_lens(clock)
    check_equal("switched back", cam.evaluate("lens"), 0)
    modes, jumps = clock.evaluate("clearInterval(watcher), [[...modes], jumps]")
    check("second device shows that the camera starts", "start" in modes, modes)
    check("the picture keeps its size meanwhile", not jumps, jumps[:3] or None)
    check_equal("name of the button", clock.inner_text(".rm [data-a=lens]"), "Switch lens (1 of 2)")


def check_busy_camera(cam, clock):
    """The camera that was just closed blocks the next one for a moment."""
    cam.evaluate("window.fakeLenses.failures = 2")
    switch_lens(clock)
    check_equal("camera still in use: opened after another try", cam.evaluate("lens"), 1)
    switch_lens(clock)


def check_broken_lens(cam, clock):
    """A lens that does not open must not end in a dead end."""
    cam.evaluate("window.fakeLenses.broken = 'wide'")
    tap_remote(clock, "lens")
    clock.wait_for_function("document.querySelector('.rm-txt').textContent.includes('did not open')", timeout=15_000)
    screenshot(clock, "lens-2-broken")
    wait_for_alignment(clock)
    check_equal("broken lens: back on the first one", cam.evaluate("lens"), 0)

    cam.evaluate("window.fakeLenses.failures = 99")
    tap_remote(clock, "lens")
    clock.wait_for_function(f"{MODE} === 'err'", timeout=15_000)
    screenshot(clock, "lens-3-no-camera")
    cam.evaluate("window.fakeLenses.failures = 0; window.fakeLenses.broken = ''")
    tap_remote(clock, "restart")
    wait_for_alignment(clock)
    check("no camera at all: started again from the second device", cam.evaluate("cand.info.ok"))


def check_during_a_game(cam, clock):
    """Closing the panel goes back to the lens and the alignment of the running game."""
    accept_alignment(clock)
    before = cam.evaluate("[lens, act.corners, W, H]")
    cam.evaluate("window.fakeLenses.wideHeight = 720")
    clock.tap("#cam")
    clock.wait_for_function(f"{MODE} === 'run'")
    tap_remote(clock, "edit")
    wait_for_alignment(clock)
    switch_lens(clock)
    check_equal("other aspect ratio: board found", cam.evaluate("[lens, W, H]"), [1, 640, 480])
    tap_remote(clock, "close")
    clock.wait_for_function(f"{MODE} === 'run' && st.ready", timeout=9_000)
    after = cam.evaluate("[lens, act.corners, W, H]")
    check_equal("closed: earlier lens and alignment", after, before)

    clock.tap("#cam")
    tap_remote(clock, "edit")
    wait_for_alignment(clock)
    switch_lens(clock)
    cam.evaluate("window.fakeLenses.broken = 'main'")
    tap_remote(clock, "close")
    clock.wait_for_function("!st.ready && st.cam.mode !== 'run' && st.cam.mode !== 'start'", timeout=15_000)
    check("earlier lens is gone: the game does not go on blindly", not cam.evaluate("ready"))


def test(session):
    cam = open_camera(session)
    clock = session.open_clock()
    wait_for_alignment(clock)
    check_switching(cam, clock)
    check_busy_camera(cam, clock)
    check_broken_lens(cam, clock)
    check_during_a_game(cam, clock)


if __name__ == "__main__":
    run(test)
