/* Checks that the WebAssembly loops (kernels.js) and the JavaScript ones in vision.js and find.js give
   exactly the same results: finds a drawn board, calibrates and plays a short game on it, once with each of
   them. Images, scores and positions must be equal to the last bit.

     node kernels.js

   Run it after every change of kernels.c or of these loops. It takes a few seconds and needs no photos. */
const crypto = require('crypto');
const { Chess } = require('../www/chess.js');
const Vision = require('../www/find.js');
const kernels = Vision.kernels;

const MOVES = ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5'];
// Board corners (a1, h1, h8, a8) as fractions of the image, and the color classes of Vision, 0 = background
const CORNERS = [
  [0.1, 0.78],
  [0.9, 0.8],
  [0.79, 0.3],
  [0.2, 0.29],
];
const COLORS = [
  [70, 95, 90],
  [205, 185, 150],
  [125, 90, 65],
  [235, 225, 200],
  [45, 40, 42],
];

/* Camera image (RGBA) of a position. shift: movement in pixels, gain: brightness, seed: of the noise */
function draw(w, h, fen, { shift = [0, 0], gain = 1, seed = 1 } = {}) {
  const vision = new Vision(w, h);
  const corners = CORNERS.map(([x, y]) => [x * w + shift[0], y * h + shift[1]]);
  const g = vision.build(vision.geometry(corners, 0, 0.8, 1.05), true);
  const pieces = new Chess(fen).board().reverse().flat();
  const board = pieces.map((p) => p && (p.color === 'w' ? p.type.toUpperCase() : p.type));
  const labels = vision.render(g, board);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const color = COLORS[labels[p] ? (labels[p] & 128 ? 3 : 4) : g.ground[p]];
    for (let c = 0; c < 3; c++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      rgba[p * 4 + c] = color[c] * gain + (seed / 2 ** 32 - 0.5) * 24;
    }
  }
  return rgba;
}

/* Everything in a result as text. Long lists of numbers are replaced by a hash of their bytes. */
const textOf = (result) =>
  JSON.stringify(result, (key, value) => {
    if (ArrayBuffer.isView(value)) {
      const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      return crypto.createHash('sha1').update(bytes).digest('hex');
    }
    return value;
  });

const positions = [Vision.START];
const chess = new Chess();
for (const san of MOVES) {
  chess.move(san);
  positions.push(chess.fen());
}
const images = positions.map((fen, i) =>
  draw(480, 640, fen, { shift: [(i % 3) * 1.4, -(i % 2) * 2.3], gain: 1 - 0.07 * (i % 4), seed: i + 1 }),
);
const large = draw(720, 960, Vision.START);
const sizes = [
  [1, 5],
  [5, 1],
  [37, 21],
  [483, 335],
];

/* RGB image with everything from almost black to overexposed */
const wavy = (w, h, seed) =>
  Uint8ClampedArray.from(
    { length: w * h * 3 },
    (_, i) => 128 + 150 * Math.sin(i / 5000 + Math.sin(i * seed)),
  );

/* Results of all methods of an Aligner. Here the whole image counts, so most shifts lead out of it. */
function align(old, img, w, h) {
  const { Aligner } = Vision.kernels || Vision;
  const grid = 12;
  const pixels = new Aligner({
    old,
    bg: old.map((v) => v + 9),
    since: Uint16Array.from({ length: w * h }, (_, p) => p % 5),
    labels: Uint8Array.from({ length: w * h }, (_, p) => (p >> 4) % 3),
    k: 3,
    roi: Int32Array.from({ length: w * h }, (_, p) => p),
    w,
    h,
    grid,
    cell: Math.ceil(Math.max(w, h) / grid),
  });
  const results = [];
  const shifts = [
    [0, 0],
    [3, -2],
    [-12, 12],
    [w - 2, 1],
  ];
  const measure = () =>
    shifts.map(([dx, dy]) => {
      const { cells, casts } = pixels.light(dx, dy);
      return [pixels.difference(dx, dy, Infinity), [...cells], [...casts]];
    });
  pixels.use(img);
  results.push(measure());
  pixels.warp([1.02, 0.01, -4, -0.015, 0.99, 3, 0.00002, -0.00003, 1]);
  results.push(measure());
  const across = Float64Array.from({ length: grid * w }, (_, i) => Math.sin(i / 50) / 2);
  const rows = Array.from({ length: h }, (_, y) => [y % (grid - 1), (y % 7) / 7]);
  results.push(shifts.map(([dx, dy]) => pixels.apply(dx, dy, across, rows, [1.1, 1, 0.9])));
  return results;
}

/* Runs everything and returns a list of [name of the step, result as text] */
function run() {
  const steps = [];
  const add = (name, result) => steps.push([name, textOf(result)]);
  for (const [w, h] of sizes) {
    add(`prep ${w}x${h}`, new Vision(w, h).prep(large.subarray(0, w * h * 4)));
  }
  for (const wide of [false, true]) {
    const finder = new Vision(720, 960, { wide });
    add(`find, wide ${wide}`, finder.find(finder.prep(large)));
  }
  const vision = new Vision(480, 640);
  const state = ({ S, info, refCorners, bg, since, steps: list }) => [S, info, refCorners, bg, since, list];
  const prepared = images.map((rgba) => vision.prep(rgba));
  const corners = vision.refine(
    prepared[0],
    CORNERS.map(([x, y]) => [x * 480 + 4, y * 640 - 3]),
  );
  add('refine', corners);
  add('align', align(wavy(480, 640, 1), wavy(480, 640, 2), 480, 640));
  vision.calibrate(prepared[0], corners);
  add('calibrate', [vision.g, state(vision)]);
  add('compare', vision.compare(prepared[0], prepared[1], Vision.START));
  vision.begin(prepared[0]);
  add('begin', state(vision));
  let played;
  prepared.slice(1).forEach((img, i) => {
    played = vision.push(img).moves.map((move) => move.san);
    add(`push ${MOVES[i]}`, state(vision));
  });
  return { steps, played: played.join(' ') };
}

if (!kernels) {
  console.log('Error: the WebAssembly module could not be loaded');
  process.exit(1);
}
const results = [kernels, null].map((value) => {
  Vision.kernels = value;
  const started = performance.now();
  const result = run();
  console.log(value ? 'WebAssembly' : 'JavaScript', Math.round(performance.now() - started), 'ms');
  return result;
});
const different = results[0].steps.filter(([, text], i) => text !== results[1].steps[i][1]);
for (const [name] of different) {
  console.log('Error: different results in step', name);
}
if (results[0].played !== MOVES.join(' ')) {
  console.log('Error: wrong moves', results[0].played);
}
if (different.length || results[0].played !== MOVES.join(' ')) {
  process.exit(1);
}
console.log(`All ${results[0].steps.length} steps are equal`);
