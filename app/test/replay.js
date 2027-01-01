/* Evaluates the images of a recorded game again.

     node replay.js <folder> ["true moves"]

   The folder is an unpacked log: log.jsonl plus the images 000.jpg (start position), 001.jpg, ... and
   optionally empty.jpg. The moves are in SAN, separated by spaces. If they are given, wrong results are
   corrected before the next move, and the exit code is 1. A move with a question mark, for example "e4?", was
   not finished yet in its picture: it is corrected too, but not counted. The moves the bot wanted are known, as in the app.
   VD: folder with another version of vision.js and find.js. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const Vision = require(path.resolve(process.env.VD || path.join(__dirname, '../www'), 'find.js'));

const [, , folder, moveList] = process.argv;
if (!folder) {
  console.log('Usage: node replay.js <folder> ["true moves"]');
  process.exit(1);
}
const truth = moveList ? moveList.trim().split(/\s+/) : null;

const DECODE = `
import sys
from PIL import Image
sys.stdout.buffer.write(Image.open(sys.argv[1]).convert("RGB").tobytes())
`;
const readImage = (name) =>
  Uint8ClampedArray.from(
    execFileSync('python3', ['-c', DECODE, path.join(folder, name)], { maxBuffer: 1e8 }),
  );

// Size, zoom and corners as they were at the end of the alignment. Corners and the center of the view are
// fractions of the full camera image.
const log = fs.readFileSync(path.join(folder, 'log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const setup = log.filter((l) => l.e === 'setup').pop();
const camera = log.filter((l) => l.e === 'camera').pop();
const { w, h } = setup;
const { z, cx, cy } = camera.view;
const vision = new Vision(w, h, {
  z,
  px: (0.5 - (cx - 0.5 / z)) * z * w,
  py: (0.5 - (cy - 0.5 / z)) * z * h,
  wide: setup.lens > 0,
});
const corners = camera.corners.map((p) => [((p[0] - cx) * z + 0.5) * w, ((p[1] - cy) * z + 0.5) * h]);

const first = readImage('000.jpg');
vision.calibrate(first, corners);
console.log('Calibration', JSON.stringify(vision.info));
vision.begin(
  first,
  undefined,
  fs.existsSync(path.join(folder, 'empty.jpg')) ? readImage('empty.jpg') : undefined,
);
console.log('Placement', vision.steps[0].beam[0].placements.join(''));

const botMoves = {};
for (const l of log.filter((entry) => entry.e === 'bot')) {
  botMoves[l.ply] = l.san;
}
const count = log.filter((l) => l.e === 'move').reduce((max, l) => Math.max(max, l.ply), 0);
let correct = 0;
for (let ply = 1; ply <= count; ply++) {
  const img = readImage(String(ply).padStart(3, '0') + '.jpg');
  const started = Date.now();
  const result = vision.push(img, undefined, botMoves[ply]);
  const ms = Date.now() - started;
  const move = result.moves[ply - 1];
  const unfinished = truth && /\?$/.test(truth[ply - 1]);
  const expected = truth && truth[ply - 1].replace('?', '');
  if (!truth || move.san === expected) {
    correct++;
  } else {
    vision.setMove(ply, expected);
    correct += unfinished ? 1 : 0;
  }
  // The four best different moves as san:score:own
  const alternatives = result.dbg.top
    .filter((a, i, all) => all.findIndex((b) => b[0] === a[0]) === i)
    .slice(0, 4)
    .map((a) => a.join(':'))
    .join(' ');
  console.log(
    ply,
    move.san,
    expected && move.san !== expected ? (unfinished ? 'not finished: ' : 'WRONG, should be ') + expected : '',
    move.sure ? 'sure' : 'UNSURE',
    'm',
    move.margin.toFixed(2),
    'own',
    move.own.toFixed(2),
    'odd',
    result.odd && result.odd.kind ? result.odd.kind + ' ' + result.odd.from + result.odd.to : null,
    'ms',
    ms,
    JSON.stringify(result.dbg.img),
    alternatives,
  );
}
console.log('correct', correct + '/' + count);
process.exitCode = correct === count ? 0 : 1;
