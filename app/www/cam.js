/* Camera page (cam.html): runs on the phone that watches the board.
   It finds the board in the camera image, recognizes a move after every press of the clock, keeps the
   game with its log, Elo ratings and analysis, plays the bot's moves and controls the display.
   The second device (index.html) is the clock and the remote control. Both talk through link.js. */

const $ = (id) => document.getElementById(id);
const v = $('v'); // <video> element with the live camera
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* localStorage with JSON values. Used keys: setup, games, players. set() returns false when it is full. */
const store = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch (e) {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  },
};
const makeCanvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

/* ---------- Camera ----------
   Views and corners are stored in "full" coordinates: 0..1 across the whole camera image at zoom 1×,
   no matter how far the image is zoomed in. Pixels only appear where an image is analyzed. */

let W = 0; // size of the images used for the recognition in pixels, the longer side is 640
let H = 0;
let ring = []; // latest images, oldest first: { t: time, img, motion: share of changed pixels 0..1 }
let ringId = 0; // changes when the ring is emptied, images requested before that are then thrown away
const timing = {}; // how long the last steps of the alignment took in ms, for the log

/* What the camera is doing: 'start' camera is starting, 'err' camera failed, 'align' looking for the board
   or setting the corners, 'busy' calibrating, 'check' waiting for the player to confirm the alignment,
   'empty' waiting for a picture of the empty board, 'refill' waiting for the pieces to be set up again,
   'run' aligned and ready to recognize moves. */
let mode = 'start';
let errorText = ''; // problem shown to the player, empty if there is none
let peers = 0; // number of connected second devices, negative while the connection is down

let track = null; // video track of the open camera
let capabilities = {}; // what the track can do (zoom, focus, exposure)
let advanced = {}; // constraints applied to the track so far
let hw = 1; // zoom of the camera hardware, below 1 for the ultra-wide range
let lenses = []; // device ids of all rear cameras
let lens = 0; // index of the open one in `lenses`

let view = { z: 1, cx: 0.5, cy: 0.5 }; // visible part of the image: zoom and center in full coordinates
let corners = null; // the four corners of the 64 squares in full coordinates, null if unknown
let auto = 'search'; // automatic board search: 'search' looking, 'found' has corners, 'off' set by hand
let searchTries = 0; // failed searches in a row
let userZoom = false; // true once the player zoomed, the search then leaves the view alone
let section = 0; // index in SEARCH_SECTIONS that is searched next
let misfits = 0; // how often the board was found but did not fit afterwards, see calibrate()
let autoBrightness = true; // the app lowers the brightness by itself, false once the player used the slider
let brightnessTimer = 0; // waits until the player is done with the slider
let cand = null; // calibrated alignment the player has not accepted yet, see calibrate()
let act = null; // accepted alignment that recognizes the moves, same fields as `cand`
let beforeEdit = null; // what to restore if the player cancels a realignment
let checkedImg = null; // latest image that was compared with the alignment during the check

// Waiting times in ms before the next try if a camera is still in use. Many phones need a moment to release
// one lens before they can open another one.
const RETRY_DELAYS = [100, 200, 300, 500, 800, 1200];

/* Opens the camera with the given device id, or the default rear camera, and returns its stream.
   The images for the recognition have 640 pixels and the live view 800, so a higher resolution would only cost
   time. This one is still sharp when the view is zoomed in 2×. */
async function openCamera(id) {
  for (let i = 0; ; i++) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          ...(id ? { deviceId: { exact: id } } : { facingMode: 'environment' }),
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
      });
    } catch (e) {
      if (i >= RETRY_DELAYS.length || (e.name !== 'NotReadableError' && e.name !== 'AbortError')) {
        throw e;
      }
      await sleep(RETRY_DELAYS[i]);
    }
  }
}

let cameraStart = Promise.resolve(); // finished once no camera is being opened, see startCamera()

/* Opens the first camera that works, by device id (undefined: the default rear camera), and starts looking for
   the board. Returns whether a camera is open. One start at a time, a second call waits for the first. */
const startCamera = (...ids) => (cameraStart = cameraStart.then(() => openFirstCamera(ids)));

async function openFirstCamera(ids) {
  mode = 'start';
  errorText = '';
  push();
  const started = performance.now();
  let error;
  for (const id of ids.length ? ids : [undefined]) {
    try {
      if (track) {
        track.stop();
      }
      v.srcObject = await openCamera(id);
      track = v.srcObject.getVideoTracks()[0];
      await v.play();
      while (!v.videoWidth) {
        await sleep(50);
      }
      await readCameraSettings();
      initImageSize();
      resetAlignment();
      timing.camera = Math.round(performance.now() - started);
      push();
      return true;
    } catch (e) {
      error = e;
    }
  }
  errorText =
    error.name === 'NotAllowedError'
      ? 'Please allow the app to use the camera in the Android settings.'
      : 'The camera could not be opened (' + error.name + ').';
  mode = 'err';
  push();
  return false;
}

/* Finds out what the open camera can do and which other rear cameras there are. */
async function readCameraSettings() {
  try {
    capabilities = track.getCapabilities ? track.getCapabilities() : {};
  } catch (e) {
    capabilities = {};
  }
  const brightness = advanced.exposureCompensation;
  advanced = {};
  hw = 1;
  if (brightness !== undefined && capabilities.exposureCompensation) {
    await constrain({ exposureCompensation: brightness }); // the light is still the same
  }
  try {
    const rearCameras = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'videoinput' && !/front/i.test(d.label),
    );
    lenses = rearCameras.map((d) => d.deviceId);
    const current = track.getSettings().deviceId;
    lens = Math.max(0, lenses.indexOf(current));
  } catch (e) {
    lenses = [];
  }
}

/* Forgets all images, also those that are still being prepared. */
function clearRing() {
  ring = [];
  ringId++;
}

/* Derives the size of the analyzed images from the video. */
function initImageSize() {
  const scale = 640 / Math.max(v.videoWidth, v.videoHeight);
  W = Math.round(v.videoWidth * scale);
  H = Math.round(v.videoHeight * scale);
  clearRing();
}

// The phone was rotated: with another aspect ratio every alignment is worthless
v.addEventListener('resize', () => {
  if (mode === 'start') {
    return; // another lens, its size is read once it is open
  }
  if (W && Math.abs(v.videoWidth / v.videoHeight - W / H) > 0.02) {
    initImageSize();
    act = cand = beforeEdit = null;
    ready = false;
    resetAlignment();
    push();
  }
});

/* Forgets the corners and lets searchBoard() look for the board again. */
function restartSearch() {
  corners = null;
  auto = 'search';
  searchTries = 0;
  section = 0;
  misfits = 0;
  clearRing(); // the phone may just have been moved, older images do not count
}

/* Starts looking for the board in the whole image. */
function resetAlignment() {
  userZoom = false;
  mode = 'align';
  restartSearch();
  cand = null;
  view = { z: 1, cx: 0.5, cy: 0.5 };
  setHardwareZoom(1);
}

const minZoom = () => (capabilities.zoom && capabilities.zoom.min < 0.95 ? capabilities.zoom.min : 1);

/* Adds camera constraints to the ones already set, undefined removes one. The camera only honors the
   latest set, so all of them are applied together. */
async function constrain(changes) {
  Object.assign(advanced, changes);
  for (const k in advanced) {
    if (advanced[k] === undefined) {
      delete advanced[k];
    }
  }
  try {
    await track.applyConstraints({ advanced: [advanced] });
    return true;
  } catch (e) {
    console.warn('constraint', e);
    return false;
  }
}

// Largest share of blown out pixels, above it the brightness is lowered. A lamp reflected on the board alone
// stays at about 1 %, an overexposed board has 10 % and more.
const BLOWN_BOARD = 0.04; // share of the board
const BLOWN_PICTURE = 0.005; // share of the whole picture while the board, maybe a small part of it, is unknown

/* Share (0..1) of blown out pixels in an image of w×h pixels, or only between four corners given in pixels. */
function blownShare(img, w, h, area) {
  let blown = 0;
  let checked = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      if (area) {
        const sides = area.map(([ax, ay], i) => {
          const [bx, by] = area[(i + 1) % 4];
          return (bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0;
        });
        if (sides.some((side) => side !== sides[0])) {
          continue;
        }
      }
      const p = (y * w + x) * 3;
      checked++;
      if (img[p] > 248 && img[p + 1] > 240) {
        blown++;
      }
    }
  }
  return checked ? blown / checked : 0;
}

const brightnessRange = () => sliderRange(capabilities.exposureCompensation, 'exposureCompensation');

/* Sets the brightness and waits until the camera has adapted. Returns whether that worked. */
async function setBrightness(value) {
  if (!(await constrain({ exposureCompensation: value }))) {
    return false;
  }
  await sleep(700);
  clearRing();
  return true;
}

/* Lowers the brightness by one step. Returns false if it is up to the player or already at its minimum. */
async function lowerBrightness() {
  const range = autoBrightness && brightnessRange();
  if (!range || range.val < range.min + 0.05) {
    return false;
  }
  return setBrightness(Math.max(range.min, range.val - 1));
}

async function setHardwareZoom(z) {
  if (!capabilities.zoom || z === hw) {
    return;
  }
  hw = z;
  await constrain({ zoom: z });
  clearRing();
}

/* Limits a view to the zoom range and to what the camera sees at the current hardware zoom. Changes `o`. */
function clampView(o) {
  const available = 0.5 / hw;
  o.z = Math.max(hw, Math.min(4, o.z));
  const half = 0.5 / o.z;
  for (const k of ['cx', 'cy']) {
    o[k] = Math.max(0.5 - available + half, Math.min(0.5 + available - half, o[k]));
  }
  return o;
}

/* Zooms to a view. The hardware zoom only switches between 1× and ultra-wide, the rest is cropping. */
function setView(o) {
  const z = +o.z || 1;
  setHardwareZoom(z < 0.97 ? minZoom() : 1);
  view = clampView({ z, cx: +o.cx, cy: +o.cy });
  clearRing();
}

/* Part of the video that is visible in view `q`: [x, y, width, height] in pixels of the video */
function videoPart(q) {
  const videoW = v.videoWidth;
  const videoH = v.videoHeight;
  const left = 0.5 - 0.5 / hw; // full coordinate of the video's left and top edge
  return [
    (q.cx - 0.5 / q.z - left) * hw * videoW,
    (q.cy - 0.5 / q.z - left) * hw * videoH,
    (hw / q.z) * videoW,
    (hw / q.z) * videoH,
  ];
}

/* Returns a function that sends a request { ... } to a worker. It resolves with `ok` of the answer { id, ok } and
   fails with { id, err }. */
function workerCalls(worker) {
  const pending = {}; // open requests by id: [resolve, reject]
  let lastId = 0;
  worker.onmessage = ({ data }) => {
    const [resolve, reject] = pending[data.id];
    delete pending[data.id];
    if (data.err) {
      reject(new Error(data.err));
    } else {
      resolve(data.ok);
    }
  };
  return (m, transfer = []) =>
    new Promise((resolve, reject) => {
      m.id = ++lastId;
      pending[m.id] = [resolve, reject];
      worker.postMessage(m, transfer);
    });
}

/* Starts a worker that prepares camera images and returns the function to call it. */
function startFrameWorker() {
  const worker = new Worker('frame-worker.js');
  worker.onerror = (e) => {
    errorText = 'The camera images cannot be read: ' + (e.message || '');
    mode = 'err';
    push();
  };
  return workerCalls(worker);
}

const prepareImage = startFrameWorker(); // for the recognition
const prepareLiveImage = startFrameWorker(); // for the live view, so that neither has to wait for the other

/* Has a worker prepare the current camera image in view `q` with w×h pixels. `call` is one of the functions above,
   by default the result is an image for the recognition. `extra` is added to the request. */
async function grabImage(w, h, q = view, call = prepareImage, extra = {}) {
  const [x, y, width, height] = videoPart(q);
  // A bitmap only starts at whole pixels, the worker cuts off the rest
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(v.videoWidth, Math.ceil(x + width));
  const y1 = Math.min(v.videoHeight, Math.ceil(y + height));
  const bitmap = await createImageBitmap(v, x0, y0, x1 - x0, y1 - y0);
  return call({ bitmap, from: [x - x0, y - y0, width, height], w, h, ...extra }, [bitmap]);
}

/* What Vision needs to know about a view: zoom, position of the optical axis in pixels, and whether it is an
   additional lens that may have a wide angle. */
const optics = (w, h, q = view) => ({
  z: q.z,
  px: (0.5 - (q.cx - 0.5 / q.z)) * q.z * w,
  py: (0.5 - (q.cy - 0.5 / q.z)) * q.z * h,
  wide: lens > 0,
});

/* Conversion between full coordinates and pixels of a w×h image that shows view `q` */
const toPx = (p, w, h, q = view) => [((p[0] - q.cx) * q.z + 0.5) * w, ((p[1] - q.cy) * q.z + 0.5) * h];
const toFull = (p, w, h, q = view) => [(p[0] / w - 0.5) / q.z + q.cx, (p[1] / h - 0.5) / q.z + q.cy];

/* Share (0..1) of clearly changed pixels between two images, checked on every eleventh pixel of the
   board area `roi` (pixel indices) or of the whole image. */
function motionBetween(before, after, roi) {
  let changedCount = 0;
  let checked = 0;
  const total = roi ? roi.length : W * H;
  for (let i = 0; i < total; i += 11) {
    const p = (roi ? roi[i] : i) * 3;
    checked++;
    if (
      Math.abs(after[p] - before[p]) +
        Math.abs(after[p + 1] - before[p + 1]) +
        Math.abs(after[p + 2] - before[p + 2]) >
      60
    ) {
      changedCount++;
    }
  }
  return changedCount / checked;
}

let sampling = false; // true while sampleFrame() waits for an image
let sampleTicks = 0;
let imageWaiters = 0; // how many calls of freshImage() are waiting

/* Does anything need the next image? Nobody looks for the board without a second device, the processor is busy
   enough while the board is being searched or calibrated, and between two games every third image will do. */
function imageNeeded() {
  if (!W || v.readyState < 2 || mode === 'start' || mode === 'err') {
    return false;
  }
  if (imageWaiters) {
    return true;
  }
  if ((mode === 'align' && peers < 1) || mode === 'busy' || searching) {
    return false;
  }
  return mode !== 'run' || (game.on && !game.result) || sampleTicks % 3 === 0;
}

/* Adds the current camera image to the ring. Runs all the time, so that a press of the clock can also use
   images from just before it. */
async function sampleFrame() {
  sampleTicks++;
  if (sampling || !imageNeeded()) {
    return;
  }
  sampling = true;
  const id = ringId;
  const t = performance.now();
  let img;
  try {
    img = await grabImage(W, H);
  } catch (e) {
    console.warn('image', e); // the camera was closed in the meantime
    return;
  } finally {
    sampling = false;
  }
  if (id !== ringId) {
    return;
  }
  timing.image = Math.round(performance.now() - t);
  const last = ring[ring.length - 1];
  const alignment =
    mode === 'run' ? act : mode === 'check' || mode === 'empty' || mode === 'refill' ? cand : null;
  const motion = last ? motionBetween(last.img, img, alignment && alignment.roi) : 1;
  ring.push({ t, img, motion });
  while (ring.length > (mode === 'run' ? 30 : 4)) {
    ring.shift();
  }
  // Something was moved during the check: find out what, once everything stands still
  if (mode === 'check' && motion < 0.02 && changedArea(checkedImg, img, cand) > 2) {
    checkedImg = img;
    if (changedArea(cand.img, img, cand) > 6) {
      checkAgain(img).catch(console.error);
    }
  }
}

/* The image has changed while the player checks the alignment */
async function checkAgain(img) {
  const id = alignRun;
  const change = await callVision({ t: 'compare', before: cand.img, after: img, fen: expectedFen() });
  if (id !== alignRun || mode !== 'check') {
    return;
  }
  if (change.empty && cand.info.ok && (!game.on || game.result)) {
    // The board was cleared for the picture of the empty board before tapping the button
    messageHandlers.empty();
  } else if (!change.moved && !change.added) {
    return;
  } else if (auto !== 'found') {
    // Corners set by hand are kept, but some pieces may have been missing so far
    if (!cand.info.ok) {
      calibrate(false);
    }
  } else {
    // The phone was still being moved, or pieces were missing: look for the board again
    mode = 'align';
    restartSearch();
    push();
  }
}
setInterval(sampleFrame, 130);

/* How much of the board area differs between two images. 1 means as many pixels as a pawn covers. */
function changedArea(a, b, alignment = act) {
  let n = 0;
  for (let i = 0; i < alignment.roi.length; i += 3) {
    const p = alignment.roi[i] * 3;
    if (Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]) > 75) {
      n++;
    }
  }
  return (3 * n) / alignment.area;
}

/* Latest image without motion, or simply the latest one. */
function stillImage() {
  for (let i = ring.length - 1; i >= 0; i--) {
    if (ring[i].motion < 0.02) {
      return ring[i].img;
    }
  }
  return ring.length ? ring[ring.length - 1].img : null;
}

/* Waits up to about two seconds for an image that is newer than this call and has no motion. */
async function freshImage() {
  clearRing();
  imageWaiters++;
  for (const start = performance.now(); performance.now() - start < 1800; ) {
    await sleep(40);
    if (ring.length > 1 && ring[ring.length - 1].motion < 0.02) {
      break;
    }
  }
  imageWaiters--;
  return stillImage();
}

/* ---------- Recognition in the background ---------- */

const visionWorker = new Worker('vision-worker.js');
visionWorker.onerror = (e) => {
  errorText = 'The move recognition does not start: ' + (e.message || '');
  mode = 'err';
  push();
};

/* Sends a request to vision-worker.js, `m.t` is the name of the handler there. */
const callVision = workerCalls(visionWorker);

/* Position the board should show right now. */
const expectedFen = () => (game.on && !game.result ? game.fen : Vision.START);

let searching = false; // true while searchBoard() waits for the worker
let nextSearch = 0; // earliest time for the next try, the camera needs a moment to adapt to the light
let alignRun = 0; // counts alignment steps, a result that arrives with an old number is ignored

const BOARD_EMPTY = 'The board looks empty. Set up the pieces, then it goes on by itself.';

/* Changes the message on the second device, only if it is a new one */
function showError(text) {
  if (errorText !== text) {
    errorText = text;
    push();
  }
}

// Parts of the picture that are searched in addition to the visible view, one per try. A small board is easier
// to find there. The board may be cut off in them, so many of its 49 inner crossings are required: with fewer,
// some of the measured results were wrong.
const SEARCH_SECTIONS = [
  { z: 2, cx: 0.5, cy: 0.25 },
  { z: 2, cx: 0.5, cy: 0.5 },
  { z: 2, cx: 0.5, cy: 0.75 },
  { z: 1.4, cx: 0.36, cy: 0.36 },
  { z: 1.4, cx: 0.64, cy: 0.36 },
  { z: 1.4, cx: 0.36, cy: 0.64 },
  { z: 1.4, cx: 0.64, cy: 0.64 },
];
const SECTION_CROSSINGS = 24;

/* Looks for the board in the part of the picture that view `q` shows. Returns the result of the search, with the
   corners in full coordinates, or null, and the share of blown out pixels. */
async function findIn(q) {
  const scale = 960 / Math.max(W, H);
  const w = Math.round(W * scale);
  const h = Math.round(H * scale);
  const img = await grabImage(w, h, q);
  const blown = blownShare(img, w, h);
  const started = performance.now();
  const r = await callVision({ t: 'find', w, h, optics: optics(w, h, q), img, fen: expectedFen() });
  timing.find = Math.round(performance.now() - started);
  return { blown, result: r && { ...r, corners: r.corners && r.corners.map((p) => toFull(p, w, h, q)) } };
}

/* Changes the brightness after every second failed search: one step darker if the picture is blown out, back to
   normal once every section was searched at the lowest brightness. */
async function adaptBrightness(blown) {
  if (searchTries % 2 === 0 && blown > BLOWN_PICTURE && (await lowerBrightness())) {
    section = 0;
  } else if (section === 0 && autoBrightness && advanced.exposureCompensation < 0) {
    await setBrightness(0);
  } else {
    return;
  }
  push();
}

/* The player moved the brightness slider, or chose the automatic brightness (null). The alignment is then
   calculated again, because the outlines depend on the brightness. */
async function changeBrightness(value) {
  autoBrightness = value === null;
  clearTimeout(brightnessTimer);
  await constrain({ exposureCompensation: value ?? 0 });
  clearTimeout(brightnessTimer); // the slider may have moved on in the meantime
  brightnessTimer = setTimeout(() => {
    if (mode === 'check' || mode === 'busy') {
      calibrate(auto === 'found');
    }
  }, 800);
  pushSoon();
}

/* Looks for the board while the image is still and a second device is connected. After four failed tries it
   suggests default corners, which the player can drag into place. */
async function searchBoard() {
  if (
    searching ||
    performance.now() < nextSearch ||
    mode !== 'align' ||
    auto !== 'search' ||
    peers < 1 ||
    !ring.length ||
    ring[ring.length - 1].motion > 0.03
  ) {
    return;
  }
  searching = true;
  const id = alignRun;
  const usedView = { ...view };
  const usedLens = lens;
  const unchanged = () =>
    id === alignRun &&
    mode === 'align' &&
    auto === 'search' &&
    usedLens === lens &&
    JSON.stringify(usedView) === JSON.stringify(view);
  try {
    let { result, blown } = await findIn(usedView);
    if (!result && !userZoom && unchanged()) {
      ({ result } = await findIn(SEARCH_SECTIONS[section]));
      if (result && (result.empty || result.n < SECTION_CROSSINGS)) {
        result = null;
      }
    }
    if (unchanged()) {
      if (result && result.empty) {
        showError(BOARD_EMPTY);
      } else if (result) {
        corners = result.corners;
        zoomToBoard();
        auto = 'found';
        await calibrate(true, true);
      } else {
        if (errorText === BOARD_EMPTY) {
          showError('');
        }
        if (++searchTries === 2 && !userZoom && view.z > 1) {
          setView({ z: 1, cx: 0.5, cy: 0.5 });
          push();
        }
        if (searchTries >= 4 && !corners) {
          setDefaultCorners();
          push();
        }
        section = (section + 1) % SEARCH_SECTIONS.length;
        await adaptBrightness(blown);
        nextSearch = performance.now() + 500;
      }
    }
  } catch (e) {
    console.error(e);
  }
  searching = false;
}
setInterval(searchBoard, 150);

/* Places the corners on a large square in the middle of the view. */
function setDefaultCorners() {
  const a = 0.62 / view.z;
  const b = (((0.5 / view.z) * W) / H) * 1.2;
  corners = [
    [-a / 2, -b / 2],
    [a / 2, -b / 2],
    [a / 2, b / 2],
    [-a / 2, b / 2],
  ].map((p) => [p[0] + view.cx, p[1] + view.cy]);
}

/* Zooms in until the board, including pieces 1.9 squares high on its edges, fills the image. */
function zoomToBoard() {
  const geometry = new Vision(W, H, optics(W, H)).geometry(
    Vision.sortCorners(corners.map((p) => toPx(p, W, H))),
    0,
    0.75,
    1,
  );
  if (!geometry) {
    return;
  }
  const points = [];
  for (const [x, y] of [
    [0, 0],
    [8, 0],
    [8, 8],
    [0, 8],
  ]) {
    points.push(toFull(geometry.P(x, y, 0), W, H), toFull(geometry.P(x, y, 1.9), W, H));
  }
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  setView({ z: Math.min(4, 0.92 / Math.max(x1 - x0, y1 - y0)), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 });
}

/* Calibrates the recognition with the current corners and stores the result in `cand`. `isAuto` is true if
   the corners come from the automatic search: a failure then just continues the search. `justFound` is true if
   the search ended right before this call. */
async function calibrate(isAuto, justFound) {
  const id = ++alignRun;
  mode = 'busy';
  errorText = '';
  push();
  try {
    let img = await freshImage();
    while (
      img &&
      id === alignRun &&
      blownShare(img, W, H, Vision.sortCorners(corners.map((c) => toPx(c, W, H)))) > BLOWN_BOARD &&
      (await lowerBrightness())
    ) {
      img = await freshImage();
    }
    if (id !== alignRun) {
      return;
    }
    if (!img) {
      throw 0;
    }
    const usedView = { ...view };
    const started = performance.now();
    const r = await callVision({
      t: 'calibrate',
      w: W,
      h: H,
      optics: optics(W, H, usedView),
      img,
      fen: expectedFen(),
      corners: corners.map((c) => toPx(c, W, H, usedView)),
    });
    timing.calibrate = Math.round(performance.now() - started);
    if (id !== alignRun) {
      return;
    }
    if (justFound && !r.info.ok && misfits < 2) {
      // The search has just checked these corners, so the phone was probably moved in between: search again
      misfits++;
      if (!userZoom) {
        setView({ z: 1, cx: 0.5, cy: 0.5 });
      }
      throw 0;
    }
    corners = r.corners.map((p) => toFull(p, W, H, usedView));
    cand = {
      info: r.info, // camera angle and quality of the calibration
      roi: r.roi, // indices of all pixels that can show the board or a piece
      area: r.area, // number of pixels a pawn covers on average
      outline: r.outline, // indices of the pixels on the edges of the pieces
      view: usedView,
      corners,
      img,
      lens,
      hw,
    };
    checkedImg = img;
    mode = 'check';
  } catch (e) {
    if (id !== alignRun) {
      return;
    }
    mode = 'align';
    if (isAuto) {
      auto = 'search';
      corners = null;
    } else {
      errorText = 'These corners do not work. Please set them again.';
      auto = 'off';
    }
  }
  push();
}

/* ---------- Log ----------
   Always running. The server in the app stores the events (log.jsonl) and images of every game in a folder
   named after `logId`, which can be shared or saved as a ZIP file. */

const VERSION = window.App && App.version ? App.version() : 'dev';
let logId = String(Date.now()); // folder of the current game: its start time in milliseconds
let logLines = []; // events that have not been written yet

const postLog = (file, body, append) =>
  fetch('/api/log?role=cam&g=' + logId + '&f=' + file + (append ? '&a=1' : ''), {
    method: 'POST',
    body,
  }).catch(() => {});

function log(event, data = {}) {
  logLines.push(JSON.stringify({ t: Date.now(), e: event, ...data }));
}

function flushLog() {
  if (logLines.length) {
    const text = logLines.join('\n') + '\n';
    logLines = [];
    return postLog('log.jsonl', text, true);
  }
}
setInterval(flushLog, 1000);

/* Saves an image as the recognition sees it (W×H pixels, three bytes per pixel). */
function logImage(name, img, quality = 0.93) {
  if (!img) {
    return;
  }
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const rgba = ctx.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    rgba.data[i * 4] = img[i * 3];
    rgba.data[i * 4 + 1] = img[i * 3 + 1];
    rgba.data[i * 4 + 2] = img[i * 3 + 2];
    rgba.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(rgba, 0, 0);
  c.toBlob((b) => b && postLog(name, b), 'image/jpeg', quality);
}

/* Saves the whole camera image in a higher resolution. */
function logPhoto(name) {
  try {
    const c = makeCanvas(
      Math.round((v.videoWidth * 1280) / Math.max(v.videoWidth, v.videoHeight)),
      Math.round((v.videoHeight * 1280) / Math.max(v.videoWidth, v.videoHeight)),
    );
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    c.toBlob((b) => b && postLog(name, b), 'image/jpeg', 0.85);
  } catch (e) {}
}

function logSetup() {
  let settings = {};
  try {
    settings = track.getSettings();
  } catch (e) {}
  log('setup', {
    version: VERSION,
    ua: navigator.userAgent,
    video: [v.videoWidth, v.videoHeight],
    w: W,
    h: H,
    settings,
    caps: Object.keys(capabilities),
    lens,
    lenses: lenses.length,
    hw,
    timing,
  });
}

addEventListener('error', (e) => log('error', { m: e.message, at: e.filename + ':' + e.lineno }));
addEventListener('unhandledrejection', (e) =>
  log('error', { m: String((e.reason && e.reason.stack) || e.reason) }),
);

/* ---------- Game ---------- */

/* The current game. This object is sent to the second device as it is, see push(). Fields set later:
   ready, players, rev (by push), illegal (alarm that stops the recognition until it is resolved),
   slip (true if `warn` says that the camera moved), note (result of saving the log). */
let game = null;
let queue = []; // presses of the clock that still have to be evaluated: { at: time, clk: time left in ms }
let working = false; // true while processQueue() is running
let plyImages = []; // image after each half-move, index 0 is the starting position, old ones become null
let plyClocks = []; // time left in ms after each half-move, same index
let revision = 0; // number of the last state sent to the second device
let ready = false; // true if the camera is aligned and moves can be recognized
let setup = store.get('setup', { live: false, bot: null, elo: 1200, names: ['', ''] }); // settings for new games

/* Replaces the current game with an empty one. `config` holds new settings from the second device:
   live (show the evaluation during the game), bot (0 white, 1 black, else none), elo (of the bot), names. */
function newGame(config) {
  if (config) {
    setup = {
      live: !!config.live,
      bot: config.bot === 0 || config.bot === 1 ? config.bot : null,
      elo: Math.max(400, Math.min(2800, +config.elo || 1200)),
      names: [0, 1].map((i) =>
        String((config.names && config.names[i]) || '')
          .trim()
          .slice(0, 20),
      ),
    };
    store.set('setup', setup);
  }
  game = {
    date: Date.now(), // start time, also the id of the game
    live: setup.live,
    bot: setup.bot === null ? null : { side: setup.bot, elo: setup.elo }, // plus `move`, see botPlay()
    names: setup.names,
    rating: null, // Elo changes of this game, see updateRatings()
    moves: [], // { san, sure, fixed, clk }
    alts: [], // candidates for a half-move, best first: for the last one and for uncertain ones
    analysis: {}, // Stockfish result by position (FEN): { best, cp } or { best, mate }, white's view
    result: null, // '1-0', '0-1' or '1/2-1/2'
    why: '', // reason for the result
    warn: '', // warning on the clock
    checking: 0, // half-move that is being checked again because it is uncertain
    on: false, // true once the recognition has the starting position
    fen: Vision.START,
  };
  queue = [];
  plyImages = [];
  plyClocks = [];
  flushLog();
  logId = String(game.date);
  log('new', { setup });
  if (W) {
    logSetup();
  }
  if (act) {
    logAlignment();
  }
}

const logAlignment = () =>
  log('camera', { view: act.view, corners: act.corners, info: act.info, empty: !!act.empty });

newGame();

const link = Link(
  'cam',
  '',
  (m) => onMessage(m),
  (n) => {
    if (n !== peers) {
      const before = peers;
      peers = n;
      ui();
      if (n > 0 && before < 1) {
        touch();
      }
    }
  },
);

// The game view on this phone sends the same messages as the one on the second device
const rv = Review({
  send: (m) => onMessage(m),
  flush: () => flushLog(),
  visible: (s) => s.live || !!s.result || !!s.archived,
});

/* Range and current value of a camera setting for a slider, null if the camera does not offer it. */
const sliderRange = (capability, name) =>
  capability && capability.max > capability.min
    ? {
        min: capability.min,
        max: capability.max,
        step: capability.step || 0,
        val:
          advanced[name] ??
          (() => {
            try {
              return track.getSettings()[name];
            } catch (e) {}
          })() ??
          (capability.min + capability.max) / 2,
      }
    : null;

/* The part of the state the remote control of the camera needs. */
function cameraState() {
  return {
    mode,
    err: errorText,
    auto,
    corners: mode === 'align' ? corners : null,
    zmin: minZoom(),
    lens,
    lenses: lenses.length,
    back: !!beforeEdit,
    info:
      (mode === 'check' || mode === 'empty' || mode === 'refill') && cand
        ? { elev: cand.info.elev, ok: cand.info.ok, empty: cand.info.empty, contrast: cand.info.contrast }
        : null,
    ev: track ? brightnessRange() : null,
    fd:
      track && (capabilities.focusMode || []).includes('manual')
        ? sliderRange(capabilities.focusDistance, 'focusDistance')
        : null,
  };
}

/* Sends the whole state to the second device and updates this page. Call it after every change. */
function push() {
  game.ready = ready;
  game.players = playerInfo();
  game.rev = ++revision;
  link.send({ t: 'state', ...game, cam: cameraState() });
  rv.update(game);
  ui();
}

let pushTimer;
/* Like push(), but combines changes that follow each other quickly, such as zooming. */
const pushSoon = () => {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, 150);
};

/* Saves the game in the list of past games, newest first, at most 100. If the storage is full, it drops
   the oldest ones. */
function archiveGame() {
  if (!game.moves.length) {
    return;
  }
  const games = store.get('games', []).filter((g) => g.date !== game.date);
  games.unshift({
    date: game.date,
    moves: game.moves,
    analysis: game.analysis,
    result: game.result || '*',
    why: game.why,
    names: game.names,
    bot: game.bot && { side: game.bot.side, elo: game.bot.elo },
    rating: game.rating,
    players: playerInfo(),
  });
  for (let n = 100; n > 0 && !store.set('games', games.slice(0, n)); n -= 20) {}
}

let taskChain = Promise.resolve(); // end of the list of tasks that must run one after the other

/* Runs an async task after all earlier ones, so that messages cannot get into each other's way. */
const enqueueTask = (task) =>
  (taskChain = taskChain.then(task).catch((e) => {
    console.error(e);
    game.warn = 'Recognition error: ' + e.message;
    push();
  }));

let waiting = 0; // number of tasks that wait for the recognition, it does not check moves again then

/* Waits until every press of the clock has been evaluated. */
const queueDone = async () => {
  waiting++;
  while (queue.length || working) {
    await sleep(60);
  }
  waiting--;
};

/* Waits until the recognition has finished the current move. */
const moveDone = async () => {
  waiting++;
  while (working) {
    await sleep(50);
  }
  waiting--;
};

/* ---------- Messages from the second device ---------- */

let lastViewRequest = 0; // when the second device last asked for the live view

/* True while the player may change the view and the corners. */
const canTune = () => mode === 'align' || mode === 'check';

/* One handler per message type (field t). Alignment comes first, then ratings and archive, then the game.
   Without a prototype, so that unknown types never match anything. */
const messageHandlers = {
  __proto__: null,

  /* Another device connected or asks for the state. */
  hello() {
    push();
  },
  sync() {
    push();
  },

  /* The live view is open. It repeats this message as long as it wants images. */
  view() {
    lastViewRequest = performance.now();
  },

  /* New view { z, cx, cy } */
  zoom(m) {
    if (!canTune()) {
      return;
    }
    userZoom = true;
    setView(m);
    if (mode === 'check') {
      mode = 'align';
      auto = 'off';
    }
    errorText = '';
    pushSoon();
  },

  /* Corners set by hand, `c` in full coordinates */
  corners(m) {
    if (mode !== 'align' || !Array.isArray(m.c) || m.c.length !== 4) {
      return;
    }
    corners = m.c.map((p) => [+p[0], +p[1]]);
    auto = 'off';
    errorText = '';
    pushSoon();
  },

  /* Search for the board again */
  find() {
    if (!canTune() && mode !== 'empty') {
      return;
    }
    alignRun++;
    userZoom = false;
    mode = 'align';
    restartSearch();
    errorText = '';
    push();
  },

  /* Stop searching, the player sets the corners */
  hand() {
    if (mode !== 'align') {
      return;
    }
    alignRun++;
    auto = 'off';
    errorText = '';
    if (!corners) {
      setDefaultCorners();
    }
    push();
  },

  /* Use the corners */
  apply() {
    if (mode === 'align' && corners) {
      auto = 'off';
      calibrate();
    }
  },

  /* Realign the camera, or change the corners of an alignment that is being checked */
  edit() {
    alignRun++;
    if (mode === 'run') {
      beforeEdit = { act, ready, advanced: { ...advanced }, hw, lens };
      ready = false;
      restartSearch();
      userZoom = false;
      mode = 'align';
    } else if (mode === 'check' || mode === 'empty' || mode === 'refill') {
      mode = 'align';
      auto = 'off';
      corners = cand.corners;
    }
    push();
  },

  /* Start taking a picture of the empty board */
  empty() {
    if (mode === 'check') {
      alignRun++;
      mode = 'empty';
      errorText = '';
      push();
    }
  },

  /* Take the picture of the empty board */
  shoot() {
    if (mode !== 'empty') {
      return;
    }
    const id = ++alignRun;
    return enqueueTask(async () => {
      const img = await freshImage();
      if (id !== alignRun || mode !== 'empty' || !img) {
        return;
      }
      const change = await callVision({ t: 'compare', before: cand.img, after: img, fen: expectedFen() });
      if (id !== alignRun || mode !== 'empty') {
        return;
      }
      if (!change.empty) {
        errorText = change.moved
          ? 'The phone or the board has moved. Put the pieces back and align again.'
          : 'There still seem to be pieces on the board.';
        return push();
      }
      cand.empty = img;
      errorText = '';
      mode = 'refill';
      push();
    });
  },

  /* Give up realigning and return to the alignment used before */
  cancel() {
    if (!beforeEdit) {
      return;
    }
    alignRun++;
    const saved = beforeEdit;
    beforeEdit = null;
    return enqueueTask(async () => {
      await cameraStart;
      if ((saved.lens !== lens || track.readyState !== 'live') && !(await startCamera(lenses[saved.lens]))) {
        beforeEdit = saved; // the player can still go back once the camera works again
        return push();
      }
      act = saved.act;
      await constrain({ ...saved.advanced, ...(capabilities.zoom ? { zoom: saved.hw } : {}) });
      hw = saved.hw;
      view = { ...act.view };
      clearRing();
      ready = true;
      mode = 'run';
      push();
    });
  },

  /* Accept the checked alignment. A running game continues with it. */
  accept() {
    if (mode === 'empty' || mode === 'refill') {
      mode = 'check';
    }
    if (mode !== 'check') {
      return;
    }
    const alignment = cand;
    const g = game;
    act = alignment;
    beforeEdit = null;
    mode = 'run';
    clearRing();
    ready = true;
    touch();
    push();
    return enqueueTask(async () => {
      startEngine();
      await queueDone();
      await callVision({ t: 'accept', empty: alignment.empty });
      logSetup();
      logAlignment();
      logImage('aligned.jpg', alignment.img);
      logImage('empty.jpg', alignment.empty);
      logPhoto('photo.jpg');
      log('position', { fen: g.on ? g.fen : Vision.START, ply: g.moves.length });
      if (!g.on || g.result || g !== game) {
        return;
      }
      const img = await freshImage();
      await callVision({ t: 'resume', img });
      plyImages[g.moves.length] = img;
      const name = 'realigned' + g.moves.length + '.jpg';
      logImage(name, img);
      log('realigned', { ply: g.moves.length, img: name, fen: g.fen });
      g.warn = '';
      push();
    });
  },

  /* Camera setting: k is 'ev' (exposure, value v), 'ae' (automatic exposure), 'fd' (focus distance, value v) or 'af' (autofocus) */
  set(m) {
    if (m.k === 'ev' || m.k === 'ae') {
      changeBrightness(m.k === 'ev' ? m.v : null);
    }
    if (m.k === 'fd') {
      constrain({ focusMode: 'manual', focusDistance: m.v });
    }
    if (m.k === 'af') {
      constrain({ focusMode: 'continuous', focusDistance: undefined });
    }
    pushSoon();
  },

  /* Switch to the next rear camera. If it doesn't open, the one after it, and finally the current one again. */
  async lens() {
    if (!canTune() || lenses.length < 2) {
      return;
    }
    alignRun++;
    const before = lens;
    const next = lenses.map((_, i) => lenses[(before + 1 + i) % lenses.length]);
    if ((await startCamera(...next)) && lens === before && mode === 'align') {
      showError('The other lens did not open.');
    }
  },
  /* Another try after the camera could not be opened */
  restart() {
    if (mode === 'err') {
      return startCamera(lenses[lens], undefined);
    }
  },

  /* Look up the ratings of a chess.com user */
  cc(m) {
    chessCom(m);
  },

  /* Use one of these ratings for a player */
  ccset(m) {
    setRatingFromChessCom(m);
  },

  /* A past game was opened: send its analysis and complete it if positions are missing */
  open(m) {
    archivedGame = store.get('games', []).find((g) => g.date === m.date) || null;
    if (archivedGame) {
      link.send({ t: 'arch', date: archivedGame.date, analysis: archivedGame.analysis });
    }
    think();
  },

  /* Send the past games and the ratings */
  games() {
    link.send({ t: 'games', list: store.get('games', []), players: store.get('players', {}) });
  },

  /* Save the log of game `id` on this phone */
  log(m) {
    return enqueueTask(async () => {
      await saveLog(m.id);
      push();
    });
  },

  /* Alarm resolved: the move was taken back. Drops it and everything after it. */
  undo() {
    const g = game;
    return enqueueTask(async () => {
      await queueDone();
      if (!g.illegal) {
        return;
      }
      const ply = g.illegal.ply;
      log('taken back', { ply });
      g.illegal = null;
      while (g.moves.length >= ply && g.moves.length) {
        const n = g.moves.length;
        const r = await callVision({ t: 'drop', ply: n });
        plyImages.splice(n, 1);
        plyClocks.splice(n, 1);
        applyResult(r, g);
      }
      if (!plyImages[plyImages.length - 1]) {
        const img = await freshImage();
        plyImages[plyImages.length - 1] = img;
      }
      push();
      think();
    });
  },

  /* Alarm resolved: the move was legal after all, keep what was recognized. */
  legal() {
    if (game.illegal) {
      log('marked legal', { ply: game.illegal.ply });
    }
    game.illegal = null;
    push();
    return think();
  },

  /* The clock changed, `d` describes how. Only for the log. */
  clock(m) {
    log('clock', { d: m.d });
  },

  /* First message of a second device with its settings. They only count before the game starts. */
  init(m) {
    if (!game.on && m.cfg) {
      newGame(m.cfg);
    }
    push();
  },

  /* Alarm resolved: the board shows the bot's move, the recognition was wrong. */
  botok() {
    const g = game;
    const alarm = g.illegal;
    if (!alarm || alarm.kind !== 'bot') {
      return;
    }
    log('bot move confirmed', { ply: alarm.ply });
    g.illegal = null;
    return enqueueTask(async () => {
      await queueDone();
      applyResult(await callVision({ t: 'fix', ply: alarm.ply, san: alarm.want }), g);
    });
  },

  /* The warning was read */
  ack() {
    game.warn = '';
    game.slip = false;
    pushSoon();
  },

  /* Start a new game with the settings `cfg`, see newGame() */
  new(m) {
    archiveGame();
    newGame(m.cfg);
    push();
  },

  /* The clock was started: the board shows the starting position. */
  begin() {
    if (game.on && game.moves.length) {
      archiveGame();
      newGame();
      push();
    }
    const g = game;
    const img = stillImage();
    return enqueueTask(async () => {
      if (!ready || !img) {
        g.warn = 'Camera not ready, moves are not being recorded';
        return push();
      }
      const r = await callVision({ t: 'begin', img });
      if (g !== game) {
        return;
      }
      plyImages = [img];
      g.on = true;
      logImage('000.jpg', img);
      logImage('empty.jpg', act.empty);
      logPhoto('photo.jpg');
      logAlignment();
      log('begin', { drift: r.drift, img: '000.jpg' });
      think();
      if (r.drift > 0.45) {
        g.warn = 'The starting position looks different than during the alignment. Did the camera move?';
        g.slip = true;
      }
      push();
    });
  },

  /* A player pressed the clock: `side` 0 white or 1 black, `clk` time left in ms */
  press(m) {
    log('press', { side: m.side, clk: m.clk, on: game.on, ready });
    if (game.on && !game.result && ready && !game.illegal) {
      queue.push({ at: performance.now(), clk: m.clk });
    }
    return processQueue();
  },

  /* The game ended on the clock */
  over(m) {
    const g = game;
    return enqueueTask(async () => {
      await queueDone();
      if (g !== game || g.result) {
        return;
      }
      g.result = m.result;
      g.why = m.why || '';
      updateRatings();
      log('end', { result: g.result, why: g.why, moves: g.moves.map((x) => x.san) });
      archiveGame();
      push();
      think();
    });
  },

  /* Correct move `ply` to `san` */
  fix(m) {
    log('correction', { ply: m.ply, from: game.moves[m.ply - 1] && game.moves[m.ply - 1].san, to: m.san });
    if (game.illegal && game.illegal.ply === m.ply) {
      game.illegal = null;
    }
    return enqueueTask(async () => {
      await moveDone();
      if (game.on) {
        applyResult(await callVision({ t: 'fix', ply: m.ply, san: m.san }));
      }
    });
  },

  /* Delete move `ply`, the clock was pressed without a move */
  drop(m) {
    return enqueueTask(async () => {
      await moveDone();
      if (!game.on) {
        return;
      }
      log('deleted', { ply: m.ply });
      plyClocks.splice(m.ply, 1);
      plyImages.splice(m.ply, 1);
      applyResult(await callVision({ t: 'drop', ply: m.ply }));
    });
  },
};

function onMessage(m) {
  const handler = messageHandlers[m.t];
  return handler && handler(m);
}

/* ---------- Recognizing a move ---------- */

/* Chooses the image that shows the board after a press of the clock: calm and without a hand. Up to three
   such images are merged to reduce noise.
   `from` is the earliest usable time, `max` the time in ms after which the best image so far has to do.
   Returns { img, c: changed area, m: motion, n: merged images, wait: ms since the press }, or null if the
   next press came first during a second look. */
async function pickImage(press, from = press.at - 60, max = 2800) {
  const best = []; // up to five candidates, lowest score first
  let seen = 0; // time of the last image looked at
  let lowScore = 1e9; // best score so far and when it was reached
  let lowScoreAt = 0;
  const before = plyImages[plyImages.length - 1];
  const start = performance.now();
  const isSecondLook = from > press.at;
  const isGood = (x) => x.score < best[0].score + 0.7 && x.motion < 0.03;
  while (true) {
    const now = performance.now();
    const next = queue[1];
    for (const f of ring) {
      if (f.t <= seen || f.t < from || (next && f.t > next.at)) {
        continue;
      }
      seen = f.t;
      // A hand over the board changes a large area, a move only a small one
      const changed = changedArea(before, f.img);
      best.push({ score: changed + f.motion * 25, changed, motion: f.motion, img: f.img });
    }
    best.sort((a, b) => a.score - b.score);
    if (best.length > 5) {
      best.length = 5;
    }
    const top = best[0];
    const goodCount = best.filter(isGood).length;
    if (top && top.score < lowScore - 0.4) {
      lowScore = top.score;
      lowScoreAt = now;
    }
    if (isSecondLook && queue[1]) {
      return null;
    }
    if (top) {
      // Three good images and nothing better for a while
      if (goodCount >= 3 && now - lowScoreAt > 900 && now - press.at > 900) {
        break;
      }
      // The change has the size of a typical move, no need to wait that long
      if (top.changed > 0.3 && top.changed < 5 && goodCount >= 3 && now - press.at > 400) {
        break;
      }
      if (next && now > next.at + 150) {
        break;
      }
      if (now - start > max) {
        break;
      }
    } else if (now - start > max + 1200) {
      const f = ring[ring.length - 1];
      return f ? { img: f.img, c: -1, m: f.motion, n: 1 } : null;
    }
    await sleep(60);
  }
  const top = best[0];
  const good = best.filter(isGood).slice(0, 3);
  return {
    img: good.length === 3 ? median3(good[0].img, good[1].img, good[2].img) : top.img,
    c: +top.changed.toFixed(2),
    m: +top.motion.toFixed(3),
    n: good.length,
    wait: Math.round(performance.now() - press.at),
  };
}

/* Median of three images, byte by byte */
function median3(a, b, c) {
  const out = new Uint8ClampedArray(a.length);
  for (let i = 0; i < out.length; i++) {
    const x = a[i];
    const y = b[i];
    const z = c[i];
    out[i] = x > y ? (y > z ? y : x > z ? z : x) : x > z ? x : y > z ? z : y;
  }
  return out;
}

const threeDigits = (n) => String(n).padStart(3, '0');
const lastMove = (r) => r.moves[r.moves.length - 1] || {};

const MAX_LOOKS = 5; // how often an uncertain move is checked
const LOOK_PAUSE = 400; // ms between these checks, so that hands and shadows can leave the board

/* Logs what the recognition said about half-move `ply`. `look` counts from 1, `frame` comes from pickImage(),
   `ms` is the computing time. */
function logMove(ply, look, frame, r, ms, imageName) {
  const m = lastMove(r);
  log('move', {
    ply,
    look,
    img: imageName,
    san: m.san,
    sure: m.sure,
    margin: m.margin === Infinity ? 99 : +(m.margin || 0).toFixed(2),
    own: +(m.own || 0).toFixed(2),
    odd: r.odd,
    frame: { c: frame.c, m: frame.m, n: frame.n, wait: frame.wait },
    ms,
    dbg: r.dbg,
    fen: r.fen,
  });
}

/* Compares two results for the same move, higher is better: sure moves without an alarm win, then the lead
   over the second best move and how well the move itself fits. */
const resultQuality = (r) => {
  const m = lastMove(r);
  return (
    (m.sure ? 3 : 0) -
    (r.odd && r.odd.kind ? 2 : 0) +
    Math.min(3, m.margin || 0) / 3 +
    Math.min(3, m.own || 0) / 3
  );
};

/* What both looks agree on: the oddity to raise an alarm for, or null if they disagree. */
function confirmedOddity(first, second) {
  const a = first || {};
  const b = second || {};
  const sameMove = a.from === b.from && a.to === b.to;
  if (a.kind && b.kind && (a.kind !== 'illegal' || b.kind !== 'illegal' || sameMove)) {
    return a.kind === 'illegal' ? a : b;
  }
  return null;
}

/* Checks half-move `ply` again with new images, until the recognition is sure, the next press comes or
   MAX_LOOKS is reached. `r` and `img` are result and image of the first look, `want` is the move the bot
   asked for. The first usable image decides about an alarm, the later ones only about the move.
   Returns the best { r, img }, which is also what the recognition goes on with. */
async function lookAgain(g, press, ply, r, img, want) {
  const firstImage = img;
  const firstOdd = r.odd;
  let quality = resultQuality(r);
  let current = img; // the image the recognition has got for this half-move
  let checked = false; // a usable image has been compared with the first one
  r.odd = null;
  for (let look = 2; look <= MAX_LOOKS && !queue[1]; look++) {
    if (look > 2) {
      if ((checked && lastMove(r).sure) || r.odd || waiting) {
        break;
      }
      if (!want) {
        // Show the move already, the players can confirm or correct it in the meantime
        g.checking = ply;
        applyResult(r, g);
      }
      await sleep(LOOK_PAUSE);
    }
    const frame = await pickImage(press, performance.now() - 150, 1200);
    if (g !== game) {
      return { r, img };
    }
    if (!frame || queue[1]) {
      continue;
    }
    // Something moved since the first look: a hand, or the opponent is already playing
    const changed = changedArea(firstImage, frame.img);
    if (changed > 0.6) {
      log('look discarded', { ply, look, c: +changed.toFixed(2) });
      continue;
    }
    const started = performance.now();
    const next = await callVision({ t: 'push', img: frame.img, again: true, expect: want });
    const name = threeDigits(ply) + ' bcde'[look - 1] + '.jpg';
    logMove(ply, look, frame, next, Math.round(performance.now() - started), name);
    logImage(name, frame.img);
    current = frame.img;
    const odd = checked ? null : confirmedOddity(firstOdd, next.odd);
    checked = true;
    const nextQuality = resultQuality(next);
    if (nextQuality >= quality) {
      quality = nextQuality;
      r = next;
      img = frame.img;
    }
    r.odd = odd;
  }
  g.checking = 0;
  if (current !== img) {
    const { odd } = r;
    r = await callVision({ t: 'push', img, again: true, expect: want });
    r.odd = odd;
  }
  return { r, img };
}

/* Evaluates the presses of the clock one after the other. An alarm (game.illegal) empties the queue and
   stops the recognition until the players resolved it. */
async function processQueue() {
  if (working) {
    return;
  }
  working = true;
  ui();
  try {
    while (queue.length) {
      const g = game;
      const press = queue[0];
      const frame = await pickImage(press);
      if (g !== game) {
        break;
      }
      if (!frame) {
        queue.shift();
        continue;
      }
      const ply = plyImages.length;
      const name = threeDigits(ply);
      // The move the bot asked for, if it was the bot's turn
      const want =
        g.bot && (ply - 1) % 2 === g.bot.side && g.bot.move && g.bot.move.ply === ply
          ? g.bot.move.san
          : undefined;
      let started = performance.now();
      let r = await callVision({ t: 'push', img: frame.img, expect: want });
      let img = frame.img;
      logMove(ply, 1, frame, r, Math.round(performance.now() - started), name + '.jpg');
      logImage(name + '.jpg', frame.img);

      // Unsure or against the rules: look again, with new images
      if (
        (!lastMove(r).sure ||
          (r.odd && r.odd.kind) ||
          (want && (lastMove(r).san !== want || lastMove(r).own <= 1.8))) &&
        !queue[1]
      ) {
        plyClocks[ply] = press.clk;
        ({ r, img } = await lookAgain(g, press, ply, r, img, want));
        if (g !== game) {
          break;
        }
      } else if (queue[1]) {
        r.odd = null;
      }

      queue.shift();
      plyImages.push(img);
      if (plyImages.length > 4) {
        plyImages[plyImages.length - 5] = null; // saves memory, only the latest images are needed
      }
      plyClocks[plyImages.length - 1] = press.clk;

      if (want) {
        // The bot's move: does the board show what the bot wanted?
        if (lastMove(r).san === want && lastMove(r).own > 1.8 && !(r.odd && r.odd.kind)) {
          r = await callVision({ t: 'fix', ply, san: want });
        } else {
          const odd = r.odd || {};
          g.illegal = {
            ply,
            kind: 'bot',
            want,
            seen:
              odd.kind === 'illegal'
                ? { piece: odd.piece, from: odd.from, to: odd.to }
                : lastMove(r).sure
                  ? { san: lastMove(r).san }
                  : null,
            none: odd.kind === 'none',
            white: ply % 2 === 1,
          };
          log('bot move wrong', { ply, want, seen: lastMove(r).san, odd });
          queue = [];
        }
      } else if (r.odd && r.odd.kind) {
        const odd = r.odd;
        g.illegal = {
          ply,
          kind: odd.kind, // 'illegal' a piece moved against the rules, 'none' no legal move fits
          from: odd.from,
          to: odd.to,
          piece: odd.piece,
          why: odd.why,
          still: odd.tot < 0.6, // hardly anything changed on the board
          white: ply % 2 === 1,
        };
        log('alarm', { ply, odd });
        queue = [];
      }
      applyResult(r, g);
    }
  } catch (e) {
    console.error(e);
    log('error', { m: String(e.stack || e) });
    game.warn = 'Recognition error: ' + e.message;
    game.checking = 0;
    queue = [];
    push();
  }
  working = false;
  ui();
  think();
}

/* Takes over the moves the recognition returned and checks whether they end the game. */
function applyResult(r, g = game) {
  if (g !== game) {
    return;
  }
  const before = g.moves;
  g.moves = r.moves.map((m, i) => ({
    san: m.san,
    sure: m.sure,
    fixed: m.fixed,
    clk: plyClocks[i + 1] ?? null,
  }));
  g.fen = r.fen;
  // Keep the candidates of earlier moves that are still uncertain
  g.alts = g.alts.map((alts, i) => {
    const move = g.moves[i - 1];
    return move && !move.sure && before[i - 1] && before[i - 1].san === move.san ? alts : null;
  });
  if (r.alts && r.alts.length) {
    g.alts[g.moves.length] = r.alts;
  }
  if (r.move > 40) {
    g.warn = 'Did the camera move? Tap to realign';
    g.slip = true;
  }
  archiveGame(); // after every move, so that nothing is lost if the app gets closed
  if (r.bad != null) {
    g.warn = 'The game no longer fits from move ' + ((r.bad + 1) >> 1) + ' on. Please check the move list.';
    g.slip = false;
  }
  const end = endOnBoard(new Chess(r.fen));
  if (g.result && BOARD_ENDS.includes(g.why) && (!end || end.why !== g.why || end.result !== g.result)) {
    // A correction removed the end of the game, so it goes on
    revertRatings();
    g.result = null;
    g.why = '';
    archiveGame();
  }
  if (end && !g.result && !g.illegal && g.moves.length && g.moves[g.moves.length - 1].sure) {
    g.result = end.result;
    g.why = end.why;
    updateRatings();
    log('end', { result: g.result, why: g.why, moves: g.moves.map((x) => x.san) });
    archiveGame();
  }
  push();
  think();
}

/* Reasons that follow from the position alone. Only these can be taken back by a correction. */
const BOARD_ENDS = ['Checkmate', 'Stalemate', 'Insufficient material'];

/* Result and reason if the game is over in this position, otherwise null */
function endOnBoard(chess) {
  if (chess.isCheckmate()) {
    return { result: chess.turn() === 'w' ? '0-1' : '1-0', why: 'Checkmate' };
  }
  if (chess.isStalemate() || chess.isInsufficientMaterial()) {
    return { result: '1/2-1/2', why: chess.isStalemate() ? 'Stalemate' : 'Insufficient material' };
  }
  return null;
}

/* Saves the log of a game (default: the current one) to the downloads of this phone. */
async function saveLog(id) {
  id = String(id || game.date);
  await flushLog();
  game.note = window.App && App.saveLog ? App.saveLog(id, false) : 'Saving only works in the app.';
}

/* ---------- Live view for the second device ---------- */

const LIVE_INTERVAL = 170; // ms between two images
let gameOutline = null; // outline pixels of the current position
let gameOutlineFen = -1; // position they belong to

let sentOutline = null; // outline the worker for the live view has got

/* Uploads an image if the second device asks for them, with the expected pieces outlined. */
async function sendLiveImage() {
  if (!W || performance.now() - lastViewRequest > 4000 || v.readyState < 2) {
    return;
  }
  try {
    const scale = 800 / Math.max(W, H);
    const w = Math.round(W * scale);
    const h = Math.round(H * scale);
    const usedView = { ...view };
    let outline = null;
    if (mode === 'check' && cand) {
      outline = cand.outline;
    } else if ((mode === 'empty' || mode === 'refill') && cand) {
      outline = mode === 'refill' ? cand.outline : null;
    } else if (mode === 'run' && act && !working) {
      if (game.fen !== gameOutlineFen) {
        gameOutlineFen = game.fen;
        gameOutline = await callVision({ t: 'outline', fen: game.fen }).catch(() => null);
      }
      outline = gameOutline;
    }
    const extra = { quality: 0.72 };
    if (outline !== sentOutline) {
      extra.outline = outline && { pixels: outline, width: W };
    }
    const blob = await grabImage(w, h, usedView, prepareLiveImage, extra);
    sentOutline = outline;
    await fetch('/api/frame?role=cam', {
      method: 'POST',
      body: blob,
      headers: { 'X-View': [usedView.z, usedView.cx, usedView.cy].join() },
    });
  } catch (e) {}
}

// If an image takes longer than the interval, the next one follows at once. A fixed timer would skip a turn.
(async () => {
  while (true) {
    const started = performance.now();
    await sendLiveImage();
    await sleep(Math.max(20, started + LIVE_INTERVAL - performance.now()));
  }
})();

/* ---------- Players and Elo ratings ----------
   store 'players': { <name>: { elo, games, cc: { user, kind, elo, at } } }, `cc` only with a rating taken
   from chess.com */

const START_ELO = 1000;
const CHESSCOM_RATINGS = [
  ['rapid', 'Rapid'],
  ['blitz', 'Blitz'],
  ['bullet', 'Bullet'],
  ['daily', 'Daily'],
];

/* Asks for the public ratings of a chess.com user (through the server in the app) and sends them to the
   second device, where the player picks one as a starting value. */
async function chessCom(m) {
  const user = String(m.user || '')
    .trim()
    .replace(/^@/, '');
  const answer = { t: 'cc', side: m.side, user };
  let r;
  try {
    r = await fetch('/api/chesscom?role=cam&u=' + encodeURIComponent(user));
  } catch (e) {
    return link.send({ ...answer, err: 'The camera phone cannot be reached right now.' });
  }
  log('chess.com', { status: r.status });
  if (r.status !== 200) {
    return link.send({
      ...answer,
      err:
        r.status === 404
          ? 'This username does not exist on chess.com.'
          : r.status === 503
            ? 'The camera phone has no internet connection right now.'
            : 'chess.com is not responding right now. Please try again later.',
    });
  }
  let stats = {};
  try {
    stats = await r.json();
  } catch (e) {}
  const list = CHESSCOM_RATINGS.map(([key, kind]) => {
    const last = stats['chess_' + key] && stats['chess_' + key].last;
    return last && Number.isFinite(last.rating) ? { kind, elo: Math.round(last.rating) } : null;
  }).filter(Boolean);
  link.send({ ...answer, list, err: list.length ? '' : 'This account has no chess.com rating yet.' });
}

/* Gives player `name` a chess.com rating. `old` is the name typed before, it is removed if unused. */
function setRatingFromChessCom(m) {
  const name = String(m.name || '')
    .trim()
    .slice(0, 20);
  const elo = Math.round(+m.elo);
  if (!name || !(elo >= 100 && elo <= 4000)) {
    return;
  }
  const players = store.get('players', {});
  if (m.old && m.old !== name && players[m.old] && !players[m.old].games) {
    delete players[m.old];
  }
  players[name] = {
    games: 0,
    ...players[name],
    elo,
    cc: {
      user: String(m.user || '').slice(0, 30),
      kind: String(m.kind || '').slice(0, 12),
      elo,
      at: Date.now(),
    },
  };
  store.set('players', players);
  log('elo from chess.com', { elo, kind: m.kind });
  push();
}

/* Elo of side i (0 white, 1 black), null for a player without a name */
function eloOf(i) {
  if (game.bot && game.bot.side === i) {
    return game.bot.elo;
  }
  const name = game.names[i];
  const player = name && store.get('players', {})[name];
  return name ? (player ? player.elo : START_ELO) : null;
}

function playerInfo() {
  return [0, 1].map((i) =>
    game.bot && game.bot.side === i
      ? { name: 'Bot', elo: game.bot.elo, bot: true }
      : { name: game.names[i], elo: eloOf(i) },
  );
}

/* Usual Elo formula. The rating changes faster during the first ten games, unless it came from chess.com. */
function updateRatings() {
  const g = game;
  if (g.rating || !g.result || g.moves.length < 4) {
    return;
  }
  const elos = [eloOf(0), eloOf(1)];
  if (elos[0] === null || elos[1] === null || (g.names[0] === g.names[1] && !g.bot)) {
    return;
  }
  const players = store.get('players', {});
  const whiteScore = g.result === '1-0' ? 1 : g.result === '0-1' ? 0 : 0.5;
  const changes = [null, null];
  for (const i of [0, 1]) {
    if (g.bot && g.bot.side === i) {
      continue;
    }
    const name = g.names[i];
    const player = players[name] || { elo: START_ELO, games: 0 };
    const expected = 1 / (1 + 10 ** ((elos[1 - i] - elos[i]) / 400));
    const factor = player.games < 10 && !player.cc ? 40 : 20;
    const change = Math.round(factor * ((i ? 1 - whiteScore : whiteScore) - expected));
    players[name] = { ...player, elo: Math.max(100, player.elo + change), games: player.games + 1 };
    changes[i] = { name, from: player.elo, to: players[name].elo };
  }
  store.set('players', players);
  g.rating = changes;
  log('elo', { rating: changes });
}

/* Undoes updateRatings() for the current game. */
function revertRatings() {
  const g = game;
  if (!g.rating) {
    return;
  }
  const players = store.get('players', {});
  for (const change of g.rating) {
    if (change && players[change.name]) {
      players[change.name].elo -= change.to - change.from;
      players[change.name].games--;
    }
  }
  store.set('players', players);
  g.rating = null;
}

/* ---------- Stockfish: analysis and bot ---------- */

let sf = null; // worker with Stockfish, talks the UCI protocol, one line per message. See startEngine()
let archivedGame = null; // past game whose missing analysis is being completed
let sfReady = false;
let job = null; // what Stockfish is computing: { fen, game, archived } or { bot, fen, game, elo, started }
let lastScore = null; // latest score of the job from the view of the side to move: { cp } or { mate }
let botLines = []; // candidate moves for the bot, best first: { uci, v: score in centipawns }

/* Starts Stockfish if it is not running yet. Loading it takes a lot of computing time, so this waits until the
   camera is aligned or there is something to analyze. */
function startEngine() {
  if (sf) {
    return;
  }
  sf = new Worker('stockfish-19-lite-single.js');
  sf.onmessage = onEngineMessage;
  sf.onerror = () => {
    game.warn = 'Stockfish does not start';
    push();
  };
  sf.postMessage('uci');
}

function onEngineMessage(e) {
  const text = String(e.data);
  if (text === 'uciok') {
    sf.postMessage('setoption name Hash value 32');
    sf.postMessage('isready');
  }
  if (text === 'readyok') {
    sfReady = true;
    think();
  }
  if (!job) {
    return;
  }
  const score = text.match(/^info .*\bscore (cp|mate) (-?\d+)/);
  if (score && !/bound/.test(text)) {
    lastScore = score[1] === 'mate' ? { mate: +score[2] } : { cp: +score[2] };
  }
  if (job.bot) {
    const pv = text.match(/\bmultipv (\d+) .*?\bpv (\S+)/);
    if (pv && lastScore) {
      botLines[pv[1] - 1] = {
        uci: pv[2],
        v:
          lastScore.mate != null
            ? Math.sign(lastScore.mate || -1) * (2000 - Math.abs(lastScore.mate))
            : lastScore.cp,
      };
    }
  }
  if (text.startsWith('bestmove')) {
    const done = job;
    const finalScore = lastScore || { cp: 0 };
    job = null;
    lastScore = null;
    finishJob(done, text.split(' ')[1], finalScore);
  }
}

/* Uses the result of a job and starts the next one. `best` is the best move in UCI notation. */
function finishJob(done, best, score) {
  if (done.bot) {
    if (!done.cancel && done.game === game) {
      botPlay(done, best);
    }
    think();
    return;
  }
  if (done.cancel) {
    think();
    return;
  }
  const result = { best: best === '(none)' ? null : best };
  const sign = done.fen.split(' ')[1] === 'w' ? 1 : -1; // to white's point of view
  if (score.mate != null) {
    result.mate = score.mate === 0 ? 0 : score.mate * sign;
  } else {
    result.cp = score.cp * sign;
  }
  if (done.archived) {
    const past = done.archived;
    const games = store.get('games', []);
    const stored = games.find((g) => g.date === past.date);
    if (stored) {
      stored.analysis = { ...stored.analysis, [done.fen]: result };
      store.set('games', games);
    }
    past.analysis = { ...past.analysis, [done.fen]: result };
    rv.patch(past.date, past.analysis);
    link.send({ t: 'arch', date: past.date, analysis: { [done.fen]: result } });
    think();
    return;
  }
  if (done.game === game) {
    game.analysis[done.fen] = result;
  }
  pushSoon();
  if (!think() && game.result) {
    archiveGame();
  }
}

/* True if it is the bot's turn in a certain position and it has not chosen a move yet. */
function botNeeded() {
  const g = game;
  const bot = g.bot;
  if (!bot || !g.on || g.result || g.illegal || working || g.moves.length % 2 !== bot.side) {
    return false;
  }
  const last = g.moves[g.moves.length - 1];
  if (last && !last.sure) {
    return false;
  }
  return !(bot.move && bot.move.fen === g.fen);
}

/* Normally distributed random number */
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

/* Chooses a deliberately inaccurate move for a bot below 1320 Elo, where Stockfish has no setting of its
   own: the weaker the bot, the more often it plays a random move and the more noise is added to the scores.
   `lines` are the candidates { uci, v }. Returns a move in UCI notation, or null without candidates. */
function weakPick(lines, elo, fen) {
  // [Elo, weakness], values in between are interpolated
  const table = [
    [400, 3],
    [700, 1.45],
    [950, 1],
    [1140, 0.6],
    [1320, 0.4],
  ];
  const i = elo < 700 ? 0 : elo < 950 ? 1 : elo < 1140 ? 2 : 3;
  const lower = table[i];
  const upper = table[i + 1];
  const weakness = lower[1] + ((upper[1] - lower[1]) * (elo - lower[0])) / (upper[0] - lower[0]);
  const legalMoves = new Chess(fen).moves({ verbose: true });
  if (Math.random() < Math.min(0.6, 0.01 + 0.09 * weakness * weakness)) {
    const m = legalMoves[(Math.random() * legalMoves.length) | 0];
    return m.from + m.to + (m.promotion || '');
  }
  let best = null;
  for (const line of lines) {
    if (line) {
      const score = Math.max(-1200, Math.min(1200, line.v)) + gauss() * (45 + 300 * weakness ** 1.3);
      if (!best || score > best[0]) {
        best = [score, line.uci];
      }
    }
  }
  return best && best[1];
}

/* Announces the bot's move. The player executes it on the board, processQueue() checks it. */
function botPlay(done, best) {
  const g = game;
  if (g.fen !== done.fen) {
    return;
  }
  const uci = (done.elo < 1320 && weakPick(botLines, done.elo, done.fen)) || best;
  const chess = new Chess(done.fen);
  let m;
  try {
    m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch (e) {
    return;
  }
  g.bot.move = {
    ply: g.moves.length + 1,
    fen: done.fen,
    san: m.san,
    from: m.from,
    to: m.to,
    piece: m.piece,
    white: m.color === 'w',
    captured: m.captured || null,
    flags: m.flags,
    promotion: m.promotion || null,
    ms: Math.max(1000, Math.round(performance.now() - done.started)), // thinking time for the bot's clock
  };
  log('bot', { ply: g.bot.move.ply, san: m.san, elo: done.elo });
  push();
}

let replayed = { key: '', fens: [] }; // the last result of positionsOf()

/* All positions of a game as FEN. Replaying a long game is slow and this is asked for after every analyzed
   position, so the last result is kept. */
function positionsOf(moves) {
  const key = moves.map((m) => m.san).join(' ');
  if (!replayed.fens.length || replayed.key !== key) {
    const chess = new Chess();
    const fens = [chess.fen()];
    for (const m of moves) {
      try {
        chess.move(m.san);
      } catch (e) {
        break;
      }
      fens.push(chess.fen());
    }
    replayed = { key, fens };
  }
  return replayed.fens;
}

/* Positions of a game that have no analysis yet, in the order of the game */
const missingPositions = (moves, analysis) => positionsOf(moves).filter((fen) => !analysis[fen]);

function startAnalysis(newJob) {
  job = newJob;
  lastScore = null;
  sf.postMessage('setoption name MultiPV value 1');
  sf.postMessage('setoption name UCI_LimitStrength value false');
  sf.postMessage('position fen ' + newJob.fen);
  sf.postMessage('go movetime 900');
}

/* Gives Stockfish the next job if it is idle: first the bot's move, which also interrupts an analysis, then
   the current game, then a past one. Returns false if there is nothing left to do. */
function think() {
  if (!sfReady) {
    startEngine();
    return true;
  }
  if (botNeeded()) {
    if (job) {
      if (!job.bot && !job.cancel) {
        job.cancel = true;
        sf.postMessage('stop');
      }
      return true;
    }
    // Stockfish limits its own strength from 1320 Elo on, below that weakPick() chooses
    const elo = game.bot.elo;
    job = { bot: true, fen: game.fen, game, elo, started: performance.now() };
    lastScore = null;
    botLines = [];
    sf.postMessage('setoption name MultiPV value ' + (elo < 1320 ? 14 : 1));
    sf.postMessage('setoption name UCI_LimitStrength value ' + (elo >= 1320));
    if (elo >= 1320) {
      sf.postMessage('setoption name UCI_Elo value ' + elo);
    }
    sf.postMessage('position fen ' + game.fen);
    sf.postMessage(elo < 1320 ? 'go depth ' + (elo < 800 ? 4 : 7) : 'go movetime 700');
    return true;
  }
  if (job || working) {
    return true; // the recognition gets the processor for itself, processQueue() calls this again
  }
  const missing = game.moves.length ? missingPositions(game.moves, game.analysis) : [];
  if (missing.length) {
    // With a live evaluation the latest position matters most
    startAnalysis({ fen: game.live ? missing[missing.length - 1] : missing[0], game });
    return true;
  }
  if (archivedGame) {
    const missingThere = missingPositions(archivedGame.moves, archivedGame.analysis);
    if (missingThere.length) {
      startAnalysis({ fen: missingThere[0], game: null, archived: archivedGame });
    } else {
      archivedGame = null;
    }
  }
  return false;
}

/* ---------- Display of this phone ---------- */

let urls = []; // addresses of the clock page in the local network, best one first
let code = ''; // six digits that can be typed instead of scanning the QR code
let showQr = false; // true if the QR code stays visible although a device is connected
let lastTouch = performance.now();
let dark = false; // true while the display is black to save power
let wokenAt = 0; // when it was last switched back on
let shownButtons = ''; // buttons in the bar as JSON, see ui()

/* Asks the server for the addresses, they change with the network. */
async function getUrls() {
  try {
    const r = await (await fetch('/api/urls?role=cam')).json();
    if (r.u.join() !== urls.join() || r.c !== code) {
      urls = r.u;
      code = r.c;
      ui();
    }
  } catch (e) {}
}
getUrls();
setInterval(() => {
  if (peers < 1) {
    getUrls();
  }
}, 3000);

/* Wakes the display and keeps it on for a while. */
const touch = () => {
  lastTouch = performance.now();
  setDark(false);
};

function setDark(d) {
  if (d === dark) {
    return;
  }
  dark = d;
  if (!d) {
    wokenAt = performance.now();
  }
  $('dark').hidden = !d;
  if (window.App && App.dim) {
    App.dim(d);
  }
  renderUpdate();
}

addEventListener('pointerdown', touch, true);
$('dark').addEventListener('click', (e) => e.stopPropagation());

// Go dark after eight seconds without a touch, but only if everything is set up and nothing is open
setInterval(() => {
  if (
    mode === 'run' &&
    peers > 0 &&
    !rv.opened &&
    !document.querySelector('.gl') &&
    !updateBusy() &&
    performance.now() - lastTouch > 8000
  ) {
    setDark(true);
  } else if (peers < 1 || mode !== 'run') {
    setDark(false);
  }
}, 500);

/* Fills the QR code and the address to type for `url`. */
function renderQr(url) {
  const box = $('qr').querySelector('.code');
  box.hidden = !url;
  $('alt').hidden = !url;
  if (!url || box.dataset.u === url + code) {
    return;
  }
  box.dataset.u = url + code;
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  const bold = (text) => {
    const b = document.createElement('b');
    b.textContent = text;
    return b;
  };
  $('alt').textContent = '';
  $('alt').append(
    'Laptop or no scanner? Open ',
    bold(url.replace(/^http:\/\//, '').replace(/\/\?.*/, '')),
    ' in a browser and enter the code ',
    bold(code.replace(/(...)(...)/, '$1 $2')),
    '.',
  );
}

/* Shows the current state: heading, text, QR code, buttons and update notice. */
function ui() {
  let title;
  let text;
  let isWarning = false;
  const buttons = []; // [id, label, 1 for the primary button]
  const qrVisible = peers < 1 || showQr;
  if (qrVisible) {
    title = 'Connect a second device';
    text = urls.length
      ? 'Scan the code with a phone or tablet. Both devices must be on the same Wi-Fi. If there is none, turn on the hotspot here and connect the other device to it.'
      : 'No Wi-Fi found. Connect this phone to Wi-Fi or turn on its hotspot.';
  } else if (mode === 'run') {
    title = game.result ? 'Game over' : game.on ? 'Game in progress' : 'Ready';
    text = 'The screen will go dark in a moment. Tap to wake it. Keep the app open.';
  } else {
    title = 'Connected';
    text =
      'Place the phone so that the whole board is in the picture. You do everything else on the other device.';
  }
  if (mode === 'err') {
    text = errorText;
    isWarning = true;
    buttons.push(['cam', 'Restart camera', 1]);
  }
  $('qr').hidden = !qrVisible;
  renderQr(urls[0]);
  $('ti').textContent = title;
  $('tx').textContent = text;
  $('tx').className = isWarning ? 'warn' : '';
  if (peers > 0) {
    buttons.push(['qr', showQr ? 'Hide QR code' : 'Show QR code']);
  }
  if (game.moves.length) {
    buttons.push(['now', 'View game']);
  }
  buttons.push(['old', 'Past games']);
  if (canUpdate && !gameRunning()) {
    buttons.push(['update', 'Check for updates']);
  }
  // Only rebuild the bar if something changed, a button replaced during a tap would miss the click
  const key = JSON.stringify(buttons);
  if (key !== shownButtons) {
    shownButtons = key;
    $('btns').textContent = '';
    for (const [id, label, primary] of buttons) {
      const b = document.createElement('button');
      b.textContent = label;
      b.dataset.b = id;
      if (primary) {
        b.className = 'pri';
      }
      $('btns').append(b);
    }
  }
  renderUpdate();
}

$('btns').onclick = (e) => {
  const button = e.target.closest('button');
  if (!button) {
    return;
  }
  const id = button.dataset.b;
  if (id === 'cam') {
    messageHandlers.restart();
  }
  if (id === 'qr') {
    showQr = !showQr;
    ui();
  }
  if (id === 'now') {
    rv.open(game);
  }
  if (id === 'old') {
    GamesList(store.get('games', []), store.get('players', {}), (g) =>
      g.date === game.date ? rv.open(game) : rv.open(g, 0),
    );
  }
  if (id === 'update') {
    checkForUpdate();
  }
};

/* Back button of Android: closes open views first. Returns false if there was nothing to close. */
window.goBack = () => {
  if (rv.opened) {
    rv.close();
    return true;
  }
  const list = document.querySelector('.gl');
  if (list) {
    list.remove();
    return true;
  }
  return false;
};

/* ---------- Update notice (only inside the Android app) ----------
   The app looks for a newer release once at the start and when the player asks for it. It reports every step
   through window.onUpdate(). The card stays hidden during a game and while the display is dark, and appears
   as soon as the game is over. */

const canUpdate = !!(window.App && App.checkUpdate);
const NOTES_LINES = 6; // how much of the release notes the card shows
const NOTES_LENGTH = 300;

/* Last report of the app: { state, manual, version, notes, url, percent, message }, null if there is nothing
   to show. States: available, none, downloading, ready, installing, error. */
let update = null;
let shownUpdate = null; // the report the card was built for
let postponed = false; // true after "Later", hides automatic reports until the next start of the app
let retryUpdate = checkForUpdate; // what "Try again" does: the step that was started last

const gameRunning = () => game.on && !game.result;

/* While this is true the display must stay on, Android may open a dialog of its installer. */
const updateBusy = () => !!update && (update.state === 'downloading' || update.state === 'installing');

function checkForUpdate() {
  retryUpdate = checkForUpdate;
  App.checkUpdate(true);
}

function installUpdate() {
  if (gameRunning()) {
    return;
  }
  retryUpdate = installUpdate;
  App.installUpdate();
}

window.onUpdate = (report) => {
  if (postponed && report.state === 'available' && !report.manual) {
    return;
  }
  if (report.state === 'ready' && !gameRunning()) {
    App.commitUpdate();
    return;
  }
  update = report;
  if (updateBusy()) {
    touch(); // the display may have gone dark before the download started
  } else {
    lastTouch = performance.now(); // if the display is on, it stays on long enough to read the card
  }
  renderUpdate();
};

function closeUpdate() {
  update = null;
  renderUpdate();
}

/* The first lines of the release notes, cut at a word if they are too long */
function shortNotes(notes) {
  const lines = String(notes || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const text = lines.slice(0, NOTES_LINES).join('\n');
  if (text.length > NOTES_LENGTH) {
    return text.slice(0, NOTES_LENGTH).replace(/\s+\S*$/, '') + '…';
  }
  return lines.length > NOTES_LINES ? text + '\n…' : text;
}

/* Shows, hides or rebuilds the card. Runs after every change of the game, the display or the update. */
function renderUpdate() {
  const card = $('update');
  card.hidden = !update || gameRunning() || dark;
  if (card.hidden || update === shownUpdate) {
    return;
  }
  shownUpdate = update;
  const { state, version, notes, url, percent, message } = update;
  card.textContent = '';
  const add = (tag, text, className) => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = className || '';
    card.append(el);
    return el;
  };
  // The tap that wakes the display also clicks what appears below the finger, that must not count
  const addButtons = (...buttons) => {
    const row = add('div', '', 'acts');
    for (const [label, onclick, className] of buttons) {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = className || '';
      b.onclick = () => {
        if (performance.now() - wokenAt > 500) {
          onclick();
        }
      };
      row.append(b);
    }
  };
  if (state === 'available') {
    add('h2', 'ChessCam ' + version + ' is available');
    if (shortNotes(notes)) {
      add('p', shortNotes(notes), 'notes');
    }
    const later = () => {
      postponed = true;
      closeUpdate();
    };
    addButtons(
      ['Update now', installUpdate, 'pri'],
      ['Later', later],
      ["What's new", () => App.openUrl(url)],
    );
  } else if (state === 'downloading') {
    const done = Math.max(0, Math.min(100, Math.round(percent) || 0));
    add('p', 'Downloading update… ' + done + ' %');
    const bar = document.createElement('i');
    bar.style.width = done + '%';
    add('div', '', 'bar').append(bar);
  } else if (state === 'ready') {
    // Only if a game was started during the download, see onUpdate()
    add('h2', 'ChessCam ' + version + ' is ready to install');
    addButtons(['Install now', () => App.commitUpdate(), 'pri'], ['Later', closeUpdate]);
  } else if (state === 'installing') {
    add('p', 'Installing… Android may ask you to confirm. Open ChessCam again afterwards.');
  } else if (state === 'error') {
    add('p', message || 'The update did not work.');
    addButtons(['Try again', retryUpdate, 'pri'], ['Close', closeUpdate]);
  } else if (state === 'none') {
    add('p', 'You have the latest version (' + VERSION + ').');
    const shown = update;
    setTimeout(() => {
      if (update === shown) {
        closeUpdate();
      }
    }, 5000);
  }
}

/* ---------- Start ---------- */

ui();
startCamera();
if (canUpdate) {
  App.checkUpdate(false);
}
