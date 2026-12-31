/* Castling on images that are composed from real photos (see composed.js). If the rules forbid it, there must be
   an alarm with the right reason. Allowed castling and all other moves in the same positions must not raise one.

     node castling.js [photo ...]     normal, wide and flash by default

   Exit code 1 if anything is wrong. SEED: another number for other disturbances. VD: folder with another version of vision.js and find.js. */
const { Vision, Chess, HARD, camera, placer, setSeed } = require('./composed.js');
const plate = require('./plate.js');

// Name of the position: FEN and the expected answer to every castling, 'legal' or the reason from Vision.odd()
const POSITIONS = {
  allowed: ['r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 1', 'legal'],
  'allowed, black': ['r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R b KQkq - 0 1', 'legal'],
  check: ['r3k2r/ppp2ppp/2npqn2/2b5/8/2NP1N2/PPPB1PPP/R3K2R w KQkq - 0 1', 'castle-check'],
  'check, black': ['r3k2r/pppb1ppp/2np1n2/8/2B5/2NPQN2/PPP2PPP/R3K2R b KQkq - 0 1', 'castle-check'],
  moved: ['r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R w - - 0 1', 'castle-moved'],
  path: ['r3k2r/p1pp1ppp/bpn1pn2/8/1b6/2N1PN2/PPP2PPP/R3K2R w KQkq - 0 1', { K: 'castle-path', Q: 'legal' }],
};

const names = process.argv.length > 2 ? process.argv.slice(2) : ['normal', 'wide', 'flash'];
let castlings = 0;
let castlingsFound = 0;
let others = 0;
let falseAlarms = 0;
const notes = [];

/* The position after castling, whether it is allowed or not */
function castle(board, king, side) {
  const after = board.slice();
  const rook = side > 0 ? king + 3 : king - 4;
  after[king + 2 * side] = board[king];
  after[king + side] = board[rook];
  after[king] = after[rook] = null;
  return after;
}

for (const name of names) {
  const P = plate(name);
  Object.entries(POSITIONS).forEach(([title, [fen, expected]], i) => {
    const firstSeed = +(process.env.SEED || 1) * 100000 + i * 1000;
    setSeed(firstSeed);
    const board = Vision.boardOf(fen);
    const still = { ...HARD, shake: 0, rot: 0, zoom: 0 };
    // Calibrated on the starting position, as in a game
    P.v.calibrate(camera(P, placer(P)(Vision.boardOf(Vision.START)), still), P.corners);
    // Draws the position before the move. The same seed puts every piece on exactly the same spot again.
    const setUp = () => {
      setSeed(firstSeed);
      const draw = placer(P);
      return [draw, draw(board)];
    };
    P.v.begin(camera(P, setUp()[1], still), fen);
    const chess = new Chess(fen);
    const white = chess.turn() === 'w';
    let photos = 0;
    const recognize = (after) => {
      const [draw] = setUp();
      setSeed(firstSeed + ++photos);
      const result = P.v.push(camera(P, draw(after), HARD));
      P.v.drop(1);
      return result;
    };

    for (const [letter, side] of [
      ['K', 1],
      ['Q', -1],
    ]) {
      const want = expected[letter] || expected;
      const result = recognize(castle(board, white ? 4 : 60, side));
      const odd = result.odd || {};
      const san = result.moves[0] && result.moves[0].san.replace(/[+#]/, '');
      const target = (side > 0 ? 'g' : 'c') + (white ? 1 : 8);
      const right =
        want === 'legal'
          ? !odd.kind && san === (side > 0 ? 'O-O' : 'O-O-O')
          : odd.kind === 'illegal' && odd.why === want && odd.to === target;
      castlings++;
      if (right) {
        castlingsFound++;
      } else {
        notes.push(`${name}, ${title}, ${letter}: wanted ${want}, got ${san} ${JSON.stringify(odd)}`);
      }
    }

    // Moves of the king and the rooks look most like castling. Every third of the others is enough.
    chess.moves({ verbose: true }).forEach((move, k) => {
      if (/[kq]/.test(move.flags) || (!'kr'.includes(move.piece) && k % 3)) {
        return;
      }
      const { odd, moves } = recognize(Vision.boardOf(move.after));
      others++;
      // Like the app: only an alarm if a second image shows the same
      const alarm = odd && odd.kind && recognize(Vision.boardOf(move.after)).odd;
      if (alarm && alarm.kind === odd.kind && alarm.from === odd.from && alarm.to === odd.to) {
        falseAlarms++;
        notes.push(
          `${name}, ${title}: false alarm for ${move.san}, got ${moves[0].san} ${JSON.stringify(odd)}`,
        );
      }
    });
  });
}

console.log(
  `correct ${castlingsFound}/${castlings} castlings, false alarms ${falseAlarms}/${others} other moves`,
);
console.log(notes.join('\n'));
process.exitCode = castlingsFound === castlings && !falseAlarms ? 0 : 1;
