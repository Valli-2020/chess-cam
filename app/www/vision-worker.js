/* Web worker that runs the move recognition, so that the camera page stays responsive.
   Request: { id, t: <name of a handler below>, ... }, answer: { id, ok: <result> } or { id, err: <text> }.
   Images are Uint8ClampedArrays with three bytes per pixel, corners are pixel positions [x, y] in them. */
importScripts('chess.js', 'kernels.wasm.js', 'kernels.js', 'vision.js', 'find.js');

let vision = null; // the Vision in use for the game
let candidate = null; // calibrated Vision the player has not accepted yet

// A game has one section per camera position: realigning the camera starts a new one.
// Every section is a Vision that knows its own starting position and its own images.
let sections = [];

/* Number of moves in a section. Step 0 is the image of its starting position. */
const moveCount = (section) => section.steps.length - 1;

/* Finds the section of a move: [index of the section, number of the move within it], moves count from 1. */
function locate(ply) {
  let before = 0;
  for (let i = 0; i < sections.length; i++) {
    const n = moveCount(sections[i]);
    if (ply <= before + n) {
      return [i, ply - before];
    }
    before += n;
  }
  throw new Error('Move not found');
}

/* After a correction in section i, the later sections start from a different position. */
function rebaseAfter(i) {
  for (; i + 1 < sections.length; i++) {
    sections[i + 1].rebase(sections[i].result().fen);
  }
}

/* Result of the whole game: the moves of all sections, everything else from the last one.
   `bad` is the number of the first move that no longer fits, or null. */
function combinedResult() {
  let r;
  let moves = [];
  let bad = null;
  for (const section of sections) {
    r = section.result();
    if (r.bad != null && bad === null) {
      bad = moves.length + r.bad;
    }
    moves = moves.concat(r.moves);
  }
  return { ...r, moves, bad };
}

const handlers = {
  /* Looks for the board in an image that shows the position `fen`. Returns the corners, or { empty: true }
     if there is a board without pieces, or null. */
  find(m) {
    const finder = new Vision(m.w, m.h, m.optics);
    const r = finder.find(m.img, m.fen);
    if (r && r.ok) {
      return { corners: r.corners, n: r.n };
    }
    return r && r.empty && r.n >= 20 ? { empty: true } : null;
  },

  /* Refines the corners and learns the look of the pieces. The result waits for accept(). */
  calibrate(m) {
    candidate = new Vision(m.w, m.h, m.optics);
    const corners = candidate.refine(m.img, m.corners);
    const info = candidate.calibrate(m.img, corners, m.fen);
    if (!info) {
      throw new Error('Corners do not fit');
    }
    return {
      info,
      corners,
      outline: candidate.outline(m.fen),
      roi: candidate.g.roi,
      area: candidate.g.pa,
    };
  },

  /* What has changed on the board since the calibration, see Vision.compare() */
  compare(m) {
    return candidate.compare(m.before, m.after, m.fen);
  },

  accept(m) {
    vision = candidate;
    vision.emptyImg = m.empty || undefined;
    return 1;
  },

  /* Pixels on the edges of the pieces of a position, drawn over the live view. */
  outline(m) {
    return vision.outline(m.fen);
  },

  /* Starts a game. `drift` says how much worse the pieces match their learned colors than during the
     calibration: the logarithm of the color variance, averaged over all pixels of pieces and squares. */
  begin(m) {
    const calibratedCost = vision.info.cost;
    const labels = vision.render(vision.g, Vision.boardOf(Vision.START));
    const stats = vision.classStats(vision.g, labels, m.img);
    let cost = 0;
    let n = 0;
    for (let k = 1; k < 5; k++) {
      n += stats[k].n;
      for (let channel = 0; channel < 3; channel++) {
        cost += (stats[k].n * Math.log(stats[k].v[channel])) / 2;
      }
    }
    vision.begin(m.img);
    sections = [vision];
    return { drift: cost / n - calibratedCost };
  },

  /* Continues the game after the camera was realigned. */
  resume(m) {
    vision.begin(m.img, sections[sections.length - 1].result().fen);
    sections.push(vision);
    return combinedResult();
  },

  /* Adds the image after a move. `again` replaces the last one, `expect` is the move the bot asked for.
     `odd` in the result describes an illegal or missing move. */
  push(m) {
    const section = sections[sections.length - 1];
    if (m.again && moveCount(section) > 0) {
      section.drop(moveCount(section));
    }
    const odd = section.push(m.img, undefined, m.expect).odd;
    const r = combinedResult();
    r.odd = odd;
    return r;
  },

  /* Sets the move `ply` to `san` and evaluates everything after it again. */
  fix(m) {
    const [i, ply] = locate(m.ply);
    sections[i].setMove(ply, m.san);
    rebaseAfter(i);
    return combinedResult();
  },

  /* Removes the move `ply` together with its image. */
  drop(m) {
    const [i, ply] = locate(m.ply);
    sections[i].drop(ply);
    rebaseAfter(i);
    return combinedResult();
  },
};

onmessage = (e) => {
  const m = e.data;
  try {
    postMessage({ id: m.id, ok: handlers[m.t](m) });
  } catch (x) {
    postMessage({ id: m.id, err: String((x && x.stack) || x) });
  }
};
