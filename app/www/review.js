/*
 * Game viewer shared by the clock page and the camera page: board, move list, evaluation, move
 * correction and PGN export. Also contains the list of past games.
 *
 * Evaluations come from Stockfish and are stored per position:
 *   game.analysis[fen] = { cp, best } or { mate, best }
 * cp (centipawns) and mate (moves until mate) are from White's point of view: positive is good for
 * White. mate === 0 means that the side to move is checkmated. best is the engine's favorite move in
 * UCI notation, for example "e2e4", or null if there is no legal move.
 */

/* Piece values in pawns, used for the material balance */
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/* White's winning chances in percent (0..100), using the logistic curve known from Lichess */
const WIN = (cp, mate) =>
  mate != null ? (mate > 0 ? 100 : 0) : 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

/* Move categories: symbol, label, color */
const CLS = {
  best: ['★', 'Best', '#7cc47f'],
  great: ['✓', 'Excellent', '#7cc47f'],
  good: ['·', 'Good', '#9aa0a6'],
  inacc: ['?!', 'Inaccuracy', '#e8c14a'],
  mistake: ['?', 'Mistake', '#ee9147'],
  blunder: ['??', 'Blunder', '#e5484d'],
};

const START_FEN = new Chess().fen();
const RESULT_TEXT = { '1-0': 'White wins', '0-1': 'Black wins', '1/2-1/2': 'Draw' };
const sideName = (side) => (side ? 'Black' : 'White');

/* SVG paths of the pieces in a 45 x 45 box, the same shapes for both colors */
const PIECE_SHAPES = {
  p: '<circle cx="22" cy="14" r="6.5"/><path d="M15 38h14c0-7-4-9-4-16h-6c0 7-4 9-4 16z"/>',
  r: '<path d="M13 8h5v4h3V8h3v4h3V8h5v9H13z"/><path d="M16 19h13l2 13H14zM12 34h21v4H12z"/>',
  n: '<path d="M14 38h18c1-12-1-24-13-27l-2-4-2 6c-4 3-6 7-7 12l4 3 6-4c0 5-5 7-4 14z"/>',
  b: '<circle cx="22.500" cy="7" r="3"/><path d="M22.500 11c-6 4-8 9-5 14h10c3-5 1-10-5-14zM17 27h11l2 6H15zM12 35h21v3H12z"/>',
  q: '<path d="M9 13l6 9 2-13 5.500 11L28 9l2 13 6-9-4 18H13z"/><path d="M13 33h19v5H13z"/>',
  k: '<path d="M20.500 4h4v4h4v4h-4v5h-4v-5h-4V8h4z"/><path d="M22.500 18c-6-5-14-1-12 6 1 3 3 5 4 8h16c1-3 3-5 4-8 2-7-6-11-12-6z"/><path d="M13 34h19v4H13z"/>',
};

/* SVG markup of one piece, given its FEN letter (upper case is White) */
const pieceSvg = (letter) => {
  const white = letter !== letter.toLowerCase();
  const fill = white ? '#f3e2b8' : '#5b2723';
  const stroke = white ? '#5a4220' : '#1c0b09';
  const shape = PIECE_SHAPES[letter.toLowerCase()];
  return `<svg viewBox="0 0 45 45" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round">${shape}</svg>`;
};

/*
 * Markup of the 64 squares for a .rv-board element.
 * highlight is a list of square names ("e4") that get a tint of the given CSS color.
 * With flip, Black's side is at the bottom.
 */
function boardHtml(fen, highlight, color, flip) {
  // Pieces from a8 to h8, then a7 to h7 and so on, '' for an empty square
  const pieces = [];
  for (const c of fen.split(' ')[0]) {
    if (c === '/') {
      continue;
    }
    if (c >= '1' && c <= '8') {
      for (let i = 0; i < +c; i++) {
        pieces.push('');
      }
    } else {
      pieces.push(c);
    }
  }
  const order = [...pieces.keys()];
  if (flip) {
    order.reverse();
  }
  return order
    .map((index, position) => {
      const file = 'abcdefgh'[index % 8];
      const rank = 8 - (index >> 3);
      const shade = ((index >> 3) + index) % 2 ? 'd' : 'l';
      const tint = highlight.includes(file + rank) ? ` style="box-shadow:inset 0 0 0 99px ${color}"` : '';
      const piece = pieces[index] ? pieceSvg(pieces[index]) : '';
      const rankLabel = position % 8 === 0 ? `<u>${rank}</u>` : '';
      const fileLabel = position > 55 ? `<s>${file}</s>` : '';
      return `<div class="${shade}"${tint}>${piece}${rankLabel}${fileLabel}</div>`;
    })
    .join('');
}

/* Short text for an evaluation: "+0.4", "#-3" (Black mates in 3) or "Checkmate" */
function evalText(evaluation) {
  if (!evaluation) {
    return '';
  }
  if (evaluation.mate != null) {
    return evaluation.mate === 0 ? 'Checkmate' : '#' + evaluation.mate;
  }
  return (evaluation.cp >= 0 ? '+' : '') + (evaluation.cp / 100).toFixed(1);
}

/*
 * Rates one move by how much it lowers the winning chances of the player.
 * before and after are the evaluations of the positions around the move, uci is the move played,
 * white tells whether White played it. Returns null while an evaluation is missing, otherwise
 *   k     category, a key of CLS
 *   loss  lost winning chances in percentage points
 *   acc   accuracy of the move, 0..100 (Lichess formula)
 */
function rateMove(before, after, uci, white) {
  if (!before || !after) {
    return null;
  }
  const sign = white ? 1 : -1;
  const winBefore = WIN(before.cp, before.mate);
  const winAfter = after.mate === 0 ? (white ? 100 : 0) : WIN(after.cp, after.mate);
  const loss = Math.max(0, sign * (winBefore - winAfter));
  let k = 'blunder';
  if (before.best === uci) {
    k = 'best';
  } else if (loss < 2) {
    k = 'great';
  } else if (loss < 5) {
    k = 'good';
  } else if (loss < 10) {
    k = 'inacc';
  } else if (loss < 20) {
    k = 'mistake';
  }
  return { k, loss, acc: Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669)) };
}

const playedMoves = new Map(); // results of playMove() by position and move
/*
 * Plays a move (SAN) in a position. Returns { fen: next position, uci: the move }, throws if it is illegal.
 * The results are kept: the views replay the whole game after every message, and applying the rules of chess
 * takes most of the time.
 */
function playMove(fen, san) {
  const key = fen + ' ' + san;
  let played = playedMoves.get(key);
  if (!played) {
    const { from, to, promotion, after } = new Chess(fen).move(san);
    played = { fen: after, uci: from + to + (promotion || '') };
    if (playedMoves.size > 2000) {
      playedMoves.clear();
    }
    playedMoves.set(key, played);
  }
  return played;
}

/*
 * Derives everything the views need from the move list and the analysis of a game:
 *   moves  the moves with uci, white (played by White?) and rate (see rateMove) added
 *   fens   the positions, fens[n] is the one after n half-moves
 *   an     the analysis by FEN
 *   acc    average accuracy [White, Black], 0..100 or null
 *   perf   performance rating [White, Black] in Elo, or null for fewer than 10 analyzed moves
 */
function annotate(game) {
  const moves = [];
  const fens = [START_FEN];
  for (const move of game.moves) {
    const fen = fens.at(-1);
    let played;
    try {
      played = playMove(fen, move.san);
    } catch (e) {
      break;
    }
    fens.push(played.fen);
    moves.push({ ...move, uci: played.uci, white: fen.split(' ')[1] === 'w' });
  }
  const analysis = game.analysis || {};
  moves.forEach((move, i) => {
    move.rate = rateMove(analysis[fens[i]], analysis[fens[i + 1]], move.uci, move.white);
  });
  const sum = (numbers) => numbers.reduce((x, y) => x + y, 0);

  const accuracy = (white) => {
    const values = moves.filter((m) => m.white === white && m.rate).map((m) => m.rate.acc);
    return values.length ? sum(values) / values.length : null;
  };

  // Performance: average loss per move in centipawns, roughly converted to Elo.
  // Evaluations are capped at 10 pawns, so that a won position does not distort the average.
  const capped = (e) =>
    e.mate != null ? (e.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, e.cp));
  const performanceRating = (white) => {
    const losses = [];
    moves.forEach((move, i) => {
      const before = analysis[fens[i]];
      const after = analysis[fens[i + 1]];
      if (move.white !== white || !before || !after) {
        return;
      }
      losses.push(
        move.rate.k === 'best' || after.mate === 0
          ? 0
          : Math.max(0, (white ? 1 : -1) * (capped(before) - capped(after))),
      );
    });
    if (losses.length < 10) {
      return null;
    }
    const elo = 3100 * Math.exp((-0.01 * sum(losses)) / losses.length);
    return Math.round(Math.max(200, Math.min(2900, elo)) / 50) * 50;
  };

  return {
    moves,
    fens,
    an: analysis,
    acc: [accuracy(true), accuracy(false)],
    perf: [performanceRating(true), performanceRating(false)],
  };
}

/*
 * Material of a position:
 *   diff      balance in pawns, positive if White has more
 *   captured  [pieces taken by White, pieces taken by Black] as FEN letters
 * Captures are derived from the pieces missing from the full set, so a promoted pawn counts as captured.
 */
function material(fen) {
  const counts = {};
  const fullSet = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  for (const c of fen.split(' ')[0]) {
    if (/[a-z]/i.test(c)) {
      counts[c] = (counts[c] || 0) + 1;
    }
  }
  let diff = 0;
  const captured = [[], []];
  for (const black in fullSet) {
    const white = black.toUpperCase();
    diff += PIECE_VALUES[black] * ((counts[white] || 0) - (counts[black] || 0));
    for (let i = counts[black] || 0; i < fullSet[black]; i++) {
      captured[0].push(black);
    }
    for (let i = counts[white] || 0; i < fullSet[black]; i++) {
      captured[1].push(white);
    }
  }
  return { diff, captured };
}

const pad2 = (n) => String(n).padStart(2, '0');

/* The game as PGN, with [%eval] and [%clk] comments where evaluations and clock times are known */
function pgn(game) {
  const date = new Date(game.date || Date.now());
  const result = game.result || '*';
  const data = annotate(game);
  const players = game.players || [];
  // Quotes and backslashes would break the header line
  const name = (side) => ((players[side] && players[side].name) || sideName(side)).replace(/["\\]/g, '');
  const clockTime = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${(s / 3600) | 0}:${pad2(((s / 60) | 0) % 60)}:${pad2(s % 60)}`;
  };

  const headers = [
    ['Event', 'Over-the-board game'],
    ['Site', '?'],
    ['Date', `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`],
    ['Round', '?'],
    ['White', name(0)],
    ['Black', name(1)],
  ];
  for (const side of [0, 1]) {
    if (players[side] && players[side].elo) {
      headers.push([sideName(side) + 'Elo', players[side].elo]);
    }
  }
  headers.push(['Result', result]);

  let text = headers.map(([key, value]) => `[${key} "${value}"]\n`).join('') + '\n';
  data.moves.forEach((move, i) => {
    const evaluation = data.an[data.fens[i + 1]];
    const comments = [];
    if (evaluation && evaluation.mate !== 0) {
      const value = evaluation.mate != null ? '#' + evaluation.mate : (evaluation.cp / 100).toFixed(2);
      comments.push(`[%eval ${value}]`);
    }
    if (move.clk != null) {
      comments.push(`[%clk ${clockTime(move.clk)}]`);
    }
    if (move.white) {
      text += `${i / 2 + 1}. `;
    } else if (comments.length || i === 0) {
      text += `${(i + 1) / 2}... `;
    }
    text += move.san + ' ';
    if (comments.length) {
      text += `{ ${comments.join(' ')} } `;
    }
  });
  return text + result + '\n';
}

/*
 * Copies text to the clipboard and returns whether it worked. navigator.clipboard is not available
 * here, because the pages are served over plain HTTP.
 */
function copyText(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.style.cssText = 'position:fixed;opacity:0';
  (document.querySelector('.rv') || document.body).append(area);
  area.focus();
  area.select();
  area.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (e) {}
  area.remove();
  return ok;
}

/* Sets innerHTML only if the markup changed. Replacing a button during a tap would lose the tap. */
const setHtml = (el, html) => {
  if (el._html !== html) {
    el._html = html;
    el.innerHTML = html;
  }
};

/* Local date and time in parts, the same in every locale: ['2026-12-31', '18', '30'] */
const dateParts = (date) => {
  const d = new Date(date);
  const day = [d.getFullYear(), pad2(d.getMonth() + 1), pad2(d.getDate())].join('-');
  return [day, pad2(d.getHours()), pad2(d.getMinutes())];
};

/*
 * Saves text as a file: to the Downloads folder inside the app, otherwise as a browser download.
 * Returns a message to show.
 */
function saveText(name, text) {
  if (window.App && App.saveText) {
    return App.saveText(name, text);
  }
  const anchor = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-chess-pgn' }));
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
  return 'File saved: ' + name;
}

/*
 * Opens the list of past games on top of the page.
 *   list     saved games
 *   players  ratings by player name: { games, elo, cc: { kind, elo } }, cc is the chess.com rating
 *   open     called with the game that was tapped
 * Player names are typed in by people, so they are only ever inserted as textContent.
 */
function GamesList(list, players, open) {
  const el = document.createElement('div');
  el.className = 'rv gl';
  el.innerHTML = `
    <header>
      <b>Past games</b>
      <span class="rv-res"></span>
      <button aria-label="Close">✕</button>
    </header>
    <div class="rv-main rv-games"></div>`;
  el.querySelector('button').onclick = () => el.remove();
  const main = el.querySelector('.rv-main');
  document.body.append(el);
  if (!list.length) {
    main.textContent = 'No saved games yet.';
  }

  const ranking = Object.entries(players || {}).sort((a, b) => b[1].elo - a[1].elo);
  if (ranking.length) {
    const table = document.createElement('div');
    table.className = 'rv-elo';
    for (const [name, player] of ranking) {
      const row = document.createElement('p');
      const nameEl = document.createElement('span');
      const eloEl = document.createElement('b');
      const detailsEl = document.createElement('small');
      nameEl.textContent = name;
      eloEl.textContent = player.elo;
      detailsEl.textContent =
        player.games +
        (player.games === 1 ? ' game' : ' games') +
        (player.cc ? ' · chess.com ' + player.cc.kind + ' ' + player.cc.elo : '');
      row.append(nameEl, detailsEl, eloEl);
      table.append(row);
    }
    main.append(table);
  }

  if (list.length) {
    const box = document.createElement('div');
    const button = document.createElement('button');
    const message = document.createElement('p');
    box.className = 'rv-exp';
    button.textContent = 'All games as PGN';
    message.hidden = true;
    button.onclick = () => {
      message.textContent = saveText(
        `chess-games-${dateParts(Date.now())[0]}.pgn`,
        list.map((game) => pgn(game)).join('\n'),
      );
      message.hidden = false;
    };
    box.append(button, message);
    main.append(box);
  }

  for (const game of list) {
    const button = document.createElement('button');
    const [day, hour, minute] = dateParts(game.date);
    const count = Math.ceil(game.moves.length / 2);
    const details = [
      `${day} ${hour}:${minute}`,
      count + (count === 1 ? ' move' : ' moves'),
      game.result === '*' ? 'unfinished' : game.result,
    ];
    if (game.players) {
      details.push(game.players.map((player, side) => player.name || sideName(side)).join(' – '));
    }
    button.textContent = details.join(' · ');
    button.onclick = () => open({ ...game, archived: true, alts: [] });
    main.append(button);
  }
}

/*
 * The game viewer. It adds a hidden full screen element to the page and shows it on open().
 * opts:
 *   send(message)   passes a message to the camera
 *   visible(game)   whether the evaluation may be shown
 *   onclose()       optional, called when the viewer closes
 *   flush()         optional, writes pending log lines before the log is shared
 *   key             optional, access key for the log download
 */
function Review(opts) {
  const el = document.createElement('div');
  el.className = 'rv';
  el.hidden = true;
  el.innerHTML = `
    <header>
      <b>Game</b>
      <span class="rv-res"></span>
      <button data-a="close" aria-label="Close">✕</button>
    </header>
    <div class="rv-main">
      <div class="rv-boardrow">
        <div class="rv-bar"><i></i></div>
        <div class="rv-board"></div>
      </div>
      <div class="rv-mat"></div>
      <div class="rv-perf"></div>
      <div class="rv-info"></div>
      <svg class="rv-graph" preserveAspectRatio="none" viewBox="0 0 100 40"></svg>
      <div class="rv-nav">
        <button data-a="first">⏮</button>
        <button data-a="prev">◀</button>
        <button data-a="next">▶</button>
        <button data-a="last">⏭</button>
      </div>
      <div class="rv-check">
        <button data-a="fix">Fix move</button>
        <button class="yes">✓ That’s right</button>
      </div>
      <div class="rv-fix"></div>
      <div class="rv-list"></div>
      <div class="rv-acts">
        <button data-a="copy"></button>
        <button data-a="file">Save PGN</button>
      </div>
      <div class="rv-end"></div>
      <div class="rv-end rv-log"></div>
      <p class="rv-nt"></p>
    </div>`;
  document.body.append(el);
  const find = (selector) => el.querySelector(selector);

  let game = null;
  let ply = 0; // half-moves played in the position on the board, 0 is the starting position
  let fixing = false; // the list of moves for a correction is open
  let note = ''; // short message below the move, gone after the next tap

  /* Height of White's part of the evaluation bar and graph, 0..100 */
  const whiteShare = (evaluation, fen) => {
    if (evaluation.mate === 0) {
      return fen.split(' ')[1] === 'b' ? 100 : 0;
    }
    return WIN(evaluation.cp, evaluation.mate);
  };

  function drawBoard(data, showEval) {
    const fen = data.fens[ply];
    const move = data.moves[ply - 1];
    const color = move && showEval && move.rate ? CLS[move.rate.k][2] : '#c9a24b';
    const highlight = move ? [move.uci.slice(0, 2), move.uci.slice(2, 4)] : [];
    setHtml(find('.rv-board'), boardHtml(fen, highlight, color + '88', false));
    find('.rv-bar').hidden = !showEval;
    const evaluation = data.an[fen];
    if (showEval && evaluation) {
      find('.rv-bar i').style.height = whiteShare(evaluation, fen) + '%';
    }
  }

  /* One line per side: captured pieces, material advantage and accuracy */
  function drawMaterial(data, showEval) {
    const { diff, captured } = material(data.fens[ply]);
    const html = [0, 1]
      .map((side) => {
        const lead = side ? -diff : diff;
        const accuracy =
          showEval && game.result && data.acc[side] != null
            ? `<small>Accuracy ${data.acc[side].toFixed(0)}%</small>`
            : '';
        return `
          <span>
            <em>${sideName(side)}</em>
            ${captured[side].map(pieceSvg).join('')}
            <b>${lead > 0 ? '+' + lead : ''}</b>
            ${accuracy}
          </span>`;
      })
      .join('');
    setHtml(find('.rv-mat'), html);
  }

  /* Rating change and performance of both players. Names are inserted as text, never as HTML. */
  function drawRatings(data, showEval) {
    const box = find('.rv-perf');
    box.textContent = '';
    if (!game.result || !showEval) {
      return;
    }
    for (const side of [0, 1]) {
      const player = game.players && game.players[side];
      const rating = game.rating && game.rating[side];
      const parts = [];
      if (rating) {
        const change = rating.to - rating.from;
        parts.push(`Elo ${rating.from} → ${rating.to} (${change >= 0 ? '+' : ''}${change})`);
      }
      if (data.perf[side] && !(player && player.bot)) {
        parts.push('Performance in this game: about ' + data.perf[side]);
      }
      if (parts.length) {
        const row = document.createElement('p');
        const nameEl = document.createElement('b');
        nameEl.textContent = ((player && player.name) || sideName(side)) + ' ';
        row.append(nameEl, parts.join(' · '));
        box.append(row);
      }
    }
  }

  /* Text for the current move: category, evaluation and the better move */
  function moveHtml(data, showEval) {
    const move = data.moves[ply - 1];
    const fenBefore = data.fens[ply - 1];
    const before = data.an[fenBefore];
    const after = data.an[data.fens[ply]];
    let html = `<b>${(ply + 1) >> 1}${move.white ? '.' : '…'} ${move.san}</b>`;
    if (!move.sure) {
      html += ' <span class="q">may be wrong</span>';
    }
    if (!showEval) {
      return html;
    }
    if (move.rate) {
      const [symbol, label, color] = CLS[move.rate.k];
      html += ` <span style="color:${color}">${symbol} ${label}</span>`;
    }
    if (after) {
      html += ` <span>${evalText(after)}</span>`;
    }
    if (before && before.best && move.rate && move.rate.k !== 'best') {
      let better = '';
      try {
        better = new Chess(fenBefore).move({
          from: before.best.slice(0, 2),
          to: before.best.slice(2, 4),
          promotion: before.best[4],
        }).san;
      } catch (e) {}
      if (better) {
        html += `<br><small>${better} was better (${evalText(before)})</small>`;
      }
    }
    return html;
  }

  function drawInfo(data, showEval) {
    const count = data.moves.length;
    let html;
    if (ply) {
      html = moveHtml(data, showEval);
    } else {
      html = count ? 'Starting position' : 'No moves yet';
    }
    if (!showEval && count) {
      html += '<br><small>The evaluation appears after the game</small>';
    }
    const total = data.fens.length;
    const missing = data.fens.filter((fen) => !data.an[fen]).length;
    if (showEval && missing && count) {
      html += `<br><small>Analyzing: ${total - missing} of ${total} positions</small>`;
    }
    if (note) {
      html += `<br><small>${note}</small>`;
    }
    setHtml(find('.rv-info'), html);
  }

  /* Winning chances over the whole game, in a 100 x 40 box, with a line at the current move */
  function drawGraph(data, showEval) {
    const graph = find('.rv-graph');
    const count = data.moves.length;
    const visible = showEval && count > 1;
    graph.style.display = visible ? '' : 'none';
    if (!visible) {
      return;
    }
    const points = [];
    data.fens.forEach((fen, i) => {
      const evaluation = data.an[fen];
      if (evaluation) {
        points.push([(i / count) * 100, 40 - 0.4 * whiteShare(evaluation, fen)]);
      }
    });
    let area = '';
    if (points.length > 1) {
      const line = points.map((point) => point.map((n) => n.toFixed(2)).join(' ')).join('L');
      const startX = points[0][0];
      const endX = points[points.length - 1][0];
      area = `<path fill="#e9e6df" d="M${startX} 40L${line}L${endX} 40z"/>`;
    }
    const html = `
      <rect width="100" height="40" fill="#2a2a2e"/>
      ${area}
      <path stroke="#77777c" stroke-width=".3" d="M0 20H100"/>
      <path stroke="#c9a24b" stroke-width=".7" d="M${(ply / count) * 100} 0V40"/>`;
    setHtml(graph, html);
  }

  function drawMoveList(data, showEval) {
    const html = data.moves
      .map((move, i) => {
        const number = move.white ? `<span class="n">${i / 2 + 1}.</span>` : '';
        const classes = (i + 1 === ply ? 'on' : '') + (move.sure ? '' : ' q');
        const unsure = move.sure ? '' : ' <sup>unsure</sup>';
        let symbol = '';
        if (showEval && move.rate && move.rate.k !== 'good') {
          const [sign, , color] = CLS[move.rate.k];
          symbol = `<i style="color:${color}">${sign}</i>`;
        }
        return `${number}<button data-p="${i + 1}" class="${classes}">${move.san}${unsure}${symbol}</button>`;
      })
      .join('');
    setHtml(find('.rv-list'), html);
  }

  /*
   * Buttons with all legal moves of the position before the current move, to correct a move that was
   * recognized wrong. The candidates of the camera (game.alts) come first, the most likely one in green.
   * An uncertain move can also be confirmed without opening the list.
   */
  function drawCorrection(data) {
    const move = data.moves[ply - 1];
    const editable = !game.archived && !!move;
    find('.rv-check').hidden = !editable;
    const confirm = find('.rv-check .yes');
    confirm.hidden = !editable || move.sure;
    confirm.dataset.f = editable ? move.san : '';
    find('.rv-fix').hidden = !fixing || !editable;
    if (!fixing || !editable) {
      return;
    }
    const legalMoves = new Chess(data.fens[ply - 1]).moves();
    const candidates = (game.alts && game.alts[ply]) || [move.san];
    const likely = candidates.filter((san) => legalMoves.includes(san));
    const others = legalMoves.filter((san) => !likely.includes(san)).sort();
    const buttons = likely
      .concat(others)
      .map(
        (san, i) =>
          `<button data-f="${san}" class="${i >= likely.length ? '' : i ? 'alt' : 'yes'}">${san}</button>`,
      )
      .join('');
    setHtml(
      find('.rv-fix'),
      `<p>Which move was really played?</p>
      ${buttons}
      <button data-d="1">No move, delete this entry</button>`,
    );
  }

  /* Buttons below the move list: end the game, export and log */
  function drawActions(data) {
    const count = data.moves.length;
    const canEnd = !game.archived && !game.result && count;
    setHtml(
      find('.rv-end'),
      canEnd
        ? `<p>End game</p>
          <button data-r="1-0">1–0</button>
          <button data-r="1/2-1/2">Draw</button>
          <button data-r="0-1">0–1</button>`
        : '',
    );
    find('[data-a=copy]').textContent = window.App && App.share ? 'Share PGN' : 'Copy PGN';

    const logBox = find('.rv-log');
    const logButtons =
      window.App && App.saveLog
        ? '<button data-a="share">Share or save log</button>'
        : `<a class="b" data-a="dl" download>Download log to this device</a>
          <button data-a="log">Save on the camera phone</button>`;
    setHtml(logBox, count ? `<p>Log with images for troubleshooting</p>${logButtons}` : '');
    const download = logBox.querySelector('a');
    if (download) {
      download.href = '/api/log?role=clock&k=' + encodeURIComponent(opts.key || '') + '&g=' + game.date;
    }
    find('.rv-nt').textContent = game.note && count ? game.note : '';
  }

  /* Scrolls the move list (not the page) so that the current move is visible */
  function scrollToCurrentMove() {
    const current = find('.rv-list .on');
    if (!current) {
      return;
    }
    const list = find('.rv-list');
    const offset = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0 || offset > list.clientHeight - 48) {
      list.scrollTop += offset - list.clientHeight / 2;
    }
  }

  function draw() {
    if (el.hidden || !game) {
      return;
    }
    const data = annotate(game);
    const showEval = opts.visible(game);
    ply = Math.max(0, Math.min(ply, data.moves.length));
    find('.rv-res').textContent = game.result ? RESULT_TEXT[game.result] || '' : '';
    drawBoard(data, showEval);
    drawMaterial(data, showEval);
    drawRatings(data, showEval);
    drawInfo(data, showEval);
    drawGraph(data, showEval);
    drawMoveList(data, showEval);
    drawCorrection(data);
    drawActions(data);
    scrollToCurrentMove();
  }

  function close() {
    el.hidden = true;
    if (opts.onclose) {
      opts.onclose();
    }
  }

  /* While the evaluation is hidden, the exported PGN must not reveal it either */
  const exportPgn = () => pgn(opts.visible(game) ? game : { ...game, analysis: {} });

  /* Handlers for the buttons with a data-a attribute, except "close" */
  const actions = {
    first() {
      ply = 0;
    },
    prev() {
      ply = Math.max(0, ply - 1);
    },
    next() {
      ply = Math.min(game ? game.moves.length : 0, ply + 1);
    },
    last() {
      ply = game ? game.moves.length : 0;
    },
    fix() {
      fixing = !fixing;
    },
    log() {
      opts.send({ t: 'log', id: game.date });
    },
    share() {
      if (opts.flush) {
        opts.flush();
      }
      // Give the last log lines time to be written
      setTimeout(() => {
        note = App.saveLog(String(game.date), true);
        draw();
      }, 400);
    },
    copy() {
      const text = exportPgn();
      if (window.App && App.share) {
        App.share(text);
      } else {
        note = copyText(text) ? 'PGN copied' : 'Copying did not work';
      }
    },
    file() {
      const [day, hour, minute] = dateParts(game.date || Date.now());
      note = saveText(`chess-game-${day}-${hour}${minute}.pgn`, exportPgn());
    },
  };

  /*
   * Buttons carry their meaning in data attributes: data-p shows a position, data-f corrects the
   * current move, data-d deletes it, data-r ends the game and data-a is one of the actions.
   */
  el.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) {
      return;
    }
    const data = button.dataset;
    note = '';
    if (data.p) {
      ply = +data.p;
      fixing = false;
    }
    if (data.f) {
      opts.send({ t: 'fix', ply, san: data.f });
      fixing = false;
      note = button.closest('.rv-check') ? 'Confirming the move…' : 'Applying the correction…';
      setTimeout(() => {
        note = '';
        draw();
      }, 2500);
    }
    if (data.d) {
      opts.send({ t: 'drop', ply });
      fixing = false;
    }
    if (data.r) {
      opts.send({ t: 'over', result: data.r });
    }
    if (data.a === 'close') {
      close();
      return;
    }
    if (data.a) {
      actions[data.a]();
    }
    draw();
  });

  // In the capture phase, so that the keys do not reach the clock behind the viewer
  addEventListener(
    'keydown',
    (event) => {
      if (el.hidden || event.target.matches('input,select,textarea')) {
        return;
      }
      const action = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last', Escape: 'close' }[
        event.key
      ];
      if (action) {
        event.preventDefault();
        event.stopImmediatePropagation();
        find(`[data-a=${action}]`).click();
      }
    },
    true,
  );

  return {
    /* Shows a game at the given ply (default: the end). With startFixing, the correction is open. */
    open(newGame, startPly, startFixing) {
      game = newGame;
      el.hidden = false;
      ply = startPly ?? newGame.moves.length;
      fixing = !!startFixing;
      note = '';
      draw();
      if (newGame.archived) {
        // The camera then analyzes the positions that are still missing
        opts.send({ t: 'open', date: newGame.date });
      }
    },
    /* Adds new evaluations to the past game with this date, if it is the one on screen */
    patch(date, analysis) {
      if (game && game.archived && game.date === date) {
        game.analysis = { ...game.analysis, ...analysis };
        draw();
      }
    },
    close,
    /* Takes over the new state of the running game and follows it, unless an earlier move is shown */
    update(newGame) {
      if (game && game.archived && !el.hidden) {
        return;
      }
      const atEnd = !game || ply >= game.moves.length;
      game = newGame;
      if (atEnd && !fixing) {
        ply = newGame.moves.length;
      }
      if (!fixing) {
        draw();
      }
    },
    get opened() {
      return !el.hidden;
    },
  };
}
