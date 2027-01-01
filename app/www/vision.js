/* Vision: recognizes chess moves by comparing camera images.

   The start position is known, and the press on the clock says when a move is complete. So the question
   is never "which piece is this?" but "which legal move explains the change in the image best?".
   There is no neural network and no training data, only a simple 3D model of the board and the pieces.

   Pipeline
     geometry()    camera pose from the four corners of the board
     calibrate()   tries orientations, focal lengths and piece heights, keeps what fits the image best
       build()     image area (mask) of every kind of piece on every square for one camera pose
       render()    label image of a position: which pixel shows which piece, including occlusion
     begin()       reference image, exact placement of the pieces, known background
     push()        a new image after a move:
       align()     removes small camera movements, changes of light and color casts
       decode()    computes for every pixel what it seems to show now, and with that
         quick()   scores all legal moves of all positions that are still possible
         fine()    scores the best of them again, with the placement and the look of the moved piece
         beam      the best positions stay open, so later images can correct earlier mistakes
         odd()     does an illegal move, or no move at all, explain the image much better?
     result()      the most likely moves so far and how certain each of them is
   find.js adds find() (locates the board in an image) and refine() (snaps corners to the squares).

   Coordinates and units
     board    X = file (a: 0..1, h: 7..8), Y = rank (1: 0..1, 8: 7..8), Z = height above the board.
              The unit is one square, a square with the index (X, Y) has its center at (X + 0.5, Y + 0.5).
     square   index 0..63 = rank * 8 + file, so a1 = 0, h1 = 7, a8 = 56, h8 = 63
     image    x to the right, y down, in pixels. A pixel index is y * w + x. Images are byte arrays with
              three values (RGB) per pixel, so the color of pixel p starts at p * 3.
     label    what a pixel shows: 0 = board or background, otherwise square + 1 in bits 0..6,
              bit 7 is set for white pieces
     class    color class of a pixel: 1 light square, 2 dark square, 3 white piece, 4 black piece
     score    sum of log-likelihood differences over the pixels, divided by the image area of a pawn.
              Positive means: explains the image better than "nothing has changed". */
(function (root) {
  const ChessLib = root.Chess || (typeof require !== 'undefined' ? require('./chess.js').Chess : null);
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  /* ---- Model of the pieces ---- */

  // Pieces rarely stand exactly in the center of a square: nine possible placements, as offsets in squares.
  // "Placement" always means an index into this list, 0 is the center.
  const OFF = [
    [0, 0],
    [0.15, 0],
    [-0.15, 0],
    [0, 0.15],
    [0, -0.15],
    [0.13, 0.13],
    [-0.13, 0.13],
    [0.13, -0.13],
    [-0.13, -0.13],
  ];
  // Height of each kind of piece in squares. calibrate() finds a common factor (hs) for the real set.
  const HEIGHT = { p: 0.95, r: 1.15, n: 1.25, b: 1.4, q: 1.55, k: 1.8 };
  // All pieces share one simplified outline, a stack of rings: [fraction of the height, radius in squares]
  const PROFILE = [
    [0, 0.3],
    [0.35, 0.27],
    [0.6, 0.2],
    [0.85, 0.23],
    [1, 0.13],
  ];

  /* ---- Tuning constants ----
     Changing one of them can improve one image and spoil another: always run replay.sh, composed.sh and
     illegal.sh in app/test afterwards. */

  // Number of positions that are followed in parallel
  const BEAM = 12;
  // How much a missing change speaks against a move, even where old and new look the same (log-likelihood)
  const NEG = 0.3;
  // Penalty for explaining a change as a shadow (log-likelihood per pixel)
  const SH = 0.8;
  // Weight of the overall comparison between the whole position and the image. 0 switches it off.
  const ABS = 0.2;
  // Weight of the look of the moved piece (compared with its old square) against the plain color classes, 0..1
  const SPR = 0.8;
  // Noise model: besides the measured noise, a wide distribution allows for outliers. WIDE is its penalty
  // (log-likelihood per pixel), NMAX the largest variance that still counts as noise (gray levels squared).
  const WIDE = 4;
  const NMAX = 120;
  // Limit for the evidence of a single pixel, so that a few extreme pixels cannot decide (log-likelihood)
  const MAX_EVIDENCE = 3;
  // Lower limit for the log-likelihood of a color class: any object can have a highlight or a reflection
  const GENERIC = -13.1;
  // Number of moves that are examined by fine()
  const FINE_MOVES = 26;
  // Number of positions that are compared with the image as a whole, and that stay open while a hand covers
  // part of the board
  const BEAM_MAX = 30;

  // Share of the light and dark pattern of the squares that is visible where the pieces of one side should
  // stand. Measured: up to 0.32 with pieces, at least 0.74 without. Above this limit the pieces are missing.
  const PATTERN_LIMIT = 0.55;
  // Share of the free squares that still looks different after align() if the phone or the board was moved too
  // far. Measured: up to 0.13 if only the pieces were taken off, at least 0.24 if it was moved by two squares.
  const MOVED_LIMIT = 0.18;
  // Movement of the phone or the board, in squares, that begin() and align() can still make up for without
  // the outlines missing the pieces. Taking all pieces off moved the test board by 0.09.
  const SHIFT_LIMIT = 0.3;

  // The viewing angle is the one with the most uniform colors. In dark pictures with a reflection this is misled,
  // and the pieces seem to lean far too much. The sign: other angles separate the brightness of white and black
  // pieces clearly better. Measured: 0.55 to 0.78 of the best separation if misled, otherwise at least 0.96.
  // Below SEPARATION_LIMIT only the angles that reach SEPARATION of the best one are considered.
  const SEPARATION_LIMIT = 0.9;
  const SEPARATION = 0.95;
  const UNDERPROMOTION = 2; // penalty for promoting to another piece than a queen

  // Value in Vision.since: the background at this pixel has never been seen
  const UNKNOWN = 65535;

  /* ---- Helper functions ---- */

  const BOARD_CORNERS = [
    [0, 0],
    [8, 0],
    [8, 8],
    [0, 8],
  ];
  const squareName = (s) => 'abcdefgh'[s % 8] + ((s >> 3) + 1);
  const squareIndex = (name) => (name.charCodeAt(1) - 49) * 8 + name.charCodeAt(0) - 97;
  const isWhite = (piece) => piece !== piece.toLowerCase();

  /* Solves the linear equations A x = b (Gauss-Jordan with pivoting), null if there is no unique solution */
  function solve(A, b) {
    const n = b.length;
    A = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let pivot = c;
      for (let r = c + 1; r < n; r++) {
        if (Math.abs(A[r][c]) > Math.abs(A[pivot][c])) {
          pivot = r;
        }
      }
      [A[c], A[pivot]] = [A[pivot], A[c]];
      if (Math.abs(A[c][c]) < 1e-12) {
        return null;
      }
      for (let r = 0; r < n; r++) {
        if (r !== c) {
          const f = A[r][c] / A[c][c];
          for (let k = c; k <= n; k++) {
            A[r][k] -= f * A[c][k];
          }
        }
      }
    }
    return A.map((row, i) => row[n] / row[i]);
  }

  /* Perspective mapping of four points src to dst as a 3x3 matrix (row by row, last element 1):
     u = (H0 x + H1 y + H2) / (H6 x + H7 y + 1), v = (H3 x + H4 y + H5) / (H6 x + H7 y + 1) */
  function homography(src, dst) {
    const A = [];
    const b = [];
    src.forEach(([x, y], i) => {
      const [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    });
    const h = solve(A, b);
    return h && [...h, 1];
  }

  /* Convex hull of 2D points (monotone chain) */
  function hull(points) {
    points = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => {
      const chain = [];
      for (const p of list) {
        while (chain.length > 1 && cross(chain[chain.length - 2], chain[chain.length - 1], p) <= 0) {
          chain.pop();
        }
        chain.push(p);
      }
      chain.pop();
      return chain;
    };
    return half(points).concat(half(points.reverse()));
  }

  /* Upper median. Sorts the given array in place. */
  const median = (a) => {
    if (!a.length) {
      return NaN;
    }
    a.sort((x, y) => x - y);
    return a[a.length >> 1];
  };

  /* Sorts the four board corners counterclockwise as seen in the image */
  function sortCorners(corners) {
    const cx = corners.reduce((sum, p) => sum + p[0], 0) / 4;
    const cy = corners.reduce((sum, p) => sum + p[1], 0) / 4;
    return corners
      .slice()
      .sort((a, b) => Math.atan2(b[1] - cy, b[0] - cx) - Math.atan2(a[1] - cy, a[0] - cx));
  }

  /* Pieces of a FEN as an array of 64 squares: 'P', 'n', ... or null */
  function boardOf(fen) {
    const board = new Array(64).fill(null);
    fen
      .split(' ')[0]
      .split('/')
      .forEach((row, i) => {
        let file = 0;
        for (const c of row) {
          if (c >= '1' && c <= '8') {
            file += +c;
          } else {
            board[(7 - i) * 8 + file] = c;
            file++;
          }
        }
      });
    return board;
  }

  /* Score of the best legal move over all positions that are still open, relative to the hypothesis hyp */
  const bestLegalScore = (candidates, hyp) => {
    let best = null;
    for (const c of candidates) {
      const score = c.score - (hyp.score - c.hyp.score);
      if (best === null || score > best) {
        best = score;
      }
    }
    return best;
  };

  /* How noisy is the image where nothing has changed? Returns a variance (gray levels squared), estimated
     from the median difference between the two images. Quiet images allow a sharper distinction, which
     matters most for dark pieces on dark squares. */
  function estimateNoise(old, img, light, roi) {
    const histogram = new Uint32Array(256);
    let n = 0;
    for (let i = 0; i < roi.length; i += 5) {
      const p = roi[i];
      const q = p * 3 + (i % 3);
      histogram[Math.min(255, Math.abs(img[q] - old[q] * light[p]) | 0)]++;
      n++;
    }
    let count = 0;
    let m = 0;
    while (m < 255 && (count += histogram[m]) < n / 2) {
      m++;
    }
    // 1.48 * median of the absolute differences = standard deviation of a normal distribution
    return Math.max(18, Math.min(NMAX, 2 * (1.48 * (m + 0.5)) ** 2 + 10));
  }

  class Vision {
    /* w, h: size of the images in pixels
       o.z:      zoom, how much the image is enlarged compared with the full camera image
       o.px, py: position of the optical axis in pixels, by default the center of the image
       o.wide:   lens with an unknown wide angle, so calibrate() tries more focal lengths

       Fields that are filled later
       g           masks and geometry of the calibrated camera pose, see build()
       S           color statistics of the classes, see classStats()
       info        result of calibrate()
       refCorners  board corners in the reference image, counterclockwise
       steps       steps[0] is the reference image, steps[k] the image after half-move k:
                   {img: aligned image, beam: hypotheses sorted by score, noise, hidden, odd, dead}
       forced      forced[k]: SAN of half-move k if it is known to be right (correction by a player)
       bg, since   color of the empty board per pixel and the step in which it was seen, see
                   learnBackground()

       A hypothesis is a position that may be on the board:
         fen, board  the position, as FEN and as an array (see boardOf)
         placements  index into OFF per square: where exactly the piece stands on its square
         labels      label image of the position
         visible     label image of what was last visible, only set if a hand covered part of the board
         outdated    positions in g.roi where `visible` differs from the labels of the position
         score       sum of the scores of all moves
         path        last move, linked to the ones before: {san, from, to, own: its score, prev}
       A candidate is a hypothesis plus one move, see plan(). */
    constructor(w, h, o = {}) {
      this.w = w;
      this.h = h;
      this.z = o.z || 1;
      this.px = o.px ?? w / 2;
      this.py = o.py ?? h / 2;
      this.wide = !!o.wide;
      // Pixel sets without allocation: a pixel is in the current set if its stamp has the current id
      this.stamp = new Uint32Array(w * h);
      this.stampId = 0;
      this.maskStamp = new Uint32Array(w * h);
      this.maskId = 0;
      this.scratchLabels = new Uint8Array(w * h);
    }

    /* Camera image (RGBA) to a slightly smoothed RGB image (kernel 1 2 1 in both directions) */
    prep(rgba) {
      const { w, h } = this;
      const n = w * h;
      const out = new Uint8ClampedArray(n * 3);
      const rows = new Uint16Array(n * 3);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const left = x ? i - 1 : i;
          const right = x < w - 1 ? i + 1 : i;
          for (let c = 0; c < 3; c++) {
            rows[i * 3 + c] = rgba[left * 4 + c] + 2 * rgba[i * 4 + c] + rgba[right * 4 + c];
          }
        }
      }
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const up = y ? i - w : i;
          const down = y < h - 1 ? i + w : i;
          for (let c = 0; c < 3; c++) {
            out[i * 3 + c] = (rows[up * 3 + c] + 2 * rows[i * 3 + c] + rows[down * 3 + c]) / 16;
          }
        }
      }
      return out;
    }

    /* Camera pose from the board corners.
       corners: four image points, counterclockwise (sortCorners)
       rot:     index of the corner that is a1, i.e. the board point (0, 0)
       f:       focal length as a fraction of the longer image side, at zoom 1
       hs:      factor for the height of the pieces, only passed on
       Returns null or
         P(X, Y, Z)  image point of a board point
         cam         position of the camera in board coordinates
         elev        angle of the camera above the board in degrees, 90 = straight from above
         skew        0 if the corners fit to a square board seen with this focal length, larger otherwise */
    geometry(corners, rot, f, hs) {
      const { w, h } = this;
      const c = [0, 1, 2, 3].map((i) => corners[(i + rot) % 4]);
      const F = f * this.z * Math.max(w, h);
      const cx = this.px;
      const cy = this.py;
      const H = homography(
        BOARD_CORNERS,
        c.map((p) => [(p[0] - cx) / F, (p[1] - cy) / F]),
      );
      if (!H) {
        return null;
      }
      // The columns of H are, up to a common factor, the directions of the X and Y axis and the position of
      // the origin in the camera system. Both axes must have the length 1 and be perpendicular.
      let a = [H[0], H[3], H[6]];
      let b = [H[1], H[4], H[7]];
      let t = [H[2], H[5], H[8]];
      const length = (v) => Math.hypot(...v);
      const s = 2 / (length(a) + length(b));
      const skew =
        Math.abs(length(a) - length(b)) * s + Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * s * s;
      a = a.map((v) => v * s);
      b = b.map((v) => v * s);
      t = t.map((v) => v * s);
      // Direction of the Z axis: a x b
      const r = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const P = (X, Y, Z) => {
        const d = a[2] * X + b[2] * Y + r[2] * Z + t[2];
        return [
          cx + (F * (a[0] * X + b[0] * Y + r[0] * Z + t[0])) / d,
          cy + (F * (a[1] * X + b[1] * Y + r[1] * Z + t[1])) / d,
        ];
      };
      const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
      const cam = [-dot(a, t), -dot(b, t), -dot(r, t)];
      return {
        P,
        cam,
        hs,
        rot,
        skew,
        elev: (Math.atan2(cam[2], Math.hypot(cam[0] - 4, cam[1] - 4)) * 180) / Math.PI,
      };
    }

    /* Calls callback(pixel index) for every pixel inside a convex polygon of image points */
    fillPoly(poly, callback) {
      const { w, h } = this;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const p of poly) {
        y0 = Math.min(y0, p[1]);
        y1 = Math.max(y1, p[1]);
      }
      for (let y = Math.max(0, Math.ceil(y0)); y <= Math.min(h - 1, Math.floor(y1)); y++) {
        let left = Infinity;
        let right = -Infinity;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const b = poly[(i + 1) % poly.length];
          if (a[1] <= y !== b[1] <= y) {
            const x = a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
        }
        const end = y * w + Math.min(w - 1, Math.floor(right));
        for (let p = y * w + Math.max(0, Math.ceil(left)); p <= end; p++) {
          callback(p);
        }
      }
    }

    /* Predicts for a camera pose (from geometry) where everything appears in the image. Returns geo plus
         ground                  per pixel: 0 outside the board, 1 light square, 2 dark square
         masks[kind][square]     pixels of a piece in the center of the square, kind = 'p', 'r', ...
         mask(kind, square, pl)  the same for the placement pl (index into OFF)
         frame(kind, square, pl) position, tilt and width of the piece in the image
         pa, ka                  area of a pawn (average) and of the largest king in pixels
         order                   squares from far to near, for painting with occlusion
         roi                     indices of all pixels that can show the board or a piece
         at                      per pixel: its position in roi or -1
       With `draft` only ground, mask, order and roi are filled. That is all render() and classStats() need, and
       several times faster, because most masks are never computed. */
    build(geo, draft) {
      const { w, h } = this;
      const g = { ...geo, masks: {} };
      const ground = new Uint8Array(w * h);
      for (let s = 0; s < 64; s++) {
        const x = s % 8;
        const y = s >> 3;
        this.fillPoly(
          [
            [x, y],
            [x + 1, y],
            [x + 1, y + 1],
            [x, y + 1],
          ].map((p) => g.P(p[0], p[1], 0)),
          (i) => (ground[i] = (x + y) % 2 ? 1 : 2),
        );
      }
      g.ground = ground;

      // Calls callback(pixel index), for some pixels twice. The outline of a piece is the union of the hulls around neighboring rings of the profile
      const pieceOutline = (kind, square, placement, callback) => {
        const x = (square % 8) + 0.5 + OFF[placement][0];
        const y = (square >> 3) + 0.5 + OFF[placement][1];
        const height = HEIGHT[kind] * g.hs;
        const rings = PROFILE.map(([z, r]) =>
          Array.from({ length: 12 }, (_, i) =>
            g.P(x + r * Math.cos((i * Math.PI) / 6), y + r * Math.sin((i * Math.PI) / 6), z * height),
          ),
        );
        for (let i = 1; i < rings.length; i++) {
          this.fillPoly(hull(rings[i - 1].concat(rings[i])), callback);
        }
      };
      const pieceMask = (kind, square, placement) => {
        const out = [];
        const id = ++this.maskId;
        pieceOutline(kind, square, placement, (p) => {
          if (this.maskStamp[p] !== id) {
            this.maskStamp[p] = id;
            out.push(p);
          }
        });
        return Int32Array.from(out);
      };
      // Masks are computed when they are needed
      const cache = new Map();
      g.mask = (kind, square, placement) => {
        if (!placement && g.masks[kind]) {
          return g.masks[kind][square];
        }
        const key = kind + square + '/' + placement;
        let m = cache.get(key);
        if (!m) {
          cache.set(key, (m = pieceMask(kind, square, placement)));
        }
        return m;
      };

      /* Coordinate system of a piece in the image, used to transfer its look to another square:
         b = foot point, d = vector from the foot to the top, l = length of d,
         R = radius of the base in pixels, n = vector of the length R perpendicular to d */
      g.frame = (kind, square, placement) => {
        const x = (square % 8) + 0.5 + OFF[placement][0];
        const y = (square >> 3) + 0.5 + OFF[placement][1];
        const b = g.P(x, y, 0);
        const top = g.P(x, y, HEIGHT[kind] * g.hs);
        const u = g.P(x + 0.3, y, 0);
        const v = g.P(x, y + 0.3, 0);
        const R = (Math.hypot(u[0] - b[0], u[1] - b[1]) + Math.hypot(v[0] - b[0], v[1] - b[1])) / 2;
        const d = [top[0] - b[0], top[1] - b[1]];
        const l = Math.hypot(d[0], d[1]);
        return { b, d, l, R, n: l > 1 ? [(-d[1] / l) * R, (d[0] / l) * R] : [R, 0] };
      };

      for (const kind in HEIGHT) {
        if (!draft) {
          g.masks[kind] = Array.from({ length: 64 }, (_, s) => pieceMask(kind, s, 0));
        }
      }
      const distance = (s) => Math.hypot((s % 8) + 0.5 - g.cam[0], (s >> 3) + 0.5 - g.cam[1]);
      g.order = Array.from({ length: 64 }, (_, s) => s).sort((p, q) => distance(q) - distance(p));

      // Everything that a king on any square would cover, plus the board itself
      const inRoi = ground.slice();
      for (let s = 0; s < 64; s++) {
        pieceOutline('k', s, 0, (p) => (inRoi[p] = 1));
      }
      const roi = new Int32Array(w * h);
      let size = 0;
      for (let i = 0; i < w * h; i++) {
        if (inRoi[i]) {
          roi[size++] = i;
        }
      }
      g.roi = roi.slice(0, size);
      if (draft) {
        return g;
      }
      g.pa = Math.max(1, g.masks.p.reduce((sum, m) => sum + m.length, 0) / 64);
      g.ka = Math.max(...g.masks.k.map((m) => m.length));
      g.at = new Int32Array(w * h).fill(-1);
      g.roi.forEach((p, i) => (g.at[p] = i));
      return g;
    }

    /* Paints the label image of a position from far to near, so that near pieces cover far ones.
       placements: index into OFF per square, all in the center if missing
       labels:     array to paint into, a new one is created if missing */
    render(g, board, placements, labels) {
      if (labels) {
        labels.fill(0);
      } else {
        labels = new Uint8Array(this.w * this.h);
      }
      for (const s of g.order) {
        const piece = board[s];
        if (!piece) {
          continue;
        }
        const kind = piece.toLowerCase();
        const label = (s + 1) | (piece !== kind ? 128 : 0);
        const mask = g.mask(kind, s, placements ? placements[s] : 0);
        for (let i = 0; i < mask.length; i++) {
          labels[mask[i]] = label;
        }
      }
      return labels;
    }

    /* Color statistics per class (index 1..4, see the top of the file) for a label image:
       n = number of pixels, m = mean RGB, v = variance per channel (+60, so that it never gets too small) */
    classStats(g, labels, img) {
      // Calibrating runs this dozens of times, so the sums are in one flat array: n, 3 sums, 3 sums of squares
      const { roi, ground } = g;
      const sums = new Float64Array(5 * 7);
      for (let i = 0; i < roi.length; i++) {
        const p = roi[i];
        const label = labels[p];
        const k = label ? (label & 128 ? 3 : 4) : ground[p];
        if (!k) {
          continue;
        }
        const o = k * 7;
        const red = img[p * 3];
        const green = img[p * 3 + 1];
        const blue = img[p * 3 + 2];
        sums[o]++;
        sums[o + 1] += red;
        sums[o + 2] += green;
        sums[o + 3] += blue;
        sums[o + 4] += red * red;
        sums[o + 5] += green * green;
        sums[o + 6] += blue * blue;
      }
      const S = Array.from({ length: 5 }, (_, k) => ({
        n: sums[k * 7],
        m: [...sums.subarray(k * 7 + 1, k * 7 + 4)],
        v: [...sums.subarray(k * 7 + 4, k * 7 + 7)],
      }));
      for (const s of S) {
        for (let c = 0; c < 3; c++) {
          s.m[c] /= s.n || 1;
          s.v[c] = s.v[c] / (s.n || 1) - s.m[c] ** 2 + 60;
        }
      }
      return S;
    }

    /* Finds orientation, focal length and height of the pieces for an image of a known position: the areas
       that should show the same class must have colors that are as uniform as possible.
       corners: board corners in any order, fen: the position on the board
       quick:   only find the orientation; returns {cost, rot, ok, empty}, leaves this object unchanged
       Otherwise returns and stores info: elev, rot, f, hs (see geometry), cost (lower is better),
       ok, empty (see judge) and contrast (brightness of dark squares minus black pieces, 0..255).
       Returns null if the corners cannot belong to a board. */
    calibrate(img, corners, fen = START, quick) {
      const sorted = sortCorners(corners);
      const board = boardOf(fen);
      const results = [];
      const test = (rot, f, hs, draft = true) => {
        const geo = this.geometry(sorted, rot, f, hs);
        if (!geo || geo.cam[2] <= 0) {
          return null;
        }
        const g = this.build(geo, draft);
        const labels = this.render(g, board);
        const S = this.classStats(g, labels, img);
        // Average log standard deviation of the colors, plus penalties for an impossible perspective and
        // for white being darker than black (which means that the board is turned)
        let cost = 0;
        let n = 0;
        for (let k = 1; k < 5; k++) {
          n += S[k].n;
          for (let c = 0; c < 3; c++) {
            cost += (S[k].n * Math.log(S[k].v[c])) / 2;
          }
        }
        const brightness = (k) => S[k].m[0] + S[k].m[1] + S[k].m[2];
        cost =
          cost / n +
          geo.skew * 4 +
          (brightness(3) < brightness(4) ? 5 : 0) +
          (brightness(1) < brightness(2) ? 5 : 0);
        // With wrong outlines the colors of the pieces mix with those of the squares, so both sides look alike
        const separation = Math.max(1, brightness(3) - brightness(4));
        results.push({ cost, separation, rot, f, hs });
        return { cost, g, S, labels, rot, f, hs };
      };
      const lowestCost = (list) => list.reduce((a, b) => (b.cost < a.cost ? b : a));
      for (let rot = 0; rot < 4; rot++) {
        test(rot, 0.8, 1);
      }
      if (!results.length) {
        return null;
      }
      const { rot, f: startF, hs: startHs } = lowestCost(results);
      if (quick) {
        const best = test(rot, startF, startHs);
        return { cost: best.cost, rot: best.rot, ...this.judge(best, img) };
      }
      // Coarse search over focal length and height, then a finer one around the best values
      const choose = () => {
        const list = results.filter((r) => r.rot === rot);
        const best = lowestCost(list);
        const separation = Math.max(...list.map((r) => r.separation));
        return best.separation >= SEPARATION_LIMIT * separation
          ? best
          : lowestCost(list.filter((r) => r.separation >= SEPARATION * separation));
      };
      for (const f of this.wide
        ? [0.35, 0.45, 0.55, 0.65, 0.72, 0.8, 0.9, 1.05]
        : [0.65, 0.72, 0.8, 0.9, 1.05]) {
        for (const hs of [0.8, 1.05, 1.3, 1.55]) {
          test(rot, f, hs);
        }
      }
      const { f, hs } = choose();
      for (const df of [0.95, 1, 1.05]) {
        for (const dh of [-0.12, 0, 0.12]) {
          test(rot, f * df, hs + dh);
        }
      }
      const chosen = choose();
      const best = test(rot, chosen.f, chosen.hs, false);
      const S = best.S;
      const brightness = (k) => (S[k].m[0] + S[k].m[1] + S[k].m[2]) / 3;
      this.g = best.g;
      this.S = S;
      this.refCorners = sorted;
      this.info = {
        elev: best.g.elev,
        rot,
        f: best.f,
        hs: best.hs,
        cost: best.cost,
        ...this.judge(best, img),
        contrast: brightness(2) - brightness(4),
      };
      return this.info;
    }

    /* Do the colors of a calibration {g, S, labels} fit the position?
         ok     white and black pieces, and light and dark squares, are clearly different
         empty  the pieces of both sides are missing, then it is never ok */
    judge({ g, S, labels }, img) {
      const brightness = (k) => (S[k].m[0] + S[k].m[1] + S[k].m[2]) / 3;
      const colorsFit = brightness(3) - brightness(4) > 25 && brightness(1) - brightness(2) > 15;
      const shares = this.patternVisible(g, labels, img);
      const empty = shares.length > 0 && shares.every((share) => share >= PATTERN_LIMIT);
      return { ok: colorsFit && !empty, empty };
    }

    /* How much of the light and dark pattern of the squares shows through where the pieces should stand: near 0
       if pieces cover it, near 1 on an empty board. Uneven light and reflections hardly matter, because light
       and dark squares alternate everywhere. Returns one value per side, without sides that have fewer than
       three pieces on light or on dark squares. */
    patternVisible(g, labels, img) {
      const newSum = () => ({ sum: 0, n: 0, squares: new Set() });
      const ground = [newSum(), newSum()]; // free squares: dark, light
      const pieces = [
        [newSum(), newSum()], // white pieces on dark, on light squares
        [newSum(), newSum()], // black pieces
      ];
      for (const p of g.roi) {
        const label = labels[p];
        let s;
        if (label) {
          const square = (label & 127) - 1;
          s = pieces[label & 128 ? 0 : 1][((square >> 3) + square) & 1];
          s.squares.add(square);
        } else if (g.ground[p]) {
          s = ground[g.ground[p] === 1 ? 1 : 0];
        } else {
          continue;
        }
        s.sum += img[p * 3] + img[p * 3 + 1] + img[p * 3 + 2];
        s.n++;
      }
      const difference = ([dark, light]) => light.sum / light.n - dark.sum / dark.n;
      const full = difference(ground);
      if (!(full > 0)) {
        return [];
      }
      return pieces
        .filter((side) => side.every((s) => s.squares.size >= 3))
        .map((side) => difference(side) / full);
    }

    /* Brings a later image to the brightness and color cast of an earlier one. The free squares are compared:
       a large difference would mislead align(), which looks for the camera movement first.
       labels: label image of the position in `before` */
    matchBrightness(before, after, labels) {
      const { g } = this;
      const sums = [0, 0, 0, 0, 0, 0];
      for (const p of g.roi) {
        if (g.ground[p] && !labels[p]) {
          for (let c = 0; c < 3; c++) {
            sums[c] += before[p * 3 + c];
            sums[c + 3] += after[p * 3 + c];
          }
        }
      }
      const gain = [0, 1, 2].map((c) => sums[c] / (sums[c + 3] || 1));
      return after.map((value, i) => value * gain[i % 3]);
    }

    /* Compares the image of a calibration, which shows the position `fen`, with a later one:
         moved  the phone or the board was moved so far that the calibration no longer fits
         empty  there are no pieces in the later image
         added  it shows more pieces, because some were still missing during the calibration */
    compare(before, after, fen) {
      const { g, w, h } = this;
      const labels = this.render(g, boardOf(fen));
      // Small movements are normal while somebody takes off the pieces, begin() removes them in the same way
      const probe = Object.create(this);
      probe.since = new Uint16Array(w * h).fill(UNKNOWN);
      const matched = this.matchBrightness(before, after, labels);
      const aligned = probe.align({ img: before, beam: [{ fen }] }, matched, 0, labels);
      let free = 0;
      let changed = 0;
      for (const p of g.roi) {
        if (!g.ground[p] || labels[p]) {
          continue;
        }
        free++;
        let difference = 0;
        for (let q = p * 3; q < p * 3 + 3; q++) {
          difference += Math.abs(before[q] - aligned[q]);
        }
        if (difference > 75) {
          changed++;
        }
      }
      const shares = [before, aligned].map((img) => this.patternVisible(g, labels, img));
      const total = (sides) => sides.reduce((sum, share) => sum + share, 0);
      const [a, b] = this.refCorners;
      const square = Math.hypot(b[0] - a[0], b[1] - a[1]) / 8;
      const moved = changed / free > MOVED_LIMIT || aligned.info.move > SHIFT_LIMIT * square;
      return {
        moved,
        empty: !moved && shares[1].length > 0 && shares[1].every((share) => share >= PATTERN_LIMIT),
        added: !moved && total(shares[1]) < total(shares[0]) - 0.05,
      };
    }

    /* Sets the reference image. Needs calibrate() first.
       fen:   position in the image, the current one if the camera was aligned again during a game
       empty: optional image of the empty board, then the background is known everywhere */
    begin(img, fen = START, empty = this.emptyImg) {
      this.startFen = fen;
      const board = boardOf(fen);
      const g = this.g;
      const centered = this.render(g, board);
      this.S = this.classStats(g, centered, img);
      const bg = (this.bg = new Uint8ClampedArray(img.length));
      const since = (this.since = new Uint16Array(this.w * this.h).fill(UNKNOWN));
      this.emptyImg = empty;
      if (empty) {
        const matched = this.matchBrightness(img, empty, centered);
        const aligned = this.align({ img, beam: [{ fen }] }, matched, 0, centered);
        for (const p of g.roi) {
          since[p] = 0;
          for (let c = 0; c < 3; c++) {
            bg[p * 3 + c] = aligned[p * 3 + c];
          }
        }
      }
      const placements = this.settle(img, board, centered);
      const labels = this.render(g, board, placements);
      this.S = this.classStats(g, labels, img);
      for (const p of g.roi) {
        if (!centered[p] && !labels[p]) {
          since[p] = 0;
          bg[p * 3] = img[p * 3];
          bg[p * 3 + 1] = img[p * 3 + 1];
          bg[p * 3 + 2] = img[p * 3 + 2];
        }
      }
      this.steps = [{ img, beam: [{ fen, placements, score: 0, path: null }] }];
      this.forced = [];
    }

    /* Finds the placement of every piece in the reference image. Returns an index into OFF per square.
       labels: label image with all pieces in the center, to leave out pixels that show another piece */
    settle(img, board, labels) {
      const g = this.g;
      const S = this.S;
      const placements = new Uint8Array(64);
      // Log-likelihood of the color of pixel p for class k, with the variance multiplied by widen
      const classFit = (p, k, widen) => {
        let l = 0;
        for (let c = 0; c < 3; c++) {
          const d = img[p * 3 + c] - S[k].m[c];
          const v = S[k].v[c] * widen + 80;
          l -= (d * d) / (2 * v) + 0.5 * Math.log(v);
        }
        return l;
      };
      // The same for "shows the empty board", null if that is unknown
      const groundFit = (p) => {
        if (this.since[p] === 0) {
          let l = 0;
          for (let c = 0; c < 3; c++) {
            const d = img[p * 3 + c] - this.bg[p * 3 + c];
            l -= (d * d) / 500 + 0.5 * Math.log(250);
          }
          return l;
        }
        return g.ground[p] ? classFit(p, g.ground[p], 1.2) : null;
      };
      for (const s of g.order) {
        const piece = board[s];
        if (!piece) {
          continue;
        }
        const kind = piece.toLowerCase();
        const k = piece !== kind ? 3 : 4;
        const scores = OFF.map((_, placement) => {
          let sum = 0;
          for (const p of g.mask(kind, s, placement)) {
            const shown = labels[p] & 127;
            if (shown && shown !== s + 1) {
              continue;
            }
            const ground = groundFit(p);
            if (ground !== null) {
              sum += Math.max(-3, Math.min(3, classFit(p, k, 1) - ground));
            }
          }
          return sum / g.pa;
        });
        let best = 0;
        for (let o = 1; o < OFF.length; o++) {
          if (scores[o] > scores[best]) {
            best = o;
          }
        }
        // Only leave the center for a clear improvement
        placements[s] = scores[best] > scores[0] + 0.12 ? best : 0;
      }
      return placements;
    }

    /* Aligns a new image with the previous step: removes small camera movements, changes of brightness
       (also uneven ones) and color casts. Returns a new image with two extra properties:
         shift  [dx, dy] in pixels
         info   how ('shift' or 'grid'), move = camera movement in pixels, sad = remaining difference,
                gain = change of brightness (log), wb = factors for red, green and blue
       prev: the previous step, k: number of the new step, labels: label image of prev if it is known */
    align(prev, img, k, labels) {
      const { w, h } = this;
      const roi = this.g.roi;
      const old = prev.img;
      labels = labels || this.render(this.g, boardOf(prev.beam[0].fen), prev.beam[0].placements);
      // The empty parts of the board never change, so they are the anchor for the brightness. Comparing only
      // with the previous image would let the brightness drift during a game.
      const base = old.slice();
      for (const p of roi) {
        if (this.since[p] < k && !labels[p]) {
          const q = p * 3;
          base[q] = this.bg[q];
          base[q + 1] = this.bg[q + 1];
          base[q + 2] = this.bg[q + 2];
        }
      }

      // Mean absolute difference (red + green, limited per pixel) for an image that is shifted by (dx, dy)
      const difference = (image, dx, dy, step) => {
        let sum = 0;
        let n = 0;
        for (let i = 0; i < roi.length; i += step) {
          const p = roi[i];
          const x = (p % w) + dx;
          const y = ((p / w) | 0) + dy;
          if (x < 0 || y < 0 || x >= w || y >= h) {
            continue;
          }
          const q = (y * w + x) * 3;
          sum += Math.min(60, Math.abs(base[p * 3] - image[q]) + Math.abs(base[p * 3 + 1] - image[q + 1]));
          n++;
        }
        return sum / n;
      };
      // Finds the best shift, from coarse to fine. plan: list of [radius, step width] in pixels.
      // Returns [dx, dy, difference]. Not moving at all has a small advantage (0.97).
      const findShift = (image, plan) => {
        let best = [0, 0, difference(image, 0, 0, 7) * 0.97];
        for (const [radius, step] of plan) {
          const center = best;
          for (let dy = -radius; dy <= radius; dy += step) {
            for (let dx = -radius; dx <= radius; dx += step) {
              const d = difference(image, center[0] + dx, center[1] + dy, 7);
              if (d < best[2]) {
                best = [center[0] + dx, center[1] + dy, d];
              }
            }
          }
        }
        return best;
      };
      let shift = findShift(img, [
        [12, 4],
        [3, 2],
        [1, 1],
      ]);
      let source = img;
      let move = Math.hypot(shift[0], shift[1]);
      let how = 'shift';

      // More precise if find.js is loaded: find the crossings of the squares in the new image and map it back
      // to the original camera position. This also removes rotation, zoom and tilt.
      if (this.refine && this.refCorners && (shift[2] > 10 || shift[0] || shift[1])) {
        const from = this.refCorners.map((c) => [c[0] + shift[0], c[1] + shift[1]]);
        const to = this.refine(img, from);
        if (to !== from) {
          const H = homography(this.refCorners, to);
          const warped = new Uint8ClampedArray(img.length);
          if (H) {
            for (let i = 0; i < roi.length; i++) {
              const p = roi[i];
              const x = p % w;
              const y = (p / w) | 0;
              const d = H[6] * x + H[7] * y + 1;
              const X = Math.max(0, Math.min(w - 1.01, (H[0] * x + H[1] * y + H[2]) / d));
              const Y = Math.max(0, Math.min(h - 1.01, (H[3] * x + H[4] * y + H[5]) / d));
              // Bilinear interpolation
              const u = X | 0;
              const v = Y | 0;
              const a = X - u;
              const b = Y - v;
              const q = (v * w + u) * 3;
              for (let c = 0; c < 3; c++) {
                warped[p * 3 + c] =
                  (img[q + c] * (1 - a) + img[q + 3 + c] * a) * (1 - b) +
                  (img[q + w * 3 + c] * (1 - a) + img[q + w * 3 + 3 + c] * a) * b;
              }
            }
            const rest = findShift(warped, [[1, 1]]);
            if (rest[2] < shift[2]) {
              shift = rest;
              source = warped;
              how = 'grid';
              move = Math.max(
                ...to.map((t, i) => Math.hypot(t[0] - this.refCorners[i][0], t[1] - this.refCorners[i][1])),
              );
            }
          }
        }
      }
      img = source;
      const [dx, dy] = shift;

      // Brightness: median of log(new / old) in every cell of a coarse grid, then smoothed with the median of
      // the 5x5 neighboring cells. Medians ignore the pieces that have moved.
      const GRID = 12;
      const cell = Math.ceil(Math.max(w, h) / GRID);
      const ratios = [];
      for (let i = 0; i < roi.length; i += 3) {
        const p = roi[i];
        const x = (p % w) + dx;
        const y = ((p / w) | 0) + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) {
          continue;
        }
        const q = (y * w + x) * 3;
        const u = base[p * 3] + base[p * 3 + 1] + base[p * 3 + 2];
        const v = img[q] + img[q + 1] + img[q + 2];
        // Almost black or overexposed pixels say nothing about the ratio
        if (u > 60 && v > 10 && u < 740 && v < 750) {
          const j = ((((p / w) | 0) / cell) | 0) * GRID + (((p % w) / cell) | 0);
          (ratios[j] = ratios[j] || []).push(Math.log(v / u));
        }
      }
      const cellGain = [];
      for (let j = 0; j < GRID * GRID; j++) {
        cellGain[j] = ratios[j] && ratios[j].length > 25 ? median(ratios[j]) : NaN;
      }
      const totalGain = median(cellGain.filter((v) => !isNaN(v))) || 0;
      const gains = [];
      for (let j = 0; j < GRID * GRID; j++) {
        const x = j % GRID;
        const y = (j / GRID) | 0;
        const near = [];
        for (let b = -2; b <= 2; b++) {
          for (let a = -2; a <= 2; a++) {
            if (x + a >= 0 && x + a < GRID && y + b >= 0 && y + b < GRID) {
              const v = cellGain[(y + b) * GRID + x + a];
              if (!isNaN(v)) {
                near.push(v);
              }
            }
          }
        }
        gains[j] = near.length > 4 ? median(near) : totalGain;
      }

      // Color cast (white balance of the camera): one factor per channel, relative to the brightness
      const casts = [[], [], []];
      for (let i = 0; i < roi.length; i += 9) {
        const p = roi[i];
        const x = (p % w) + dx;
        const y = ((p / w) | 0) + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) {
          continue;
        }
        const q = (y * w + x) * 3;
        const u = base[p * 3] + base[p * 3 + 1] + base[p * 3 + 2];
        const v = img[q] + img[q + 1] + img[q + 2];
        if (u > 120 && v > 60 && u < 700 && v < 720) {
          for (let c = 0; c < 3; c++) {
            casts[c].push(Math.log((((img[q + c] + 1) / v) * u) / (base[p * 3 + c] + 1)));
          }
        }
      }
      const wb = casts.map((a) =>
        a.length > 200 ? Math.exp(-Math.max(-0.35, Math.min(0.35, median(a)))) : 1,
      );

      // Apply shift, brightness (interpolated between the cells) and color factors
      const out = new Uint8ClampedArray(img.length);
      for (let i = 0; i < roi.length; i++) {
        const p = roi[i];
        const px = p % w;
        const py = (p / w) | 0;
        const x = Math.min(w - 1, Math.max(0, px + dx));
        const y = Math.min(h - 1, Math.max(0, py + dy));
        const q = (y * w + x) * 3;
        const fx = Math.max(0, Math.min(GRID - 1.001, px / cell - 0.5));
        const fy = Math.max(0, Math.min(GRID - 1.001, py / cell - 0.5));
        const ix = fx | 0;
        const iy = fy | 0;
        const ax = fx - ix;
        const ay = fy - iy;
        const j = iy * GRID + ix;
        const gain = Math.exp(
          -(
            (gains[j] * (1 - ax) + gains[j + 1] * ax) * (1 - ay) +
            (gains[j + GRID] * (1 - ax) + gains[j + GRID + 1] * ax) * ay
          ),
        );
        out[p * 3] = img[q] * gain * wb[0];
        out[p * 3 + 1] = img[q + 1] * gain * wb[1];
        out[p * 3 + 2] = img[q + 2] * gain * wb[2];
      }
      out.shift = [dx, dy];
      out.info = {
        how,
        move: +move.toFixed(1),
        sad: +shift[2].toFixed(1),
        gain: +totalGain.toFixed(2),
        wb: wb.map((v) => +v.toFixed(2)),
      };
      return out;
    }

    /* Local change of light per pixel: ratio of the average brightness, new to old, in a window of about one
       square. A shadow makes a whole area darker but keeps its pattern, a moved piece does not. */
    shade(old, img) {
      const { w, h } = this;
      const g = this.g;
      const W = w + 1;
      // Summed-area tables: the sum over any rectangle costs four accesses
      const sumOld = new Float64Array(W * (h + 1));
      const sumNew = new Float64Array(W * (h + 1));
      const brightOld = new Float32Array(w * h);
      const brightNew = new Float32Array(w * h);
      for (const p of g.roi) {
        brightOld[p] = old[p * 3] + old[p * 3 + 1] + old[p * 3 + 2] + 6;
        brightNew[p] = img[p * 3] + img[p * 3 + 1] + img[p * 3 + 2] + 6;
      }
      for (let y = 0; y < h; y++) {
        let rowOld = 0;
        let rowNew = 0;
        for (let x = 0; x < w; x++) {
          rowOld += brightOld[y * w + x];
          rowNew += brightNew[y * w + x];
          const i = (y + 1) * W + x + 1;
          sumOld[i] = sumOld[i - W] + rowOld;
          sumNew[i] = sumNew[i - W] + rowNew;
        }
      }
      // Half the window size: 0.42 squares, measured in the middle of the board
      const a = g.P(3.5, 4, 0);
      const b = g.P(4.5, 4, 0);
      const R = Math.max(4, Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.42));
      const light = new Float32Array(w * h);
      for (const p of g.roi) {
        const x = p % w;
        const y = (p / w) | 0;
        const x0 = Math.max(0, x - R);
        const x1 = Math.min(w, x + R + 1);
        const top = Math.max(0, y - R) * W;
        const bottom = Math.min(h, y + R + 1) * W;
        const before = sumOld[bottom + x1] - sumOld[top + x1] - sumOld[bottom + x0] + sumOld[top + x0];
        const after = sumNew[bottom + x1] - sumNew[top + x1] - sumNew[bottom + x0] + sumNew[top + x0];
        light[p] = before > 0 ? Math.max(0.6, Math.min(1.6, after / before)) : 1;
      }
      return light;
    }

    /* Change of every pixel (sum over RGB, 0..765). A change that can be explained by light or shadow counts
       only 12. light: result of shade() */
    delta(old, img, light) {
      const change = new Uint16Array(this.w * this.h);
      for (const p of this.g.roi) {
        const q = p * 3;
        const f = light[p];
        change[p] = Math.min(
          Math.abs(img[q] - old[q]) + Math.abs(img[q + 1] - old[q + 1]) + Math.abs(img[q + 2] - old[q + 2]),
          12 +
            Math.abs(img[q] - old[q] * f) +
            Math.abs(img[q + 1] - old[q + 1] * f) +
            Math.abs(img[q + 2] - old[q + 2] * f),
        );
      }
      return change;
    }

    /* Size of the area that has clearly changed between two aligned images, in pawn areas */
    changed(old, img) {
      const roi = this.g.roi;
      let n = 0;
      for (let i = 0; i < roi.length; i += 2) {
        const q = roi[i] * 3;
        if (
          Math.abs(img[q] - old[q]) + Math.abs(img[q + 1] - old[q + 1]) + Math.abs(img[q + 2] - old[q + 2]) >
          75
        ) {
          n++;
        }
      }
      return (2 * n) / this.g.pa;
    }

    /* A connected change that is larger than two kings is a hand or an arm in the image.
       change: result of delta(). Returns null or
         mask   1 for every pixel that is covered
         share  covered part of the visible area, 0..1 */
    hidden(change) {
      const { w, h } = this;
      const roi = this.g.roi;
      let n = 0;
      for (const p of roi) {
        if (change[p] > 75) {
          n++;
        }
      }
      if (n / this.g.pa < 5) {
        return null;
      }
      // Work on blocks of 4x4 pixels: a block belongs to the change if 7 of its 16 pixels have changed
      const BLOCK = 4;
      const cols = Math.ceil(w / BLOCK);
      const rows = Math.ceil(h / BLOCK);
      const count = new Uint8Array(cols * rows);
      const seen = new Uint8Array(cols * rows);
      for (const p of roi) {
        if (change[p] > 60) {
          count[((((p / w) | 0) / BLOCK) | 0) * cols + (((p % w) / BLOCK) | 0)]++;
        }
      }
      const limit = (2 * this.g.ka) / (BLOCK * BLOCK);
      const mask = new Uint8Array(w * h);
      let covered = 0;
      for (let start = 0; start < count.length; start++) {
        if (count[start] < 7 || seen[start]) {
          continue;
        }
        // Flood fill
        const stack = [start];
        const blocks = [];
        seen[start] = 1;
        while (stack.length) {
          const c = stack.pop();
          blocks.push(c);
          const x = c % cols;
          const y = (c / cols) | 0;
          for (const [a, b] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const X = x + a;
            const Y = y + b;
            const k = Y * cols + X;
            if (X >= 0 && Y >= 0 && X < cols && Y < rows && count[k] >= 7 && !seen[k]) {
              seen[k] = 1;
              stack.push(k);
            }
          }
        }
        if (blocks.length > limit) {
          covered += blocks.length;
          // Three more pixels on each side for blurred edges
          for (const c of blocks) {
            const x = c % cols;
            const y = (c / cols) | 0;
            for (let j = -3; j < BLOCK + 3; j++) {
              for (let i = -3; i < BLOCK + 3; i++) {
                const X = x * BLOCK + i;
                const Y = y * BLOCK + j;
                if (X >= 0 && Y >= 0 && X < w && Y < h) {
                  mask[Y * w + X] = 1;
                }
              }
            }
          }
        }
      }
      return covered ? { mask, share: (covered * BLOCK * BLOCK) / roi.length } : null;
    }

    /* Evaluates the image after a move.
       img:    from prep()
       forced: SAN if the move is already known
       expect: SAN of the move that should come (move of the bot), it gets a bonus
       Returns result() plus odd, see odd() */
    push(img, forced, expect) {
      const k = this.steps.length;
      const aligned = this.align(this.steps[k - 1], img, k);
      this.steps.push({ img: aligned });
      this.forced[k] = forced;
      this.decode(k, true, expect);
      const r = this.result();
      r.odd = this.steps[k].odd;
      return r;
    }

    /* Finds the positions that can be on the board after step k: extends every hypothesis of step k - 1 by all
       legal moves and compares them with the change between the two images.
       check: also look for illegal moves, expect: see push() */
    decode(k, check, expect) {
      const g = this.g;
      const roi = g.roi;
      const n = roi.length;
      const since = this.since;
      const prev = this.steps[k - 1];
      const cur = this.steps[k];
      const old = prev.img;
      const img = cur.img;
      const known = this.forced[k];

      // If a step is evaluated again, forget the background that was learned in it or later
      for (let p = 0; p < since.length; p++) {
        if (since[p] !== UNKNOWN && since[p] >= k) {
          since[p] = UNKNOWN;
        }
      }

      const light = this.shade(old, img);
      const change = this.delta(old, img, light);
      const noise = estimateNoise(old, img, light, roi);
      cur.noise = +noise.toFixed(0);
      const evidence = this.evidence(k, old, img, light, noise);

      // Covered pixels say nothing. They keep their old color for the comparison with the next image.
      const hand = this.hidden(change);
      cur.hidden = hand && hand.share;
      if (hand) {
        const { ground, white, black } = evidence;
        for (let i = 0; i < n; i++) {
          const p = roi[i];
          if (hand.mask[p]) {
            ground[i] = 0;
            white[i] = 0;
            black[i] = 0;
            img[p * 3] = old[p * 3];
            img[p * 3 + 1] = old[p * 3 + 1];
            img[p * 3 + 2] = old[p * 3 + 2];
          }
        }
      }

      // First stage: all legal moves of all open positions
      const candidates = [];
      for (const hyp of prev.beam) {
        const chess = new ChessLib(hyp.fen);
        hyp.board = hyp.board || boardOf(hyp.fen);
        // What each pixel showed when it was last visible
        hyp.labels = hyp.visible || this.render(g, hyp.board, hyp.placements);
        for (const m of chess.moves({ verbose: true })) {
          if (known && m.san !== known) {
            continue;
          }
          const c = this.plan(hyp, m);
          c.score = this.quick(c, evidence);
          candidates.push(c);
        }
      }

      // Second stage: compare placement and look of the moved piece for the best candidates. The same move in
      // another hypothesis gets the same improvement without computing it again.
      candidates.sort((a, b) => b.hyp.score + b.score - a.hyp.score - a.score);
      const done = new Map();
      const next = new Map();
      let left = known ? 99 : FINE_MOVES;
      for (const c of candidates) {
        const m = c.move;
        const id = m.san + m.from;
        const d = done.get(id);
        if (d) {
          c.score += d.gain;
          c.placements = c.placements.slice();
          for (const [square, placement] of d.placed) {
            c.placements[square] = placement;
          }
        } else {
          if (left-- <= 0) {
            continue;
          }
          const before = c.score;
          this.fine(c, evidence, old, img, hand);
          done.set(id, { gain: c.score - before, placed: c.parts.map((p) => [p[1], c.placements[p[1]]]) });
        }
        // Prefer the queen, many players leave the pawn or use another piece in its place. The expected move of a bot gets a bonus.
        const own =
          c.score -
          (m.promotion && m.promotion !== 'q' && m.san !== expect ? UNDERPROMOTION : 0) +
          (m.san === expect ? 1.5 : 0);
        const score = c.hyp.score + (known ? 0 : own);
        // Different paths can lead to the same position: keep the better one
        const other = next.get(m.after);
        if (!other || other.score < score) {
          next.set(m.after, {
            fen: m.after,
            board: c.board,
            placements: c.placements,
            score,
            before: c.hyp,
            path: { san: m.san, from: m.from, to: m.to, own, prev: c.hyp.path },
          });
        }
      }
      if (check && !known && (!hand || hand.share < 0.12)) {
        cur.odd = this.odd(
          prev.beam[0],
          bestLegalScore(candidates, prev.beam[0]),
          evidence,
          old,
          img,
          change,
        );
      }

      const list = [...next.values()].sort((a, b) => b.score - a.score).slice(0, BEAM_MAX);
      if (ABS && !hand && list.length > 1) {
        this.compareWhole(list, k, img);
      }
      cur.beam = list.slice(0, hand ? BEAM_MAX : BEAM);
      for (const hyp of cur.beam) {
        if (hand) {
          hyp.visible = this.render(g, hyp.board, hyp.placements);
          hyp.outdated = [];
          for (let i = 0; i < n; i++) {
            const p = roi[i];
            if (hand.mask[p] && hyp.visible[p] !== hyp.before.labels[p]) {
              hyp.visible[p] = hyp.before.labels[p];
              hyp.outdated.push(i);
            }
          }
        }
        hyp.before = null;
      }
      for (const hyp of prev.beam) {
        hyp.labels = null; // not needed any more, saves memory
      }
      if (!cur.beam.length) {
        // No legal move possible: continue with the old positions and mark the step
        cur.beam = prev.beam;
        cur.dead = true;
      }
      this.learnBackground(k, img, hand);
    }

    /* Evidence per pixel for step k, as arrays in the order of g.roi.
         unchanged            log-likelihood that the pixel shows the same as before
         ground, white, black log-likelihood that it now shows the empty board, a white or a black piece,
                              minus unchanged, limited to +-MAX_EVIDENCE */
    evidence(k, old, img, light, noise) {
      const { g, S, bg, since } = this;
      const roi = g.roi;
      const n = roi.length;
      const unchanged = new Float32Array(n);
      const ground = new Float32Array(n);
      const white = new Float32Array(n);
      const black = new Float32Array(n);

      // Variances and the matching constant terms of the normal distributions:
      // noise and outliers, known background, pieces, color class of a square
      const noiseLog = 1.5 * Math.log(noise);
      const wide = Math.max(120, noise);
      const wideLog = 1.5 * Math.log(wide) + WIDE;
      const bgVar = Math.max(60, noise * 1.6);
      const bgLog = 1.5 * Math.log(bgVar);
      const logSum = (v) => 0.5 * (Math.log(v[0]) + Math.log(v[1]) + Math.log(v[2]));
      const pieceVar = S.map((s) => s.v.map((v) => v + 80));
      const pieceLog = pieceVar.map(logSum);
      const squareVar = S.map((s) => s.v.map((v) => v * 1.3 + 80));
      const squareLog = squareVar.map(logSum);

      for (let i = 0; i < n; i++) {
        const pixel = roi[i];
        const p = pixel * 3;
        const f = light[pixel];

        // "Unchanged" is the best of three explanations: noise, an outlier, or a shadow (a large area gets
        // darker or brighter but keeps its pattern)
        let same = 0;
        let outlier = 0;
        let shadow = -SH;
        for (let c = 0; c < 3; c++) {
          const d = img[p + c] - old[p + c];
          same -= (d * d) / (2 * noise);
          outlier -= (d * d) / (2 * wide);
          const e = img[p + c] - old[p + c] * f;
          shadow -= (e * e) / (2 * noise);
        }
        same -= noiseLog;
        outlier -= wideLog;
        if (outlier > same) {
          same = outlier;
        }
        shadow -= noiseLog;
        if (shadow > same) {
          same = shadow;
        }
        unchanged[i] = same;

        // contrast: how clearly should the change be visible, i.e. how far was the old color from the
        // expected one? If a dark piece moves to a dark square, a missing change must hardly count
        // against the move.
        for (let m = 3; m <= 4; m++) {
          const mean = S[m].m;
          const variance = pieceVar[m];
          let l = 0;
          let contrast = 0;
          for (let c = 0; c < 3; c++) {
            const d = img[p + c] - mean[c];
            const o = old[p + c] - mean[c];
            const v = variance[c];
            l -= (d * d) / (2 * v);
            contrast += (o * o) / (2 * v);
          }
          l -= pieceLog[m];
          l = Math.max(l, GENERIC);
          (m === 3 ? white : black)[i] = Math.max(
            -Math.min(MAX_EVIDENCE, NEG + contrast),
            Math.min(MAX_EVIDENCE, l - same),
          );
        }

        let l = 0;
        let contrast = 0;
        const square = g.ground[pixel];
        if (since[pixel] < k) {
          // The empty board has already been seen here
          for (let c = 0; c < 3; c++) {
            const d = img[p + c] - bg[p + c];
            const o = old[p + c] - bg[p + c];
            l -= (d * d) / (2 * bgVar);
            contrast += (o * o) / (2 * bgVar);
          }
          l -= bgLog;
        } else if (square) {
          const mean = S[square].m;
          const variance = squareVar[square];
          for (let c = 0; c < 3; c++) {
            const d = img[p + c] - mean[c];
            const o = old[p + c] - mean[c];
            const v = variance[c];
            l -= (d * d) / (2 * v);
            contrast += (o * o) / (2 * v);
          }
          l -= squareLog[square];
          l = Math.max(l, GENERIC);
        } else {
          l = same; // outside the board and never seen: no evidence
        }
        ground[i] = Math.max(-Math.min(MAX_EVIDENCE, NEG + contrast), Math.min(MAX_EVIDENCE, l - same));
      }
      return { unchanged, ground, white, black };
    }

    /* Overall comparison: does the whole position fit the image, not only the change? This can bring back a
       position that was wrongly rated low some moves ago. Adds to the scores in list and sorts it again. */
    compareWhole(list, k, img) {
      const { g, S, bg, since } = this;
      const roi = g.roi;
      const n = roi.length;
      // Per pixel and kind of content (0 board, 1 white piece, 2 black piece): log-likelihood relative to
      // the best of the three, at least -3
      const fits = [0, 1, 2].map(() => new Float32Array(n));
      const content = (label) => (label ? (label & 128 ? 1 : 2) : 0);
      for (let i = 0; i < n; i++) {
        const pixel = roi[i];
        const p = pixel * 3;
        const square = g.ground[pixel];
        const classFit = (m, widen) => {
          let l = 0;
          for (let c = 0; c < 3; c++) {
            const d = img[p + c] - S[m].m[c];
            const v = S[m].v[c] * widen + 80;
            l -= (d * d) / (2 * v) + 0.5 * Math.log(v);
          }
          return l;
        };
        const white = classFit(3, 1);
        const black = classFit(4, 1);
        let board;
        if (since[pixel] < k) {
          // Known background, may be in the shadow of a piece
          board = 0;
          const a = bg[p] + bg[p + 1] + bg[p + 2] + 3;
          const b = img[p] + img[p + 1] + img[p + 2] + 3;
          const f = Math.max(0.68, Math.min(1.45, b / a));
          for (let c = 0; c < 3; c++) {
            const d = img[p + c] - bg[p + c] * f;
            board -= (d * d) / 400 + 0.5 * Math.log(200);
          }
        } else {
          board = square ? classFit(square, 1.3) : (white + black) / 2;
        }
        const best = Math.max(white, black, board);
        fits[0][i] = Math.max(-3, board - best);
        fits[1][i] = Math.max(-3, white - best);
        fits[2][i] = Math.max(-3, black - best);
      }
      // Only differences to the first position matter
      const first = this.render(g, list[0].board, list[0].placements);
      list.forEach((hyp, j) => {
        let sum = 0;
        if (j) {
          const labels = this.render(g, hyp.board, hyp.placements, this.scratchLabels);
          for (let i = 0; i < n; i++) {
            const p = roi[i];
            const a = content(labels[p]);
            const b = content(first[p]);
            if (a !== b) {
              sum += fits[a][i] - fits[b][i];
            }
          }
        }
        hyp.score += (ABS * sum) / g.pa;
      });
      list.sort((a, b) => b.score - a.score);
    }

    /* Remembers the color of the board wherever the most likely position shows an empty spot for the first
       time. bg = color per pixel, since = step in which it was seen (UNKNOWN: never). */
    learnBackground(k, img, hand) {
      const { g, bg, since } = this;
      const roi = g.roi;
      const top = this.steps[k].beam[0];
      const labels = this.render(g, boardOf(top.fen), top.placements);
      for (let i = 0; i < roi.length; i++) {
        const p = roi[i];
        if (labels[p] || since[p] < k || (hand && hand.mask[p])) {
          continue;
        }
        const q = p * 3;
        since[p] = k;
        for (let c = 0; c < 3; c++) {
          bg[q + c] = img[q + c];
        }
      }
    }

    /* Candidate for a legal move m (chess.js) from the hypothesis hyp: board and placements after the move.
       parts: list of [from, to] squares of the pieces that move, two for castling */
    plan(hyp, m) {
      const board = boardOf(m.after);
      const placements = hyp.placements.slice();
      const from = squareIndex(m.from);
      const to = squareIndex(m.to);
      const parts = [[from, to]];
      if (m.flags) {
        if (/k/.test(m.flags)) {
          parts.push([from + 3, from + 1]);
        }
        if (/q/.test(m.flags)) {
          parts.push([from - 4, from - 1]);
        }
      }
      for (const p of parts) {
        placements[p[1]] = 0;
      }
      return { hyp, move: m, board, placements, parts };
    }

    /* Pixels that can change because of the candidate c, as positions in g.roi.
       allPlacements: include every placement of the moved pieces on their new squares */
    touched(c, allPlacements) {
      const g = this.g;
      const hyp = c.hyp;
      const id = ++this.stampId;
      const out = [];
      if (hyp.visible) {
        // Part of the labels is older than the hypothesis
        for (const i of hyp.outdated) {
          this.stamp[g.roi[i]] = id;
          out.push(i);
        }
      }
      const add = (mask) => {
        for (let i = 0; i < mask.length; i++) {
          const p = mask[i];
          if (this.stamp[p] !== id) {
            this.stamp[p] = id;
            const k = g.at[p];
            if (k >= 0) {
              out.push(k);
            }
          }
        }
      };
      for (let s = 0; s < 64; s++) {
        const a = hyp.board[s];
        const b = c.board[s];
        if (a === b && hyp.placements[s] === c.placements[s]) {
          continue;
        }
        if (a) {
          add(g.mask(a.toLowerCase(), s, hyp.placements[s]));
        }
        if (b) {
          add(g.mask(b.toLowerCase(), s, c.placements[s]));
        }
      }
      if (allPlacements) {
        for (const [, to] of c.parts) {
          if (c.board[to]) {
            for (let o = 0; o < OFF.length; o++) {
              add(g.mask(c.board[to].toLowerCase(), to, o));
            }
          }
        }
      }
      return out;
    }

    /* Fast score of a candidate: sum of the evidence at all pixels whose label changes, in pawn areas */
    quick(c, evidence) {
      const { ground, white, black } = evidence;
      const roi = this.g.roi;
      const before = c.hyp.labels;
      const list = this.touched(c);
      const count = list.length;
      const after = this.render(this.g, c.board, c.placements, this.scratchLabels);
      let sum = 0;
      for (let j = 0; j < count; j++) {
        const i = list[j];
        const p = roi[i];
        const label = after[p];
        if (label !== before[p]) {
          sum += label ? (label & 128 ? white[i] : black[i]) : ground[i];
        }
      }
      return sum / this.g.pa;
    }

    /* Precise score of a candidate, stored in c.score and c.placements.
       Tries all placements on the new square. Besides the color classes it compares the look of the moved
       piece: each pixel of the piece on its new square is mapped to the old square, where the old image shows
       the same piece. That is what makes dark pieces on dark squares recognizable. */
    fine(c, evidence, old, img, hand) {
      const { unchanged, ground, white, black } = evidence;
      const g = this.g;
      const roi = g.roi;
      const w = this.w;
      const before = c.hyp.labels;
      const VARIANCE = 300; // of the color difference between the same spot of a piece on two squares
      const LOG = 1.5 * Math.log(VARIANCE);

      // Mapping between the piece on its old square (source) and on the new one (target)
      const pieceMapping = (kind, from, fromPlacement, to, toPlacement, label) => {
        const source = g.frame(kind, from, fromPlacement);
        const target = g.frame(kind, to, toPlacement);
        if (source.l < source.R * 1.3 || target.l < source.R * 1.3) {
          // Seen almost from above, the tilt has no clear direction: use the image axes instead
          source.n = [source.R, 0];
          source.d = [0, -source.R];
          target.n = [target.R, 0];
          target.d = [0, -target.R];
        }
        const det = target.n[0] * target.d[1] - target.n[1] * target.d[0];
        return { source, target, det, label };
      };

      const list = this.touched(c, true);
      const count = list.length;
      const scoreFor = (placements) => {
        const after = this.render(g, c.board, placements, this.scratchLabels);
        const mappings = {}; // by square + 1, like the labels
        for (const [from, to] of c.parts) {
          const piece = c.hyp.board[from];
          const kind = piece && piece.toLowerCase();
          if (!kind || c.board[to] !== piece) {
            continue; // a promoted piece looks different
          }
          const label = (from + 1) | (piece !== kind ? 128 : 0);
          mappings[to + 1] = pieceMapping(kind, from, c.hyp.placements[from], to, placements[to], label);
        }
        let sum = 0;
        for (let j = 0; j < count; j++) {
          const i = list[j];
          const p = roi[i];
          const label = after[p];
          if (label === before[p]) {
            continue;
          }
          if (hand && hand.mask[p]) {
            continue;
          }
          let e = label ? (label & 128 ? white[i] : black[i]) : ground[i];
          const mapping = label && mappings[label & 127];
          if (mapping) {
            const { source, target, det } = mapping;
            // Position within the piece: a = sideways, b = from the foot (0) to the top (1)
            const ex = (p % w) - target.b[0];
            const ey = ((p / w) | 0) - target.b[1];
            const a = (ex * target.d[1] - ey * target.d[0]) / det;
            const b = (target.n[0] * ey - target.n[1] * ex) / det;
            const X = Math.round(source.b[0] + a * source.n[0] + b * source.d[0]);
            const Y = Math.round(source.b[1] + a * source.n[1] + b * source.d[1]);
            const from = Y * w + X;
            if (X >= 0 && X < w && before[from] === mapping.label) {
              let look = -LOG;
              let contrast = 0;
              for (let k = 0; k < 3; k++) {
                const d = img[p * 3 + k] - old[from * 3 + k];
                const o = old[p * 3 + k] - old[from * 3 + k];
                look -= (d * d) / (2 * VARIANCE);
                contrast += (o * o) / (2 * VARIANCE);
              }
              look = Math.max(
                -Math.min(MAX_EVIDENCE, NEG + contrast),
                Math.min(MAX_EVIDENCE, look - unchanged[i]),
              );
              e = SPR * Math.max(look, e) + (1 - SPR) * Math.min(look, e);
            }
          }
          sum += e;
        }
        return sum / g.pa;
      };

      let placements = c.placements;
      let best = scoreFor(placements);
      for (const [, to] of c.parts) {
        for (let o = 1; o < OFF.length; o++) {
          const trial = placements.slice();
          trial[to] = o;
          const score = scoreFor(trial);
          if (score > best + 0.02) {
            best = score;
            placements = trial;
          }
        }
      }
      c.score = best;
      c.placements = placements;
    }

    /* Checks whether an illegal move, or no move at all, explains the change much better than any legal move.
       hyp: most likely position before the move, legal: score of the best legal move or null,
       change: result of delta()
       Returns
         kind   'illegal', 'none' (no piece was moved) or null (nothing unusual)
         best   score of the best legal move, -9 if there is none
         tot    size of the changed area in pawn areas
       and, if any illegal move was examined, the best one:
         from, to, piece   e.g. 'e2', 'e5', 'P'
         score             its score
         add               the part of the score that comes from the piece appearing on its new square
         why               only for kind 'illegal':
                             'color'  a piece of the player who was not to move
                             'own'    the target square is occupied by an own piece
                             'castle-check' castling while the king is in check
                             'castle-path'  castling through or into check
                             'castle-moved' castling although the king or the rook has moved before
                             'castle' castling is not allowed for another reason
                             'check'  the king is in check and the move does not help
                             'pin'    the own king would be in check after the move
                             'move'   the piece cannot move like that */
    odd(hyp, legal, evidence, old, img, change) {
      const g = this.g;
      const before = hyp.board;
      const best = legal !== null ? legal : -9;
      let tot = 0;
      for (const p of g.roi) {
        if (change[p] > 60) {
          tot++;
        }
      }
      tot /= g.pa;

      // Changed part of every square, measured at the place where a pawn would stand
      const activity = new Float32Array(64);
      for (let s = 0; s < 64; s++) {
        const mask = g.masks.p[s];
        let count = 0;
        for (const p of mask) {
          if (change[p] > 45) {
            count++;
          }
        }
        activity[s] = count / mask.length;
      }

      const chess = new ChessLib(hyp.fen);
      const legalMoves = new Set(chess.moves({ verbose: true }).map((m) => m.from + m.to));
      const white = chess.turn() === 'w';

      // Which pieces seem to have left their square? Up to four of them, combined with up to nine squares
      // where something has changed.
      const gone = [];
      for (let from = 0; from < 64; from++) {
        if (before[from]) {
          const board = before.slice();
          board[from] = null;
          const score = this.quick({ hyp, board, placements: hyp.placements }, evidence);
          if (score > 0.12) {
            gone.push([score, from]);
          }
        }
      }
      gone.sort((a, b) => b[0] - a[0]);
      const targets = [...activity.keys()]
        .filter((s) => activity[s] > 0.18)
        .sort((a, b) => activity[b] - activity[a])
        .slice(0, 9);
      const list = [];
      for (const [goneScore, from] of gone.slice(0, 4)) {
        for (const to of targets) {
          if (to !== from && !legalMoves.has(squareName(from) + squareName(to))) {
            const board = before.slice();
            const placements = hyp.placements.slice();
            board[to] = board[from];
            board[from] = null;
            placements[to] = 0;
            const c = { hyp, board, placements, parts: [[from, to]], from, to, goneScore, move: {} };
            c.score = this.quick(c, evidence);
            list.push(c);
          }
        }
      }
      for (const parts of this.forbiddenCastling(before, legalMoves)) {
        const [[from, to]] = parts;
        const cleared = before.slice();
        const board = before.slice();
        const placements = hyp.placements.slice();
        for (const [a, b] of parts) {
          cleared[a] = board[a] = null;
          board[b] = before[a];
          placements[b] = 0;
        }
        const goneScore = this.quick({ hyp, board: cleared, placements: hyp.placements }, evidence);
        const c = { hyp, board, placements, parts, from, to, goneScore, move: {} };
        c.score = this.quick(c, evidence);
        list.push(c);
      }
      list.sort((a, b) => b.score - a.score);
      let top = null;
      for (const c of list.slice(0, 6)) {
        this.fine(c, evidence, old, img, null);
        if (!top || c.score > top.score) {
          top = c;
        }
      }
      if (!top) {
        return { kind: best < -0.3 ? 'none' : null, best, tot };
      }

      const { from, to, score, goneScore } = top;
      const add = score - goneScore;
      const piece = before[from];
      const result = { from: squareName(from), to: squareName(to), piece, score, add, best, tot };
      const mine = isWhite(piece) === white;
      const ownTarget = before[to] && isWhite(before[to]) === isWhite(piece);
      // The illegal move must be clearly better, and both the old and the new square must support it.
      // Moving a piece of the other player is less likely and needs a larger gap.
      // A legal move of the king or the rook explains a part of castling, so its score is always high as well.
      const gap = mine ? 1 : 2;
      const ratio = top.parts.length > 1 ? 1 : 1.35;
      if (
        ownTarget ||
        !(score > best + gap && score > ratio * best && goneScore > 0.3 && add > 0.3 && score > 1)
      ) {
        return { kind: best < -0.3 && score < 1 ? 'none' : null, ...result };
      }
      result.kind = 'illegal';
      if (!mine) {
        result.why = 'color';
      } else if (ownTarget) {
        result.why = 'own';
      } else if (piece.toLowerCase() === 'k' && (from === 4 || from === 60) && Math.abs(to - from) === 2) {
        const right = (to > from ? 'k' : 'q')[white ? 'toUpperCase' : 'toLowerCase']();
        if (chess.isCheck()) {
          result.why = 'castle-check';
        } else if (!hyp.fen.split(' ')[2].includes(right)) {
          result.why = 'castle-moved';
        } else {
          result.why = top.parts.length > 1 ? 'castle-path' : 'castle';
        }
      } else {
        result.why = this.reach(before, from, to) ? (chess.isCheck() ? 'check' : 'pin') : 'move';
      }
      return result;
    }

    /* Castling moves two pieces at once, so it has to be examined as a whole: a legal move of the king by one
       square explains a part of it and would win otherwise. Returns the parts [king, rook] of every castling
       that is possible on the board but not allowed, each as [from, to]. */
    forbiddenCastling(board, legalMoves) {
      const found = [];
      for (const king of [4, 60]) {
        for (const [rook, side] of [
          [king + 3, 1],
          [king - 4, -1],
        ]) {
          const between = board.slice(Math.min(king, rook) + 1, Math.max(king, rook));
          if (
            board[king] === (king === 4 ? 'K' : 'k') &&
            board[rook] === (king === 4 ? 'R' : 'r') &&
            between.every((piece) => !piece) &&
            !legalMoves.has(squareName(king) + squareName(king + 2 * side))
          ) {
            found.push([
              [king, king + 2 * side],
              [rook, king + side],
            ]);
          }
        }
      }
      return found;
    }

    /* Could the piece on square from move to square to if checks did not matter? Without castling and
       en passant. */
    reach(board, from, to) {
      const piece = board[from];
      const dx = (to % 8) - (from % 8);
      const dy = (to >> 3) - (from >> 3);
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      const free = () => {
        const sx = Math.sign(dx);
        const sy = Math.sign(dy);
        for (let i = 1; i < Math.max(ax, ay); i++) {
          if (board[from + i * sx + i * sy * 8]) {
            return false;
          }
        }
        return true;
      };
      switch (piece.toLowerCase()) {
        case 'n':
          return ax * ay === 2;
        case 'k':
          return Math.max(ax, ay) === 1;
        case 'b':
          return ax === ay && free();
        case 'r':
          return ax * ay === 0 && free();
        case 'q':
          return (ax === ay || ax * ay === 0) && free();
        default: {
          const forward = isWhite(piece) ? 1 : -1;
          const startRank = isWhite(piece) ? 1 : 6;
          return board[to]
            ? ax === 1 && dy === forward
            : ax === 0 &&
                (dy === forward ||
                  (dy === 2 * forward && from >> 3 === startRank && !board[from + 8 * forward]));
        }
      }
    }

    /* Correction by a player: half-move ply is san. Evaluates all later steps again. Returns result(). */
    setMove(ply, san) {
      this.forced[ply] = san;
      this.redo(ply);
      return this.result();
    }

    /* Removes the image after half-move ply, for example because no move was made. Returns result(). */
    drop(ply) {
      this.steps.splice(ply, 1);
      this.forced.splice(ply, 1);
      this.redo(ply);
      return this.result();
    }

    /* Evaluates all steps from half-move ply on again */
    redo(ply) {
      for (let k = ply; k < this.steps.length; k++) {
        this.steps[k].dead = false;
        this.decode(k);
      }
    }

    /* Changes the position in the reference image and evaluates everything again. Needed if a move from before
       this camera position was corrected. Moves given by a player stay if they are still possible. */
    rebase(fen) {
      if (fen === this.startFen) {
        return;
      }
      const steps = this.steps;
      const moves = this.result().moves;
      const corrections = [];
      for (let k = 1; k < steps.length; k++) {
        const move = steps[k].dead ? null : moves.shift(); // a dead step has no move
        corrections[k] = this.forced[k] && move;
      }
      this.begin(steps[0].img, fen);
      for (let k = 1; k < steps.length; k++) {
        steps[k].dead = false;
        this.steps.push(steps[k]);
        this.forced[k] = corrections[k] ? this.findMove(k, corrections[k]) : undefined;
        this.decode(k);
      }
    }

    /* SAN of a move {san, from, to} as half-move k, or undefined if no open position allows it. The SAN can
       change with the position, for example from Nd2 to Nbd2 or from Qh5 to Qh5+. */
    findMove(k, { san, from, to }) {
      const kind = (text) => text[0] + (text.match(/=./) || ''); // piece and promotion
      for (const hyp of this.steps[k - 1].beam) {
        const move = new ChessLib(hyp.fen)
          .moves({ verbose: true })
          .find((m) => m.from === from && m.to === to && kind(m.san) === kind(san));
        if (move) {
          return move.san;
        }
      }
      return undefined;
    }

    /* Outlines of all pieces in the position fen as a list of pixels, for drawing them over the image */
    outline(fen) {
      const last = this.steps && this.steps[this.steps.length - 1];
      const top = last && last.beam[0];
      const labels = this.render(this.g, boardOf(fen), top && top.fen === fen ? top.placements : null);
      const out = [];
      const w = this.w;
      for (const p of this.g.roi) {
        if (labels[p] !== labels[p + 1] || labels[p] !== labels[p + w]) {
          out.push(p);
        }
      }
      return Int32Array.from(out);
    }

    /* The most likely game so far:
         moves  one entry per half-move: {san, from, to, margin, own, sure, fixed}
                  margin  distance to the best position with a different move here (Infinity: none left)
                  own     score of the move in its own image
                  sure    the move is reliable
                  fixed   the move was given by a player
         fen    position after the last move
         alts   all moves that are still possible for the last half-move, best first
         bad    first half-move for which no legal move was found, or null
         move   camera movement in pixels
         dbg    details for the log: img (see align), hidden (covered part of the image), noise,
                top (best positions as [san, score, own]), off (placement of the piece on every square) */
    result() {
      const count = this.steps.length - 1;
      const last = this.steps[count];
      if (!count) {
        return { moves: [], fen: this.startFen, alts: [] };
      }
      const pathOf = (hyp) => {
        const list = [];
        for (let p = hyp.path; p; p = p.prev) {
          list.push(p);
        }
        return list.reverse();
      };
      const top = pathOf(last.beam[0]);
      const others = last.beam
        .slice(1)
        .map((hyp) => ({ path: pathOf(hyp), distance: last.beam[0].score - hyp.score }));
      const moves = top.map((m, i) => {
        let margin = Infinity;
        for (const o of others) {
          if (o.path[i] && o.path[i].san !== m.san) {
            margin = Math.min(margin, o.distance);
          }
        }
        const fixed = !!this.forced[i + 1];
        const sure = fixed || (margin > 1 && m.own > 0.4);
        return { san: m.san, from: m.from, to: m.to, margin, own: m.own, sure, fixed };
      });
      let bad = null;
      this.steps.forEach((step, k) => {
        if (step.dead && bad === null) {
          bad = k;
        }
      });
      const alts = [...new Set(last.beam.map((hyp) => hyp.path && hyp.path.san))].filter(Boolean);
      const dbg = {
        img: last.img.info,
        hidden: last.hidden || 0,
        noise: last.noise,
        top: last.beam
          .slice(0, 6)
          .map((hyp) => [hyp.path.san, +hyp.score.toFixed(2), +hyp.path.own.toFixed(2)]),
        off: Array.from(last.beam[0].placements || []).join(''),
      };
      return { moves, fen: last.beam[0].fen, alts, bad, move: last.img.info ? last.img.info.move : 0, dbg };
    }
  }

  Vision.sortCorners = sortCorners;
  Vision.solve = solve;
  Vision.boardOf = boardOf;
  Vision.START = START;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Vision;
  } else {
    root.Vision = Vision;
  }
})(typeof window !== 'undefined' ? window : globalThis);
