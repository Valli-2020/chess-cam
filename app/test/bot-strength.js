/* Lets bots of different strength play against each other and compares the measured difference in rating with
   the intended one.

     node bot-strength.js [games per pairing]

   Uses the engine and the same rules as the app: below 1320 weakPick() from cam.js chooses among several moves
   of a shallow search, from 1320 on Stockfish limits its strength itself. The results are random. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { Chess } = require('../www/chess.js');

const WWW = path.join(__dirname, '../www');
const LIMITED = 1320; // lowest rating that Stockfish offers itself

/* cam.js needs a browser, so only the source text of weakPick() and gauss is taken from it. A top-level
   function ends with the first line that starts with a closing brace. */
function loadWeakPick() {
  const source = fs.readFileSync(path.join(WWW, 'cam.js'), 'utf8').replace(/\r\n/g, '\n');
  const find = (name, pattern) => {
    const match = source.match(pattern);
    if (!match) {
      throw new Error(`${name} not found in cam.js`);
    }
    return match[0];
  };
  const gauss = find('gauss', /^const gauss\s*=[\s\S]*?;$/m);
  const weakPick = find('weakPick', /^function weakPick\([\s\S]*?^\}/m);
  return vm.runInNewContext(`${gauss}\n${weakPick}\nweakPick;`, { Chess });
}
const weakPick = loadWeakPick();

const engine = spawn(process.execPath, [path.join(WWW, 'stockfish-19-lite-single.js')]);
const send = (command) => engine.stdin.write(command + '\n');
let onLine = () => {};
let buffer = '';
engine.stdout.on('data', (data) => {
  buffer += data;
  let i;
  while ((i = buffer.indexOf('\n')) >= 0) {
    onLine(buffer.slice(0, i).trim());
    buffer = buffer.slice(i + 1);
  }
});

/* Move of a bot with the rating elo in the position fen, in UCI notation like e2e4 or e7e8q */
const botMove = (fen, elo) =>
  new Promise((resolve) => {
    let score = null;
    const lines = []; // best variations as {uci: first move, v: value in centipawns}
    onLine = (text) => {
      const s = text.match(/\bscore (cp|mate) (-?\d+)/);
      if (s) {
        score = s[1] === 'mate' ? { mate: +s[2] } : { cp: +s[2] };
      }
      const pv = text.match(/\bmultipv (\d+) .*?\bpv (\S+)/);
      if (pv && score) {
        const v = score.mate != null ? Math.sign(score.mate || -1) * (2000 - Math.abs(score.mate)) : score.cp;
        lines[pv[1] - 1] = { uci: pv[2], v };
      }
      if (text.startsWith('bestmove')) {
        resolve((elo < LIMITED && weakPick(lines, elo, fen)) || text.split(' ')[1]);
      }
    };
    send('setoption name MultiPV value ' + (elo < LIMITED ? 14 : 1));
    send('setoption name UCI_LimitStrength value ' + (elo >= LIMITED));
    if (elo >= LIMITED) {
      send('setoption name UCI_Elo value ' + elo);
    }
    send('position fen ' + fen);
    send(elo < LIMITED ? 'go depth ' + (elo < 800 ? 4 : 7) : 'go movetime 60');
  });

/* Plays one game of at most 160 half-moves. Returns the points of the first bot: 1, 0.5 or 0. */
async function playGame(first, second, firstIsWhite) {
  const chess = new Chess();
  let ply = 0;
  while (!chess.isGameOver() && ply++ < 160) {
    const white = chess.turn() === 'w';
    const uci = await botMove(chess.fen(), white === firstIsWhite ? first : second);
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  }
  if (!chess.isCheckmate()) {
    return 0.5;
  }
  const whiteWon = chess.turn() === 'b';
  return whiteWon === firstIsWhite ? 1 : 0;
}

(async () => {
  send('uci');
  for (const [first, second, standard] of [
    [400, 700, 30],
    [700, 1000, 30],
    [1000, 1320, 24],
  ]) {
    const games = +process.argv[2] || standard;
    let points = 0;
    for (let i = 0; i < games; i++) {
      points += await playGame(first, second, i % 2 === 0);
    }
    // Elo formula: share = 1 / (1 + 10^(-difference / 400))
    const share = Math.min(0.97, Math.max(0.03, points / games));
    const measured = Math.round(-400 * Math.log10(1 / share - 1));
    console.log(
      `${first} against ${second}: points ${points}/${games}, measured difference ~ ${measured}, expected ${first - second}`,
    );
  }
  process.exit();
})();
