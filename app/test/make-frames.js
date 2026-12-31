/* Creates the images in frames/, which the browser tests show to the simulated camera: a short game, composed
   from the real photos named "normal".

     node make-frames.js [folder]

     start, start2   start position (two different images)
     empty           empty board
     1 ... 14        after each half-move of MOVES
     illegal         after 1. e4, but with the black rook moved from a8 to b5
     undone          the rook is back on a8

   Needs the photos, see plate.js. The results are always the same. */
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const plate = require('./plate.js');
const { Vision, Chess, HARD, camera, placer, setSeed } = require('./composed.js');

const MOVES = 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O Bg4 h3 Qd7 d3 O-O-O'.split(' ');
const folder = path.resolve(process.argv[2] || path.join(__dirname, 'frames'));
fs.mkdirSync(folder, { recursive: true });

// Reads RGB bytes and stores them as a JPEG in twice the size. Arguments: size, file
const ENCODE = `
import sys
from PIL import Image
w, h, file = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
im = Image.frombytes("RGB", (w, h), sys.stdin.buffer.read())
im.resize((w * 2, h * 2), Image.BICUBIC).save(file, "JPEG", quality=95)
`;

const P = plate('normal');
setSeed(77);
const draw = placer(P);
const chess = new Chess();

/* Photographs a position (64 pieces, see Vision.boardOf) and stores it */
function save(board, name) {
  const image = camera(P, draw(board), { ...HARD, noise: 8 });
  const file = path.join(folder, `${name}.jpg`);
  execFileSync('python3', ['-c', ENCODE, String(P.w), String(P.h), file], { input: Buffer.from(image) });
}
const current = () => Vision.boardOf(chess.fen());

save(current(), 'start');
save(new Array(64).fill(null), 'empty');
save(current(), 'start2');
chess.move(MOVES[0]);
save(current(), '1');
const illegal = current();
illegal[33] = illegal[56]; // b5 and a8
illegal[56] = null;
save(illegal, 'illegal');
save(current(), 'undone');
MOVES.slice(1).forEach((san, i) => {
  chess.move(san);
  save(current(), String(i + 2));
});
