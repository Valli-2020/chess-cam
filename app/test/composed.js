/* Plays games with images that are composed from real photos (see plate.js) and checks which moves are
   recognized. Camera movement, light, shadows, color casts and noise are simulated and different for every
   image, but always the same for the same seed.

     node composed.js            famous games on all photos
     RANDOM=1 node composed.js   random games
     ILL=1 node composed.js      illegal moves and false alarms on the photos normal and wide
     ILL=2 node composed.js      the same on flash and normal

   More environment variables
     ONLY    one photo and one game, e.g. ONLY="wide opera", ONLY="flash random"
     SEEDS   list of seeds, e.g. SEEDS=11,12
     EMPTY   1: use the photo of the empty board as well
     SH      number of shadows in every image, 1 by default
     VD      folder with another version of vision.js and find.js, for comparisons
   Also used as a library by make-frames.js and debug-move.js. */
const path = require('path');
const Vision = require(path.resolve(process.env.VD || path.join(__dirname, '../www'), 'find.js'));
const { Chess } = require('../www/chess.js');
const plate = require('./plate.js');

/* ---- Random numbers that can be repeated ---- */

let seed = 1;
const setSeed = (value) => (seed = value);
// Uniform, 0..1
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
// Roughly normal distribution around 0, -1.5..1.5
const rn = () => rnd() + rnd() + rnd() - 1.5;

/* ---- Simulated camera ---- */

// Strength of the disturbances: rotation in degrees, zoom, shake in pixels, brightness, white balance,
// noise in gray levels, number of shadows, and jit = distance of the pieces from the center in squares
const HARD = {
  rot: 0.3,
  zoom: 0.005,
  shake: 4,
  light: 0.15,
  wb: 0.06,
  noise: 14,
  shadows: +(process.env.SH ?? 1),
  jit: 0.16,
};

/* Photographs the RGB image: returns it with disturbances, prepared for Vision.push().
   P: result of plate(), options: see HARD */
function camera(P, image, options) {
  const { w, h } = P;
  const out = new Uint8ClampedArray(w * h * 4);
  const angle = (options.rot * rn() * Math.PI) / 180;
  const zoom = 1 + options.zoom * rn();
  const dx = options.shake * rn();
  const dy = options.shake * rn();
  const gain = 1 + options.light * rn();
  const wb = [1 + options.wb * rn(), 1, 1 + options.wb * rn()];
  const color = [0, 0, 0];
  // Shadows are stripes: a point, a direction, brightness, softness of the edge and half the width
  const shadows = [];
  for (let i = 0; i < options.shadows; i++) {
    shadows.push({
      x: rnd() * w,
      y: rnd() * h,
      angle: rnd() * 7,
      brightness: 0.7 + 0.2 * rnd(),
      softness: 4 + rnd() * 25,
      width: 30 + rnd() * 90,
    });
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const X = x - w / 2;
      const Y = y - h / 2;
      P.at(
        w / 2 + (X * Math.cos(angle) - Y * Math.sin(angle)) * zoom + dx,
        h / 2 + (X * Math.sin(angle) + Y * Math.cos(angle)) * zoom + dy,
        color,
        0,
        image,
      );
      let k = gain;
      for (const s of shadows) {
        const d = (x - s.x) * Math.cos(s.angle) + (y - s.y) * Math.sin(s.angle);
        const e = Math.abs(d) - s.width;
        k *= 1 - (1 - s.brightness) / (1 + Math.exp((e / s.softness) * 4));
      }
      const noise = (rnd() + rnd() - 1) * options.noise;
      for (let c = 0; c < 3; c++) {
        out[(y * w + x) * 4 + c] = color[c] * k * wb[c] + noise;
      }
    }
  }
  return P.v.prep(out);
}

/* Returns a function that draws positions one after the other. Pieces that do not move stay exactly where they
   are, a piece that moves gets a random place on its new square. */
function placer(P) {
  const offsets = {};
  const pick = {};
  const flip = {};
  let previous = new Array(64).fill(null);
  return (board) => {
    for (let s = 0; s < 64; s++) {
      if (board[s] !== previous[s]) {
        offsets[s] = [rn() * HARD.jit, rn() * HARD.jit];
        pick[s] = (rnd() * 8) | 0;
        flip[s] = rnd() < 0.5;
      }
    }
    previous = board.slice();
    return P.draw(board, offsets, pick, flip);
  };
}

/* ---- Games ---- */

const GAMES = {
  opera:
    'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#',
  short:
    'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7 Nbd2 cxd4 cxd4 Nc6 Nb3 a5 Be3 a4 Nbd2 Bd7 Rc1 Rfc8 Bb1 Qb7',
};

/* Random legal game with up to n half-moves in SAN, with more castling and captures than by pure chance.
   Has its own random numbers, so it does not depend on the images. */
function randGame(gameSeed, n) {
  let state = gameSeed * 7919 + 13;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const chess = new Chess();
  const out = [];
  while (out.length < n && !chess.isGameOver()) {
    const all = chess.moves({ verbose: true });
    const castling = all.filter((m) => /k|q/.test(m.flags));
    const captures = all.filter((m) => m.captured);
    const move =
      castling.length && random() < 0.8
        ? castling[0]
        : captures.length && random() < 0.3
          ? captures[(random() * captures.length) | 0]
          : all[(random() * all.length) | 0];
    if (move.promotion && move.promotion !== 'q') {
      continue;
    }
    chess.move(move.san);
    out.push(move.san);
  }
  return out.join(' ');
}

/* Prepares a game on one of the photos. Returns the plate, the chess game and photo(board) = next camera image */
function startGame(name, gameSeed) {
  const P = plate(name);
  setSeed(gameSeed);
  const draw = placer(P);
  const chess = new Chess();
  const image = camera(P, draw(Vision.boardOf(chess.fen())), {
    ...HARD,
    shadows: 1,
    shake: 0,
    rot: 0,
    zoom: 0,
  });
  const started = Date.now();
  P.v.calibrate(image, P.corners);
  P.v.begin(image, undefined, process.env.EMPTY ? P.empty : undefined);
  return { P, chess, started, photo: (board) => camera(P, draw(board), HARD) };
}

const seeds = (standard) => (process.env.SEEDS || standard).split(',').map(Number);

/* ---- Test: are all moves of a game recognized? ---- */

function testGames() {
  const [onlyName, onlyGame] = (process.env.ONLY || '').split(' ');
  for (const name of ['normal', 'normal2', 'wide', 'flash']) {
    for (const game of process.env.RANDOM ? ['random'] : ['opera', 'short']) {
      if (process.env.ONLY && (onlyName !== name || onlyGame !== game)) {
        continue;
      }
      for (const gameSeed of seeds('11,12')) {
        const { P, chess, started, photo } = startGame(name, gameSeed);
        const moves = (game === 'random' ? randGame(gameSeed, 44) : GAMES[game]).split(' ');
        const errors = [];
        let unsure = 0;
        let wrongButSure = 0;
        moves.forEach((san, i) => {
          chess.move(san);
          const found = P.v.push(photo(Vision.boardOf(chess.fen()))).moves[i];
          if (found && found.san === san && found.sure) {
            return;
          }
          if (found && found.san === san) {
            unsure++;
          } else {
            errors.push(`${i + 1}:${san}>${found && found.san}${found && found.sure ? '!' : ''}`);
            if (found && found.sure) {
              wrongButSure++;
            }
          }
          P.v.setMove(i + 1, san);
        });
        console.log(
          name,
          game,
          gameSeed,
          `correct ${moves.length - errors.length}/${moves.length} unsure ${unsure} wrong but sure ${wrongButSure} ms ${((Date.now() - started) / moves.length) | 0}`,
          errors.join(' '),
        );
      }
    }
  }
}

/* ---- Test: are illegal moves noticed, and are there false alarms? ----
   Plays random games. Before every second move an illegal move (or no move at all) is photographed and taken
   back again. */

const squareName = (s) => 'abcdefgh'[s % 8] + ((s >> 3) + 1);
const isWhite = (piece) => piece !== piece.toLowerCase();

/* Random illegal move [from, to] that is physically possible: not onto a piece of the same color, no pawn on
   the first or last rank. wrongColor: move a piece of the player who is not to move. */
function randomIllegalMove(chess, board, wrongColor) {
  const legal = new Set(chess.moves({ verbose: true }).map((m) => m.from + m.to));
  const white = (chess.turn() === 'w') !== wrongColor;
  let from;
  let to;
  let tries = 0;
  do {
    from = (rnd() * 64) | 0;
    to = (rnd() * 64) | 0;
    tries++;
  } while (
    tries < 9999 &&
    (!board[from] ||
      isWhite(board[from]) !== white ||
      (board[to] && isWhite(board[to]) === isWhite(board[from])) ||
      to === from ||
      legal.has(squareName(from) + squareName(to)) ||
      (board[from].toLowerCase() === 'p' && (to < 8 || to > 55)))
  );
  return [from, to];
}

function testIllegalMoves() {
  let illegal = 0;
  let illegalFound = 0;
  let unmoved = 0;
  let unmovedFound = 0;
  let legal = 0;
  let falseAlarms = 0;
  const notes = [];
  const fixed = (value, digits) => (value || 0).toFixed(digits);
  const lastMove = (result) => {
    const m = result.moves[result.moves.length - 1];
    return m.san + (m.sure ? '!' : '');
  };
  for (const name of process.env.ILL === '1' ? ['normal', 'wide'] : ['flash', 'normal']) {
    for (const gameSeed of seeds('51,52')) {
      const { P, chess, photo } = startGame(name, gameSeed);
      let ply = 0;
      for (const san of randGame(gameSeed, 36).split(' ')) {
        ply++;
        if (ply % 2 === 0) {
          const board = Vision.boardOf(chess.fen());
          const [from, to] = randomIllegalMove(chess, board, ply % 12 === 0);
          const noMove = ply % 10 === 0;
          const after = board.slice();
          if (!noMove) {
            after[to] = after[from];
            after[from] = null;
          }
          const result = P.v.push(photo(after));
          const odd = result.odd || {};
          if (noMove) {
            unmoved++;
            if (odd.kind === 'none') {
              unmovedFound++;
            } else {
              notes.push(
                `no move> best ${fixed(odd.best, 2)} tot ${fixed(odd.tot, 2)} ${odd.kind}/${lastMove(result)}`,
              );
            }
          } else {
            illegal++;
            if (odd.kind === 'illegal' && odd.from === squareName(from) && odd.to === squareName(to)) {
              illegalFound++;
            } else {
              notes.push(
                `${board[from]}${squareName(from)}${squareName(to)}>${odd.kind}:${odd.from || ''}${odd.to || ''} ${fixed(odd.score, 1)}/${fixed(odd.add, 1)} legal ${fixed(odd.best, 1)} ${lastMove(result)}`,
              );
            }
          }
          P.v.drop(P.v.steps.length - 1);
        }

        chess.move(san);
        const result = P.v.push(photo(Vision.boardOf(chess.fen())));
        const found = result.moves[ply - 1];
        const odd = result.odd;
        legal++;
        if (odd && odd.kind) {
          // Like the app: only an alarm if a second image shows the same
          P.v.drop(ply);
          const second = P.v.push(photo(Vision.boardOf(chess.fen()))).odd;
          const alarm =
            second && second.kind === odd.kind && second.from === odd.from && second.to === odd.to;
          if (alarm) {
            falseAlarms++;
          }
          notes.push(
            `${alarm ? 'FALSE ALARM' : 'only once'} ${san}>${JSON.stringify(odd)} detected ${found.san} ${found.own}`,
          );
        }
        if (!found || found.san !== san) {
          P.v.setMove(ply, san);
        }
      }
    }
  }
  console.log(
    `illegal moves detected ${illegalFound}/${illegal}, no move detected ${unmovedFound}/${unmoved}, false alarms ${falseAlarms}/${legal}`,
  );
  console.log(notes.join('\n'));
}

module.exports = { Vision, Chess, GAMES, HARD, camera, placer, randGame, setSeed, rnd, rn };

if (require.main === module) {
  if (process.env.ILL) {
    testIllegalMoves();
  } else {
    testGames();
  }
}
