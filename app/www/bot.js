/*
 * Card on the second device for games against the bot. It shows the bot's move as a board with arrows
 * and as step by step instructions, because a person has to carry it out on the real board. It also
 * asks for confirmation when the camera is not sure about the person's own move.
 */

/*
 * Instructions for carrying out a move by hand, one sentence per step.
 * move is a verbose move of chess.js: { from, to, piece, captured, promotion, flags } plus
 * white (played by White?). Flags: e = en passant, k = castling kingside, q = castling queenside.
 */
function moveSteps(move) {
  const names = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const pieceName = (piece, white) => `the ${white ? 'white' : 'black'} ${names[piece]}`;
  const steps = [];
  if (move.captured) {
    // En passant: the captured pawn stands next to the start square, not on the target square
    const enPassant = move.flags.includes('e');
    const square = enPassant ? move.to[0] + move.from[1] : move.to;
    const captured = pieceName(move.captured, !move.white);
    steps.push(`Take ${captured} on ${square} off the board${enPassant ? ' (en passant)' : ''}.`);
  }
  steps.push(`Move ${pieceName(move.piece, move.white)} from ${move.from} to ${move.to}.`);
  const rank = move.from[1];
  if (move.flags.includes('k')) {
    steps.push(`Castling: put the rook from h${rank} on f${rank}.`);
  }
  if (move.flags.includes('q')) {
    steps.push(`Castling: put the rook from a${rank} on d${rank}.`);
  }
  if (move.promotion) {
    steps.push(`Swap the pawn on ${move.to} for a ${names[move.promotion]}.`);
  }
  return steps;
}

/*
 * The card itself, a hidden full screen element until move() or ask() is called.
 * opts.onclose() is called when the person closes it to get back to the clock.
 *
 * move() and ask() are called again on every state update. A card that is already open is left
 * alone, and one that was closed by hand stays closed until there is a new one or force is set.
 */
function BotPanel(opts) {
  const el = document.createElement('div');
  el.className = 'rv bp';
  el.hidden = true;
  el.innerHTML = `
    <div class="rv-main" style="padding-top:6px">
      <div class="hd">
        <h3></h3>
        <button class="x" aria-label="Back to the clock">✕</button>
      </div>
      <div class="wrap">
        <div class="rv-board"></div>
        <svg class="arr" viewBox="0 0 8 8"></svg>
      </div>
      <ol></ol>
      <div class="go"></div>
    </div>`;
  document.body.append(el);
  const find = (selector) => el.querySelector(selector);

  let shownKey = ''; // identifies the card that is open
  let closedKey = ''; // identifies the card that was closed by hand
  find('.x').onclick = () => {
    closedKey = shownKey;
    shownKey = '';
    el.hidden = true;
    opts.onclose();
  };

  /*
   * Opens the card with this key. Returns false if there is nothing to draw, because it is already
   * open or was closed by hand.
   */
  function show(key, force) {
    if (key === closedKey && !force) {
      return false;
    }
    closedKey = '';
    el.hidden = false;
    if (key === shownKey) {
      return false;
    }
    shownKey = key;
    return true;
  }

  /* SVG arrow from one square center to another. Units are squares, the board is 8 x 8. */
  function arrowSvg([x1, y1], [x2, y2]) {
    const length = Math.hypot(x2 - x1, y2 - y1);
    const dx = (x2 - x1) / length;
    const dy = (y2 - y1) / length;
    // The shaft ends where the head begins
    const headX = x2 - dx * 0.42;
    const headY = y2 - dy * 0.42;
    const headWidth = 0.24; // half the width of the head
    const start = `${x1 + dx * 0.2} ${y1 + dy * 0.2}`;
    const tip = `${x2 - dx * 0.05} ${y2 - dy * 0.05}`;
    const left = `${headX - dy * headWidth} ${headY + dx * headWidth}`;
    const right = `${headX + dy * headWidth} ${headY - dx * headWidth}`;
    return `
      <path d="M${start}L${headX} ${headY}" stroke="#d8261c" stroke-width=".15" opacity=".9"/>
      <path d="M${tip}L${left}L${right}z" fill="#d8261c" opacity=".9"/>`;
  }

  /*
   * Draws the position with arrows, a list of [from, to] square names.
   * With flip, Black's side is at the bottom.
   */
  function drawBoard(fen, flip, arrows) {
    find('.rv-board').innerHTML = boardHtml(fen, arrows.flat(), '#ffd23f77', flip);
    const center = (square) => {
      const x = square.charCodeAt(0) - 97;
      const y = 8 - square[1];
      return flip ? [7.5 - x, 7.5 - y] : [x + 0.5, y + 0.5];
    };
    find('.arr').innerHTML = arrows
      .map(([from, to], i) => {
        // The arrows of king and rook overlap when castling, so they are moved apart
        const shift = arrows.length > 1 ? (i ? 0.2 : -0.2) : 0;
        const [x1, y1] = center(from);
        const [x2, y2] = center(to);
        return arrowSvg([x1, y1 + shift], [x2, y2 + shift]);
      })
      .join('');
  }

  /* buttons is a list of [label, onclick, primary] */
  function drawButtons(buttons) {
    find('.go').textContent = '';
    for (const [label, onclick, primary] of buttons) {
      const button = document.createElement('button');
      button.textContent = label;
      if (primary) {
        button.className = 'pri';
      }
      button.onclick = onclick;
      find('.go').append(button);
    }
  }

  /* Numbers the lines only if there is more than one */
  function drawSteps(lines) {
    find('ol').textContent = '';
    lines.forEach((line, i) => {
      const item = document.createElement('li');
      const number = document.createElement('b');
      const text = document.createElement('span');
      if (lines.length > 1) {
        number.textContent = i + 1 + '.';
      } else {
        item.style.gridTemplateColumns = '1fr';
        number.style.display = 'none';
      }
      text.textContent = line;
      item.append(number, text);
      find('ol').append(item);
    });
  }

  return {
    /*
     * Shows a bot move: move has the fields of moveSteps() plus san, ply and fen (the position before
     * the move). onDone and onWrong are the click handlers of the two buttons.
     */
    move(move, elo, flip, onDone, onWrong, force) {
      if (!show('m' + move.ply + move.fen + move.san, force)) {
        return;
      }
      const rank = move.from[1];
      const arrows = [[move.from, move.to]];
      if (move.flags.includes('k')) {
        arrows.push(['h' + rank, 'f' + rank]);
      }
      if (move.flags.includes('q')) {
        arrows.push(['a' + rank, 'd' + rank]);
      }
      find('h3').textContent = `Bot (${elo}) plays ${move.san}`;
      drawBoard(move.fen, flip, arrows);
      drawSteps(moveSteps(move));
      drawButtons([
        ['Done', onDone, true],
        ['The position is wrong', onWrong],
      ]);
    },
    /*
     * Asks whether the person's own move was recognized correctly. fen is the position before it,
     * move is { san, from, to }.
     */
    ask(fen, move, flip, onYes, onNo, force) {
      if (!show('a' + fen + move.san, force)) {
        return;
      }
      find('h3').textContent = 'Did I see that right?';
      drawBoard(fen, flip, [[move.from, move.to]]);
      drawSteps([`Your move: ${move.san} (${move.from} to ${move.to})`]);
      drawButtons([
        ["Yes, that's right", onYes, true],
        ['No, fix it', onNo],
      ]);
    },
    hide() {
      el.hidden = true;
      shownKey = '';
    },
    reset() {
      el.hidden = true;
      shownKey = closedKey = '';
    },
    get opened() {
      return !el.hidden;
    },
  };
}
