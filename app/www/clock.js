/* Chess clock for the second device. Works on its own, or linked to the camera phone, which recognizes
   the moves and sends the whole game as a `state` message after every change.
   Sides are numbers everywhere: 0 is White (button #s0, bottom), 1 is Black (button #s1, top).
   Loaded last: uses the helpers and panels of review.js, bot.js, remote.js and link.js. */
const $ = (id) => document.getElementById(id);
const sideButtons = [$('s0'), $('s1')];
const settingsDialog = $('dlg');

/* ---------- Settings, kept in localStorage ---------- */

let cfg = {
  t: [300, 300], // starting time per side, in seconds
  inc: 3, // bonus per move, in seconds
  mode: 'fischer', // how the bonus works: 'fischer', 'bronstein' or 'delay'
  sound: true,
  live: false, // show the evaluation during the game, not only afterwards
  guard: true, // stop the clock on illegal moves
  bot: null, // side played by the bot, null for two players
  elo: 1200, // strength of the bot
  names: ['', ''], // player names for the ratings
  cc: ['', ''], // chess.com user names
};

try {
  Object.assign(cfg, JSON.parse(localStorage.getItem('chessclock')) || {});
} catch (e) {}
const saveConfig = () => {
  try {
    localStorage.setItem('chessclock', JSON.stringify(cfg));
  } catch (e) {}
};

/* ---------- State ---------- */

let rem; // remaining time per side, in ms
let moves; // finished moves per side, counted by clock presses
let active; // side whose clock runs, or will run after a pause; null before the game starts
let running; // is the clock of the active side counting down?
let over; // is the game over?
let endedGame = null; // ID of the game that ended by a message from the camera phone, not on this clock
let lastTick; // performance.now() when time was last taken off the clock
let usedTime; // ms spent on the current move, for the Bronstein and delay modes
let audio; // AudioContext, created with the first beep
let wakeLock; // screen wake lock while the clock runs
let snapshots = []; // clock state just before move number i was finished, for taking it back
let st = null; // latest state message from the camera phone, null without a camera
let peers = 0; // connected camera phones; -1: connection lost, -2: access key rejected
let skipped = false; // the camera setup was dismissed: play without the camera
let gameId = 0; // date of the camera's current game, which identifies it
let adoptChecked = false; // adoptRunningGame() has made its decision
let chargedMove = ''; // bot move whose thinking time was already taken off the bot's clock
let shownAlarm = ''; // illegal move the user was already warned about
let infoKey = ''; // inputs of the last updateInfo() run

/* Access key from the QR code link, remembered for later visits */
const accessKey = (() => {
  const k = new URLSearchParams(location.search).get('k');
  try {
    if (k) {
      localStorage.setItem('chessclock-key', k);
    }
    return k || localStorage.getItem('chessclock-key') || '';
  } catch (e) {
    return k || '';
  }
})();

/* ---------- Pairing: type the code shown on the camera phone instead of scanning it ---------- */

function openPairDialog() {
  const dialog = $('pair');
  if (dialog.open) {
    return;
  }
  dialog.showModal();
  $('pc').focus();
}

$('pform').onsubmit = async (e) => {
  e.preventDefault();
  const code = $('pc').value.replace(/\D/g, '');
  const message = $('pe');
  if (code.length !== 6) {
    message.textContent = 'The code has six digits.';
    return;
  }
  message.textContent = 'Connecting…';
  try {
    const response = await fetch('/api/pair?c=' + code);
    if (response.status === 200) {
      location.href = '/?k=' + encodeURIComponent(await response.text());
      return;
    }
    message.textContent =
      response.status === 429
        ? 'Too many tries. Wait a minute.'
        : "That code isn't right. Check the camera phone again.";
  } catch (error) {
    message.textContent = 'No connection to the camera phone.';
  }
};
$('pc').oninput = () => ($('pe').textContent = '');
$('px').onclick = () => $('pair').close();

/* ---------- Connection to the camera phone ---------- */

const link = Link('clock', accessKey, onMessage, onPeers);
const send = (msg) => link.send(msg);

function onMessage(msg) {
  if (msg.t === 'hello') {
    link.send({ t: 'sync' });
  } else if (msg.t === 'cc') {
    showRatings(msg);
  } else if (msg.t === 'arch') {
    rv.patch(msg.date, msg.analysis);
  } else if (msg.t === 'games') {
    GamesList(msg.list, msg.players, (game) =>
      st && game.date === st.date ? rv.open(st) : rv.open(game, 0),
    );
  } else if (msg.t === 'state') {
    onState(msg);
  }
}

function onState(msg) {
  st = msg;
  adoptRunningGame();
  if (msg.result && !over && active !== null) {
    updateTime();
    running = false;
    over = true;
    endedGame = msg.date;
    keepAwake(false);
    beep(440, 0.5);
  } else if (!msg.result && over && endedGame === msg.date) {
    // The end was recognized wrongly and has been corrected: the game goes on after a tap
    over = false;
    endedGame = null;
    saveRun();
  }
  checkIllegalMove();
  rv.update(st);
  rm.update(st);
  if (rem) {
    render();
  }
  botStep();
  if (!st.ready && !skipped && !running && !rv.opened && !settingsDialog.open) {
    rm.open();
  }
}

function onPeers(count) {
  const changed = count !== peers;
  peers = count;
  if (count === -2 && changed) {
    openPairDialog();
  }
  if (changed) {
    rm.refresh();
  }
  if (rem) {
    render();
  }
}

/* When this device takes over in the middle of a game, set the clock from the recognized moves. Only the
   first state message counts, and only if this clock has not been started for the same game. */
function adoptRunningGame() {
  const count = st.moves.length;
  const lastGameId = gameId;
  gameId = st.date;
  if (adoptChecked || !rem) {
    return;
  }
  adoptChecked = true;
  const clockIsFree = active === null || (lastGameId && lastGameId !== st.date);
  if (!st.on || !count || st.result || running || !clockIsFree) {
    return;
  }
  moves = [(count + 1) >> 1, count >> 1];
  active = count % 2;
  usedTime = 0;
  over = false;
  snapshots = [];
  st.moves.forEach((move, i) => {
    if (move.clk != null) {
      rem[i % 2] = move.clk;
    }
  });
  cfg.bot = st.bot ? st.bot.side : null;
  if (st.bot) {
    cfg.elo = st.bot.elo;
  }
  if (st.names) {
    cfg.names = st.names.slice();
  }
  saveConfig();
  saveRun();
}

/* ---------- Panels ---------- */

const rv = Review({
  send,
  key: accessKey,
  visible: (game) => game.live || !!game.result || !!game.archived,
  onclose: () => botStep(),
});

const bp = BotPanel({
  onclose() {
    infoKey = '';
    render();
  },
});

const rm = Remote({
  send,
  key: accessKey,
  peers: () => peers,
  onclose() {
    skipped = true;
    botStep();
    if (rem) {
      render();
    }
  },
});

/* Opens the game view. ply: move to show, fix: start with choosing the right move */
function openGame(ply, fix) {
  if (!st) {
    st = { moves: [], live: cfg.live, alts: [], analysis: {} };
  }
  if (running) {
    togglePause();
  }
  rv.open(st, ply, fix);
}

/* ---------- Bot ----------
   The bot's clock only pays for its thinking time. No clock runs while you play its move on the board. */

const setupMsg = () => ({ live: cfg.live, bot: cfg.bot, elo: cfg.elo, names: cfg.names });
const botTurn = () => cfg.bot !== null && active === cfg.bot && !over;

/* Shows the next thing to do on the bot's turn: confirm your own move if the camera was not sure, then
   play the bot's move. force: show the panel again even if it was closed. */
function botStep(force) {
  force = force === true;
  const count = moves ? moves[0] + moves[1] : 0;
  if (!rem || !botTurn() || running || !st || st.illegal || st.result || !st.bot) {
    bp.hide();
    return;
  }
  const yourMove = st.moves[st.moves.length - 1];
  if (st.checking) {
    bp.hide(); // the camera is still checking the move, maybe there is no need to ask
    return;
  }
  if (st.moves.length === count && yourMove && !yourMove.sure) {
    askAboutMove(count, force);
    return;
  }
  const { move } = st.bot;
  if (!move || move.ply !== count + 1 || st.moves.length !== count) {
    bp.hide();
    return;
  }
  chargeBot(move);
  bp.move(
    move,
    st.bot.elo,
    cfg.bot === 0,
    finishBotMove,
    () => {
      bp.hide();
      openGame(count, true);
    },
    force,
  );
}

/* Asks whether the last move (number `ply`) was recognized correctly */
function askAboutMove(ply, force) {
  const game = annotate(st);
  const move = game.moves[ply - 1];
  if (!move) {
    return;
  }
  bp.ask(
    game.fens[ply - 1],
    { san: move.san, from: move.uci.slice(0, 2), to: move.uci.slice(2, 4) },
    cfg.bot === 0,
    () => {
      send({ t: 'fix', ply, san: move.san });
      bp.hide();
    },
    () => {
      bp.hide();
      openGame(ply, true);
    },
    force,
  );
}

/* Takes the thinking time off the bot's clock, once per move. The bot never loses on time. */
function chargeBot(move) {
  const id = st.date + '/' + move.ply + move.san;
  if (chargedMove === id) {
    return;
  }
  chargedMove = id;
  rem[cfg.bot] = Math.max(1000, rem[cfg.bot] - move.ms);
  beep(700, 0.08);
  render();
}

/* You have played the bot's move on the board: press the clock for the bot */
function finishBotMove() {
  const side = cfg.bot;
  if (!botTurn()) {
    return;
  }
  bp.hide();
  saveSnapshot(0);
  if (cfg.mode === 'fischer') {
    rem[side] += cfg.inc * 1000;
  }
  passTurn(side);
  send({ t: 'press', side, clk: Math.round(rem[side]) });
  startClock();
  saveRun();
  render();
}

/* ---------- Illegal moves ----------
   Stop the clock and warn. The move is taken back, or the recognition is corrected. */

const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const describeMove = (move) =>
  PIECE_NAMES[move.piece.toLowerCase()] + ' from ' + move.from + ' to ' + move.to;

function checkIllegalMove() {
  const alarm = st.illegal;
  const dialog = $('ill');
  if (!alarm) {
    shownAlarm = '';
    if (dialog.open) {
      dialog.close();
    }
    return;
  }
  const id = st.date + '/' + alarm.ply;
  if (shownAlarm === id) {
    return;
  }
  shownAlarm = id;
  if (!cfg.guard && alarm.kind !== 'bot') {
    send({ t: 'legal' });
    return;
  }
  if (running) {
    togglePause();
  }
  [0, 0.22, 0.44].forEach((t) => setTimeout(() => beep(300, 0.16), t * 1000));
  const texts =
    alarm.kind === 'bot'
      ? botAlarmTexts(alarm)
      : alarm.kind === 'illegal'
        ? illegalMoveTexts(alarm)
        : noMoveTexts(alarm);
  $('ill-t').textContent = texts.title;
  $('ill-m').textContent = texts.move;
  $('ill-m').hidden = !texts.move;
  $('ill-w').textContent = texts.reason;
  $('ill-u').textContent = texts.undo;
  $('ill-l').textContent = texts.legal;
  // With another panel open, the notice bar leads to this dialog instead
  if (rv.opened || rm.opened || settingsDialog.open) {
    return;
  }
  bp.hide();
  dialog.showModal();
}

/* The three alarm texts all return: title, move (may be empty), reason and the labels of both buttons.
   This one: a move was recognized, but the rules forbid it. */
function illegalMoveTexts(alarm) {
  const player = sideName(alarm.white ? 0 : 1);
  const reasons = {
    color: `It was ${player}'s turn, but a ${alarm.white ? 'black' : 'white'} piece was moved.`,
    check: "The king is in check, and this move doesn't stop it.",
    pin: 'That leaves your own king in check.',
    castle: "Castling isn't allowed here.",
    'castle-check': "The king is in check, so castling isn't allowed.",
    'castle-path': "Castling isn't allowed here, because the king would move through or into check.",
    'castle-moved': "Castling isn't allowed any more, because the king or this rook has already moved.",
  };
  return {
    title: 'Illegal move',
    move: player + ': ' + describeMove(alarm),
    reason: reasons[alarm.why] || `The ${PIECE_NAMES[alarm.piece.toLowerCase()]} can't move like that here.`,
    undo: 'Move taken back',
    legal: 'Move was legal',
  };
}

/* Nothing has moved (alarm.still), or the changes on the board fit no legal move */
function noMoveTexts(alarm) {
  return {
    title: alarm.still ? 'No piece moved?' : 'That fits no legal move',
    move: '',
    reason: alarm.still
      ? 'The clock was pressed, but nothing has changed on the board.'
      : 'Maybe more than one piece was moved, or a piece has slipped.',
    undo: alarm.still ? "I'll make my move" : 'Move taken back',
    legal: 'Move was legal',
  };
}

/* The board does not show the move the bot wanted */
function botAlarmTexts(alarm) {
  const { seen } = alarm;
  return {
    title: "That's not the bot's move",
    move: 'The bot wanted ' + alarm.want,
    reason: seen
      ? 'On the board I see ' +
        (seen.san || 'the ' + describeMove(seen)) +
        '. Put the pieces back and play the move again.'
      : alarm.none
        ? "Nothing has changed on the board, or the move doesn't fit."
        : "I couldn't recognize the move for sure. Please check that everything is in the right place.",
    undo: "I'll put it back",
    legal: 'Board is correct',
  };
}

/* Puts the clock back to the moment before the illegal move was finished, paused */
function undoMove() {
  const alarm = st && st.illegal;
  const snapshot = alarm && snapshots[alarm.ply];
  $('ill').close();
  if (!alarm) {
    return;
  }
  if (snapshot) {
    rem = snapshot.rem.slice();
    moves = snapshot.moves.slice();
    active = snapshot.active;
    usedTime = snapshot.used;
  } else {
    active = alarm.white ? 0 : 1;
    moves[active] = Math.max(0, moves[active] - 1);
  }
  running = false;
  st.illegal = null;
  send({ t: 'undo' });
  saveRun();
  render();
  botStep();
}

/* The user says the board is right: keep the bot's move, or let the user choose what was played */
function rejectAlarm() {
  const alarm = st.illegal;
  $('ill').close();
  if (!alarm) {
    return;
  }
  if (alarm.kind === 'bot') {
    send({ t: 'botok' });
    st.illegal = null;
    if (!running) {
      togglePause();
    }
    return;
  }
  send({ t: 'legal' });
  st.illegal = null;
  openGame(alarm.ply, true);
}

$('ill-u').onclick = undoMove;
$('ill-l').onclick = rejectAlarm;
$('ill').addEventListener('cancel', (e) => e.preventDefault());

/* ---------- Clock ---------- */

/* Puts the clock back to the starting time. The camera phone is told separately, see newGame(). */
function reset() {
  if (st) {
    st = { ...st, moves: [], alts: [], analysis: {}, result: null, warn: '', why: '', live: cfg.live };
  }
  rem = cfg.t.map((s) => s * 1000);
  moves = [0, 0];
  active = null;
  running = false;
  over = false;
  endedGame = null;
  usedTime = 0;
  keepAwake(false);
  saveRun();
  render();
}

function newGame() {
  bp.reset();
  reset();
  send({ t: 'new', cfg: setupMsg() });
}

/* Reset button and R key: a running clock only gets paused, so that a slip does not end the game. */
function pauseOrNewGame() {
  updateTime();
  if (running) {
    togglePause();
  } else {
    newGame();
  }
}

/* Remembers the clock, so that reloading the page does not lose the game */
function saveRun() {
  try {
    localStorage.setItem(
      'chessclock-run',
      JSON.stringify({ rem, moves, active, over, gid: gameId, at: Date.now() }),
    );
  } catch (e) {}
}

/* Takes the time since the last call off the running clock and ends the game when it reaches zero */
function updateTime() {
  if (!running) {
    return;
  }
  const now = performance.now();
  const elapsed = now - lastTick;
  lastTick = now;
  let deduction = elapsed;
  if (cfg.mode === 'delay') {
    // The first seconds of each move are free
    const delay = cfg.inc * 1000;
    deduction = Math.max(0, usedTime + elapsed - delay) - Math.max(0, usedTime - delay);
  }
  usedTime += elapsed;
  rem[active] -= deduction;
  if (rem[active] <= 0) {
    rem[active] = 0;
    running = false;
    over = true;
    keepAwake(false);
    beep(220, 0.8);
    send({ t: 'over', result: active ? '1-0' : '0-1' });
  }
}

/* A player taps their side: starts the game, goes on after a pause or finishes the move */
function press(side) {
  if (over) {
    return;
  }
  if ($('ill').open) {
    return;
  }
  updateTime();
  if (over) {
    return render();
  }
  if (active !== null && botTurn()) {
    if (side === active && bp.opened) {
      return;
    }
    return botStep(true);
  }
  if (active === null) {
    // White always moves first, no matter which side was tapped
    active = 0;
    send({ t: 'begin' });
    if (botTurn()) {
      beep();
      keepAwake(true);
      saveRun();
    } else {
      startClock();
    }
  } else if (!running) {
    startClock();
  } else if (side === active) {
    finishMove(side);
  }
  render();
}

function finishMove(side) {
  saveSnapshot(usedTime);
  if (cfg.mode === 'fischer') {
    rem[side] += cfg.inc * 1000;
  }
  if (cfg.mode === 'bronstein') {
    rem[side] += Math.min(usedTime, cfg.inc * 1000);
  }
  passTurn(side);
  beep();
  send({ t: 'press', side, clk: Math.round(rem[side]) });
  if (botTurn()) {
    running = false;
  }
  saveRun();
}

/* Stores the clock under the number of the move that is being finished, in case it is taken back */
function saveSnapshot(used) {
  snapshots[moves[0] + moves[1] + 1] = { rem: rem.slice(), moves: moves.slice(), active, used };
}

function passTurn(side) {
  moves[side]++;
  active = 1 - side;
  usedTime = 0;
}

function startClock() {
  running = true;
  lastTick = performance.now();
  keepAwake(true);
  beep();
}

function togglePause() {
  if (over) {
    return;
  }
  if (active !== null && botTurn()) {
    return botStep(true);
  }
  if (running) {
    updateTime();
    running = false;
    keepAwake(false);
    saveRun();
  } else {
    if (active === null) {
      active = 0;
      send({ t: 'begin' });
      if (botTurn()) {
        keepAwake(true);
        saveRun();
        return render();
      }
    }
    startClock();
  }
  render();
}

/* ---------- Sound and screen ---------- */

/* Short tone; frequency in Hz, duration in seconds */
function beep(frequency = 600, duration = 0.04) {
  if (!cfg.sound) {
    return;
  }
  try {
    audio = audio || new AudioContext();
    audio.resume();
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.15, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + duration);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + duration);
  } catch (e) {}
}

/* Browsers without wake lock, or without HTTPS, keep the screen on while a video plays.
   This one is tiny, silent and never added to the page. */
const noSleepVideo = document.createElement('video');
noSleepVideo.loop = true;
noSleepVideo.setAttribute('playsinline', '');
noSleepVideo.src =
  'data:video/mp4;base64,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';
/* Keeps the screen on while the clock runs */
async function keepAwake(on) {
  if (!navigator.wakeLock) {
    try {
      if (on) {
        noSleepVideo.play().catch(() => {});
      } else {
        noSleepVideo.pause();
      }
    } catch (e) {}
    return;
  }
  try {
    if (on && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.onrelease = () => (wakeLock = null);
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch (e) {}
}

/* ---------- Display ---------- */

/* 5:00, 1:05:00, or tenths of a second below 20 s: 19.9 */
function formatTime(ms) {
  if (ms < 20000 && ms > 0) {
    return (Math.floor(ms / 100) / 10).toFixed(1);
  }
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

/* "Anna · 1043", "Bot · 1200" or just the color */
function playerLabel(side) {
  if (cfg.bot === side) {
    return 'Bot · ' + cfg.elo;
  }
  const player = st && st.players && st.players[side];
  const rating = player && player.elo && player.name === cfg.names[side] ? ' · ' + player.elo : '';
  return (cfg.names[side] || sideName(side)) + rating;
}

const svgIcon = (content) => `<svg viewBox="0 0 24 24">${content}</svg>`;
const setText = (el, text) => {
  if (el.textContent !== text) {
    el.textContent = text;
  }
};
let pauseIcon; // value of `running` that the pause button shows
let soundIcon; // value of `cfg.sound` that the sound button shows
/* Runs many times per second, so it only touches the page where something has changed */
function render() {
  sideButtons.forEach((el, side) => {
    const time = el.querySelector('.time');
    const timeText = formatTime(rem[side]);
    setText(time, timeText);
    time.classList.toggle('long', timeText.length > 5);
    el.classList.toggle('active', active === side && !over);
    el.classList.toggle('low', rem[side] < 20000 && cfg.t[side] > 30 && rem[side] > 0);
    el.classList.toggle('flag', over && rem[side] === 0);
    setText(el.querySelector('.moves'), 'Moves ' + moves[side]);
    setText(el.querySelector('.meta span'), playerLabel(side));
  });
  updateInfo();
  if (pauseIcon !== running) {
    pauseIcon = running;
    $('pause').innerHTML = svgIcon(running ? '<path d="M9 5v14M15 5v14"/>' : '<path d="M8 5l11 7-11 7z"/>');
  }
  if (soundIcon !== cfg.sound) {
    soundIcon = cfg.sound;
    $('sound').innerHTML = svgIcon(
      '<path d="M4 9v6h4l5 4V5L8 9z"/>' +
        (cfg.sound ? '<path d="M17 9a4 4 0 0 1 0 6"/>' : '<path d="M17 10l4 4M21 10l-4 4"/>'),
    );
  }
}

/* Everything that comes from the camera phone: connection dot, last moves, evaluation bar, notice bar */
function updateInfo() {
  const gameButton = $('game');
  const connection = peers > 0 && st ? (st.ready ? 'ok' : 'setup') : 'off';
  if (gameButton.dataset.s !== connection) {
    gameButton.dataset.s = connection;
  }
  const key = JSON.stringify([st && st.rev, peers, over, running, active, moves, bp.opened]);
  if (key === infoKey) {
    return;
  }
  infoKey = key;
  const game = st ? annotate(st) : null;
  const showRating = st && (st.live || st.result);
  sideButtons.forEach((el, side) => showLastMove(el, side, game, showRating));
  showEvaluation(game, showRating);
  if (st && st.ready) {
    skipped = false;
  }
  const notice = noticeText(game);
  $('notice').hidden = $('msg').hidden = !notice;
  $('msg').textContent = notice;
  const ply = questionedMove();
  $('yes').hidden = !ply;
  $('yes').dataset.ply = ply;
  $('yes').dataset.san = ply ? st.moves[ply - 1].san : '';
}

/* Last move of a side with its rating, and the lead in material if this side is ahead */
function showLastMove(el, side, game, showRating) {
  const move = game && game.moves.filter((m) => m.white === !side).at(-1);
  const label = el.querySelector('.mv');
  label.textContent = move ? move.san + (move.sure ? '' : ' ?') + ' ' : '';
  if (move && showRating && move.rate) {
    const [symbol, text, color] = CLS[move.rate.k];
    const rating = document.createElement('small');
    rating.textContent = symbol + ' ' + text;
    // The active side has a light background, where the colors would be hard to read
    if (!el.classList.contains('active')) {
      rating.style.color = color;
    }
    label.append(rating);
  }
  const lead = game ? material(game.fens[game.moves.length]).diff * (side ? -1 : 1) : 0;
  el.querySelector('.mat').textContent = lead > 0 ? '+' + lead : '';
}

/* Evaluation bar between the clocks: the light part is White's winning chance */
function showEvaluation(game, visible) {
  const count = game ? game.moves.length : 0;
  const evaluation = game && game.an[game.fens[count]];
  $('ev').hidden = !visible || !evaluation;
  if (visible && evaluation) {
    // mate 0: the side that has just moved has won
    const chance = evaluation.mate === 0 ? (count % 2 ? 100 : 0) : WIN(evaluation.cp, evaluation.mate);
    $('ev').firstChild.style.width = chance + '%';
  }
}

const showsBotNotice = () => botTurn() && active !== null && !bp.opened && !(st && (st.illegal || st.result));

/* Number of the half-move that the notice bar asks about: the one that is being checked, otherwise the first
   uncertain one. 0 if there is none, or if the bar has something more important to say. */
function questionedMove() {
  if (peers === -2 || !st || showsBotNotice() || (st.illegal && cfg.guard) || st.warn) {
    return 0;
  }
  return st.moves[st.checking - 1] ? st.checking : st.moves.findIndex((move) => !move.sure) + 1;
}

/* Text of the yellow notice bar, empty to hide it. Tapping the bar is handled below. */
function noticeText(game) {
  if (peers === -2) {
    return 'Not connected. Tap to enter the code';
  }
  if (showsBotNotice()) {
    return botNoticeText();
  }
  if (!st) {
    return '';
  }
  if (st.illegal && cfg.guard) {
    return 'Illegal move? Tap to sort it out';
  }
  if (st.warn) {
    return st.warn;
  }
  const ply = questionedMove();
  if (ply) {
    const { san } = st.moves[ply - 1];
    return st.checking === ply
      ? `Checking ${san} again…`
      : `Was move ${(ply + 1) >> 1} really ${san}? Tap to fix`;
  }
  if (st.result && game.moves.length) {
    return (st.why ? st.why + '. ' : '') + 'View analysis';
  }
  if (peers > 0 && !st.ready) {
    return 'The camera is not aligned yet';
  }
  return '';
}

function botNoticeText() {
  const count = moves[0] + moves[1];
  if (!(st && st.ready && peers > 0)) {
    return 'The bot needs the camera';
  }
  if (st.moves.length < count || st.checking) {
    return 'Recognizing your move…';
  }
  if (st.bot && st.bot.move && st.bot.move.ply === count + 1) {
    return "View the bot's move";
  }
  return !st.moves.length || st.moves.at(-1).sure ? 'The bot is thinking…' : 'Confirm your move';
}

/* Tap on the notice bar: go to wherever its text points */
$('msg').onclick = () => {
  if (peers === -2) {
    return openPairDialog();
  }
  if (!st) {
    return;
  }
  if (active !== null && botTurn() && !st.illegal && !st.result && !st.warn && st.ready) {
    botStep(true);
    return;
  }
  if (st.illegal) {
    if (!$('ill').open) {
      $('ill').showModal();
    }
    return;
  }
  // st.slip: the camera seems to have moved, so it has to be aligned again
  if ((!st.warn && !st.ready && peers > 0) || st.slip) {
    if (st.slip) {
      st.warn = '';
      st.slip = false;
      send({ t: 'ack' });
    }
    openRemote();
    return;
  }
  if (st.warn) {
    st.warn = '';
    infoKey = '';
    send({ t: 'ack' });
    return;
  }
  const ply = questionedMove();
  if (ply) {
    openGame(ply, true);
  } else {
    openGame();
  }
};

/* Confirms the move the notice bar asks about, without stopping the clock */
$('yes').onclick = () => {
  const { ply, san } = $('yes').dataset;
  $('yes').hidden = true;
  send({ t: 'fix', ply: +ply, san });
};

/* ---------- Clock buttons and toolbar ---------- */

sideButtons.forEach((el, side) => {
  // pointerdown reacts faster than click
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    press(side);
  });
  // detail 0: the click comes from the keyboard or a screen reader, without a pointerdown
  el.addEventListener('click', (e) => {
    if (e.detail === 0) {
      press(side);
    }
  });
});

function openRemote() {
  if (running) {
    togglePause();
  }
  rm.open();
}

$('game').onclick = () => openGame();
$('cam').onclick = openRemote;
$('pause').onclick = togglePause;
// While the clock runs, the first tap only pauses
$('reset').onclick = pauseOrNewGame;
$('sound').onclick = () => {
  cfg.sound = !cfg.sound;
  saveConfig();
  render();
};
$('full').onclick = () => {
  try {
    const change = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    if (change) {
      change.catch(() => {});
    }
  } catch (e) {}
};
if (!document.documentElement.requestFullscreen) {
  $('full').style.display = 'none';
}

$('settings').onclick = () => {
  if (running) {
    togglePause();
  }
  fillSettings();
  settingsDialog.showModal();
};

/* ---------- Settings dialog ----------
   Fields with a 0 or 1 at the end of the id belong to White or Black. */

function fillSettings() {
  cfg.t.forEach((seconds, side) => {
    $('h' + side).value = Math.floor(seconds / 3600);
    $('m' + side).value = Math.floor(seconds / 60) % 60;
    $('c' + side).value = seconds % 60;
  });
  $('inc').value = cfg.inc;
  $('mode').value = cfg.mode;
  $('live').value = cfg.live ? '1' : '0';
  $('guard').value = cfg.guard ? '1' : '0';
  $('foe').value = cfg.bot === null ? '' : String(cfg.bot);
  $('elo').value = cfg.elo;
  cfg.cc = cfg.cc || ['', ''];
  [0, 1].forEach((side) => {
    $('n' + side).value = cfg.names[side];
    $('cc' + side).value = cfg.cc[side] || '';
    $('cco' + side).textContent = '';
  });
  updateOpponent();
}

/* Bot strength is only shown with a bot, and the bot needs neither a name nor a chess.com account */
function updateOpponent() {
  const botSide = $('foe').value;
  $('elorow').hidden = botSide === '';
  $('elov').textContent = $('elo').value;
  [0, 1].forEach((side) => {
    const isBot = botSide === String(side);
    $('n' + side).disabled = isBot;
    $('n' + side).placeholder = isBot ? 'Bot' : sideName(side);
    $('ccb' + side).parentElement.hidden = isBot;
    if (isBot) {
      $('cco' + side).textContent = '';
    }
  });
}

$('foe').onchange = $('elo').oninput = updateOpponent;

/* Saves the settings and starts a new game with them. The times are already in cfg. */
function applySettings() {
  cfg.live = $('live').value === '1';
  cfg.guard = $('guard').value === '1';
  cfg.bot = $('foe').value === '' ? null : +$('foe').value;
  cfg.elo = +$('elo').value;
  cfg.names = [0, 1].map((side) => $('n' + side).value.trim());
  // The name was edited after its rating had been stored: move the rating to the new name
  chosenRatings.forEach((rating, side) => {
    if (rating && cfg.names[side] && cfg.names[side] !== rating.name && cfg.bot !== side) {
      send({ ...rating, name: cfg.names[side], old: rating.name });
    }
  });
  chosenRatings = [null, null];
  saveConfig();
  settingsDialog.close();
  newGame();
}

$('form').onsubmit = (e) => {
  e.preventDefault();
  const number = (id, max) => Math.min(max, Math.max(0, parseInt($(id).value) || 0));
  cfg.t = [0, 1].map(
    (side) => number('h' + side, 9) * 3600 + number('m' + side, 59) * 60 + number('c' + side, 59) || 1,
  );
  cfg.inc = number('inc', 180);
  cfg.mode = $('mode').value;
  applySettings();
};

$('cancel').onclick = () => {
  chosenRatings = [null, null];
  settingsDialog.close();
};
$('games').onclick = () => {
  settingsDialog.close();
  send({ t: 'games' });
};

// Presets: minutes and bonus in seconds. One tap starts a new game.
[
  [1, 0],
  [2, 1],
  [3, 0],
  [3, 2],
  [5, 0],
  [5, 3],
  [10, 0],
  [15, 10],
  [30, 0],
].forEach(([minutes, bonus]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = `${minutes} + ${bonus}`;
  button.onclick = () => {
    cfg.t = [minutes * 60, minutes * 60];
    cfg.inc = bonus;
    cfg.mode = 'fischer';
    applySettings();
  };
  $('presets').append(button);
});

/* ---------- Ratings from chess.com ----------
   The camera phone asks chess.com. The first rating of the answer is used right away, the others can be
   tapped. */

const ratingTimers = [0, 0]; // per side: gives up waiting for the answer
let chosenRatings = [null, null]; // per side: last `ccset` message sent while the dialog is open
const chessComUser = (side) =>
  $('cc' + side)
    .value.trim()
    .replace(/^@/, '');

function requestRatings(side) {
  const user = chessComUser(side);
  if (!user) {
    return;
  }
  const output = $('cco' + side);
  output.className = 'ccout';
  if (peers < 1) {
    output.className = 'ccout bad';
    output.textContent = 'Connect the camera phone first.';
    return;
  }
  output.textContent = 'Asking chess.com…';
  send({ t: 'cc', side, user });
  clearTimeout(ratingTimers[side]);
  // The app itself gives up on chess.com after 18 seconds
  ratingTimers[side] = setTimeout(() => {
    output.className = 'ccout bad';
    output.textContent = 'No answer. Is the camera phone online?';
  }, 22000);
}

[0, 1].forEach((side) => {
  $('ccb' + side).onclick = () => requestRatings(side);
  $('cc' + side).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault(); // would submit the settings
      requestRatings(side);
    }
  });
});

/* Answer to requestRatings(): {side, user, list: [{kind, elo}], err} */
function showRatings(msg) {
  const side = msg.side === 1 ? 1 : 0;
  const output = $('cco' + side);
  clearTimeout(ratingTimers[side]);
  // Ignore the answer if another name has been typed in the meantime
  if (chessComUser(side).toLowerCase() !== String(msg.user).toLowerCase()) {
    return;
  }
  if (msg.err) {
    output.className = 'ccout bad';
    output.textContent = msg.err;
    return;
  }
  const nameField = $('n' + side);
  const defaultName = msg.user.slice(0, 20);
  if (!nameField.value.trim()) {
    nameField.value = defaultName;
  }
  cfg.cc[side] = msg.user;
  saveConfig();
  const choose = (rating) => {
    const name = nameField.value.trim() || defaultName;
    chosenRatings[side] = { t: 'ccset', name, user: msg.user, kind: rating.kind, elo: rating.elo };
    send(chosenRatings[side]);
    output.className = 'ccout';
    output.textContent = `${name} starts at ${rating.elo} (${rating.kind}).`;
    if (msg.list.length > 1) {
      const options = document.createElement('div');
      for (const option of msg.list) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = option.kind + ' ' + option.elo;
        button.setAttribute('aria-pressed', option === rating);
        button.onclick = () => choose(option);
        options.append(button);
      }
      output.append(options);
    }
  };
  choose(msg.list[0]);
}

/* ---------- Keyboard: space presses the clock, P pauses, R pauses or starts a new game ---------- */

addEventListener('keydown', (e) => {
  const dialogOpen = settingsDialog.open || $('ill').open || $('pair').open;
  if (dialogOpen || rv.opened || rm.opened || bp.opened || e.repeat) {
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    if (running) {
      press(active);
    } else {
      togglePause();
    }
  }
  if (e.code === 'KeyP') {
    togglePause();
  }
  if (e.code === 'KeyR') {
    pauseOrNewGame();
  }
});

/* ---------- Start ---------- */

// The browser drops the wake lock when the page is hidden
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && running) {
    keepAwake(true);
  }
});

let savedRun = null;
try {
  savedRun = JSON.parse(localStorage.getItem('chessclock-run'));
} catch (e) {}
reset();
// Go on with a game that was interrupted less than three hours ago, paused
if (savedRun && savedRun.active != null && !savedRun.over && Date.now() - savedRun.at < 3 * 3600e3) {
  rem = savedRun.rem;
  moves = savedRun.moves;
  active = savedRun.active;
  gameId = savedRun.gid || 0;
  saveRun();
} else {
  send({ t: 'init', cfg: setupMsg() });
}

addEventListener('pagehide', () => {
  updateTime();
  if (running) {
    saveRun();
  }
});

/* Keeps the display up to date. Below 20 seconds it shows tenths, which needs every animation frame. Otherwise
   it is enough to come back when the next second is over, or after 100 ms. This saves the battery. */
function tick() {
  updateTime();
  render();
  if (running && rem[active] < 20000) {
    requestAnimationFrame(tick);
  } else {
    setTimeout(() => requestAnimationFrame(tick), running ? Math.min(100, rem[active] % 1000) : 100);
  }
}
tick();
