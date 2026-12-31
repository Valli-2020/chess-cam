/* Shows in detail how one move of a composed game is evaluated.

     node debug-move.js <photo> <game> <seed> <half-move>
     node debug-move.js flash short 12 4

   photo, game and seed as in composed.js, only for the famous games. Prints the best candidates of the second
   stage and the resulting positions, and writes work/debug-move.ppm with three images side by side: before,
   after, and the difference (gray = no change). The outlines of the pieces that move are cyan.
   EMPTY=1 uses the photo of the empty board as well. */
const fs = require('fs');
const path = require('path');
const plate = require('./plate.js');
const { Vision, Chess, GAMES, HARD, camera, placer, setSeed } = require('./composed.js');

const [, , name, game, gameSeed, plyText] = process.argv;
const target = +plyText;
if (!GAMES[game] || !(target >= 1)) {
  console.log('Usage: node debug-move.js <normal|normal2|wide|flash> <opera|short> <seed> <half-move>');
  process.exit(1);
}

const P = plate(name);
const vision = P.v;
setSeed(+gameSeed);
const draw = placer(P);
const chess = new Chess();
const first = camera(P, draw(Vision.boardOf(chess.fen())), {
  ...HARD,
  shadows: 1,
  shake: 0,
  rot: 0,
  zoom: 0,
});
vision.calibrate(first, P.corners);
vision.begin(first, undefined, process.env.EMPTY ? P.empty : undefined);

const moves = GAMES[game].split(' ');
for (let ply = 1; ply < target; ply++) {
  const san = moves[ply - 1];
  chess.move(san);
  const found = vision.push(camera(P, draw(Vision.boardOf(chess.fen())), HARD)).moves[ply - 1];
  if (!found || found.san !== san) {
    vision.setMove(ply, san);
  }
}

const san = moves[target - 1];
const fenBefore = chess.fen();
chess.move(san);
const image = camera(P, draw(Vision.boardOf(chess.fen())), HARD);

// Record the scores before and after the second stage
const candidates = [];
const fine = vision.fine;
vision.fine = function (c, ...rest) {
  const before = c.score;
  fine.call(this, c, ...rest);
  candidates.push([c.move.san, before.toFixed(2), c.score.toFixed(2), c.placements.filter(Boolean).length]);
};
const result = vision.push(image);
const step = vision.steps[target];
console.log('chosen', result.moves[target - 1].san, JSON.stringify(step.img.info), step.hidden);
// Each entry: move, score of the first stage, score of the second stage, number of pieces off the center
console.log(
  candidates
    .sort((a, b) => b[2] - a[2])
    .slice(0, 7)
    .map((c) => c.join(' '))
    .join(' | '),
);
console.log('true move', candidates.find((c) => c[0] === san) || 'not in the second stage');
console.log(
  'final',
  step.beam
    .slice(0, 4)
    .map((hyp) => hyp.path.san + ' ' + hyp.score.toFixed(2))
    .join(' | '),
);

const { w, h } = P;
const imageBefore = vision.steps[target - 1].img;
const imageAfter = step.img;
const labelsBefore = vision.render(vision.g, Vision.boardOf(fenBefore));
const labelsAfter = vision.render(vision.g, Vision.boardOf(chess.fen()));
const isEdge = (labels, p) => labels[p] !== labels[p + 1] || labels[p] !== labels[p + w];
const out = Buffer.alloc(w * 9 * h);
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const p = y * w + x;
    const q = [0, 1, 2].map((i) => (y * w * 3 + x + i * w) * 3);
    for (let c = 0; c < 3; c++) {
      const a = imageBefore[p * 3 + c];
      const b = imageAfter[p * 3 + c];
      out[q[0] + c] = a;
      out[q[1] + c] = b;
      out[q[2] + c] = Math.max(0, Math.min(255, 128 + 2 * (b - a)));
    }
    if (labelsBefore[p] !== labelsAfter[p] && (isEdge(labelsBefore, p) || isEdge(labelsAfter, p))) {
      for (const i of q) {
        out[i] = 0;
        out[i + 1] = 255;
        out[i + 2] = 255;
      }
    }
  }
}
const file = path.join(__dirname, 'work', 'debug-move.ppm');
fs.writeFileSync(file, Buffer.concat([Buffer.from(`P6 ${w * 3} ${h} 255\n`), out]));
console.log('image', file);
