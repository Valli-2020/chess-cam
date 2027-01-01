/* Locates the chess board in an image. Adds two methods to Vision:
     find()    locates the board without any help
     refine()  snaps roughly known corners to the squares

   Both rely on the 7 x 7 inner points where four squares meet ("crossings"). Around such a point there are
   two bright and two dark sectors, which hardly occurs anywhere else.
     1. crossings()    finds these points in the image
     2. grids()        connects them to a regular grid with perspective, starting from single points
     3. find()         the pieces decide which 8 x 8 squares of the grid are the board and where a1 is

   Grid coordinates (i, j) count the crossings, neighbors are 1 apart. A homography H (see homography() in
   vision.js) maps them to image points. Image coordinates and lengths are in pixels. */
(function (root) {
  const Vision = root.Vision || require('./vision.js');

  const BOARD_CORNERS = [
    [0, 0],
    [8, 0],
    [8, 8],
    [0, 8],
  ];

  /* Image point of the point (x, y) */
  const project = (H, x, y) => {
    const d = H[6] * x + H[7] * y + 1;
    return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
  };
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  /* Homography that maps four or more points src to dst with the smallest squared error. scale is the size of
     the image: the equations are solved with coordinates of about 1, which is numerically stable. */
  function fitHomography(src, dst, scale) {
    // Normal equations of the least squares problem
    const A = Array.from({ length: 8 }, () => new Array(8).fill(0));
    const b = new Array(8).fill(0);
    const add = (row, value) => {
      for (let i = 0; i < 8; i++) {
        b[i] += row[i] * value;
        for (let j = 0; j < 8; j++) {
          A[i][j] += row[i] * row[j];
        }
      }
    };
    src.forEach(([x, y], i) => {
      const u = dst[i][0] / scale;
      const v = dst[i][1] / scale;
      add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
      add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
    });
    const h = Vision.solve(A, b);
    return h && h.map((v, i) => (i < 6 ? v * scale : v));
  }

  // Circles around a possible crossing: radius in pixels and the offsets of the points on it
  const POINTS = 32;
  const CIRCLES = [9, 6].map((r) =>
    Array.from({ length: POINTS }, (_, k) => [
      r * Math.cos((k * 2 * Math.PI) / POINTS),
      r * Math.sin((k * 2 * Math.PI) / POINTS),
    ]),
  );

  const D = 3; // distance for the derivatives in pixels
  const BORDER = 13; // no crossings are searched closer to the edge of the image
  const LEAST_STRENGTH = 25;

  /* Looks for saddle points of the brightness in an image from Vision.prep(). Returns
       gray    the brightness of the smoothed image, 0..255
       maxima  list of [strength, x, y], row by row */
  function saddlePoints(img, w, h) {
    if (Vision.kernels) {
      return Vision.kernels.saddlePoints(img, w, h, BORDER, LEAST_STRENGTH);
    }
    // Gray image, smoothed with the kernel 1 4 6 4 1 in both directions
    const rows = new Float32Array(w * h);
    const gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      gray[i] = img[i * 3] * 0.35 + img[i * 3 + 1] * 0.5 + img[i * 3 + 2] * 0.15;
    }
    for (let y = 0; y < h; y++) {
      for (let x = 2; x < w - 2; x++) {
        const p = y * w + x;
        rows[p] = (gray[p - 2] + 4 * gray[p - 1] + 6 * gray[p] + 4 * gray[p + 1] + gray[p + 2]) / 16;
      }
    }
    for (let y = 2; y < h - 2; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        gray[p] = (rows[p - 2 * w] + 4 * rows[p - w] + 6 * rows[p] + 4 * rows[p + w] + rows[p + 2 * w]) / 16;
      }
    }

    // A crossing is a saddle point of the brightness: the determinant of the second derivatives is negative
    const strength = new Float32Array(w * h);
    for (let y = BORDER; y < h - BORDER; y++) {
      for (let x = BORDER; x < w - BORDER; x++) {
        const p = y * w + x;
        const c = 2 * gray[p];
        const xx = gray[p + D] + gray[p - D] - c;
        const yy = gray[p + D * w] + gray[p - D * w] - c;
        const xy =
          (gray[p + D * w + D] + gray[p - D * w - D] - gray[p + D * w - D] - gray[p - D * w + D]) / 4;
        const s = xy * xy - xx * yy;
        strength[p] = s > 0 ? s : 0;
      }
    }

    // Local maxima in a neighborhood of 9 x 9 pixels
    const maxima = [];
    for (let y = BORDER; y < h - BORDER; y++) {
      next: for (let x = BORDER; x < w - BORDER; x++) {
        const p = y * w + x;
        const v = strength[p];
        if (v < LEAST_STRENGTH) {
          continue;
        }
        for (let j = -4; j <= 4; j++) {
          for (let i = -4; i <= 4; i++) {
            const other = strength[p + j * w + i];
            // Of several equal values the first one counts
            if (other > v || (other === v && (j < 0 || (j === 0 && i < 0)))) {
              continue next;
            }
          }
        }
        maxima.push([v, x, y]);
      }
    }
    return { gray, maxima };
  }

  /* Finds the crossings in an image from Vision.prep(). Returns
       points      list of {x, y, v, x0, y0}, strongest first: position with and without fractions of a pixel,
                   and strength. Not all of them are really crossings, see directions()
       directions  function (point): directions of the two edges in radians, null if it is not a crossing
       brightness  function (x, y): interpolated brightness of the smoothed image, 0..255 */
  function crossings(img, w, h) {
    const { gray, maxima } = saddlePoints(img, w, h);
    maxima.sort((a, b) => b[0] - a[0]);

    const brightness = (x, y) => {
      const X = x | 0;
      const Y = y | 0;
      const a = x - X;
      const b = y - Y;
      const p = Y * w + X;
      return (
        (gray[p] * (1 - a) + gray[p + 1] * a) * (1 - b) + (gray[p + w] * (1 - a) + gray[p + w + 1] * a) * b
      );
    };

    const points = maxima.slice(0, 1500).map(([v, x0, y0]) => {
      // Exact position: where the gradient is zero (one Newton step)
      const p = y0 * w + x0;
      const gx = (gray[p + D] - gray[p - D]) / 2 / D;
      const gy = (gray[p + D * w] - gray[p - D * w]) / 2 / D;
      const xx = (gray[p + D] + gray[p - D] - 2 * gray[p]) / D / D;
      const yy = (gray[p + D * w] + gray[p - D * w] - 2 * gray[p]) / D / D;
      const xy =
        (gray[p + D * w + D] + gray[p - D * w - D] - gray[p + D * w - D] - gray[p - D * w + D]) / 4 / D / D;
      const det = xx * yy - xy * xy;
      const x = x0 - (yy * gx - xy * gy) / det;
      const y = y0 - (xx * gy - xy * gx) / det;
      return Math.hypot(x - x0, y - y0) < 3 ? { x, y, v, x0, y0 } : { x: x0, y: y0, v, x0, y0 };
    });

    // Check the brightness on a circle around the point: it must have enough contrast, look the same after
    // half a turn, and change between bright and dark exactly four times
    const ring = new Float64Array(POINTS);
    const directions = ({ x, y }) => {
      for (const circle of CIRCLES) {
        let mean = 0;
        for (let k = 0; k < POINTS; k++) {
          ring[k] = brightness(x + circle[k][0], y + circle[k][1]);
          mean += ring[k] / POINTS;
        }
        let power = 0;
        let symmetry = 0;
        for (let k = 0; k < POINTS; k++) {
          ring[k] -= mean;
          power += ring[k] * ring[k];
        }
        for (let k = 0; k < POINTS; k++) {
          symmetry += ring[k] * ring[(k + POINTS / 2) % POINTS];
        }
        if (Math.sqrt(power / POINTS) < 7 || symmetry / power < 0.45) {
          continue;
        }
        const edges = []; // angles where the brightness changes
        for (let k = 0; k < POINTS; k++) {
          const a = ring[k];
          const b = ring[(k + 1) % POINTS];
          if (a < 0 !== b < 0) {
            edges.push(((k + a / (a - b)) * 2 * Math.PI) / POINTS);
          }
        }
        if (edges.length === 4) {
          // Opposite edges belong to the same line
          return [(edges[0] + edges[2] - Math.PI) / 2, (edges[1] + edges[3] - Math.PI) / 2];
        }
      }
      return null;
    };
    return { points, directions, brightness };
  }

  /* Angle between two lines in radians, 0..pi/2 */
  const lineAngle = (a, b) => {
    const d = Math.abs(a - b) % Math.PI;
    return Math.min(d, Math.PI - d);
  };

  /* Fast search among points {x, y}, with buckets of 40 x 40 pixels. Every point gets its index as i. */
  function neighborhood(points, w, h) {
    const BUCKET = 40;
    const cols = Math.ceil(w / BUCKET);
    const rows = Math.ceil(h / BUCKET);
    const buckets = new Map();
    points.forEach((p, i) => {
      p.i = i;
      const k = ((p.y / BUCKET) | 0) * cols + ((p.x / BUCKET) | 0);
      (buckets.get(k) || buckets.set(k, []).get(k)).push(p);
    });
    /* Calls visit(point) for all points in the buckets around (x, y), at least those within the radius r */
    const around = (x, y, r, visit) => {
      const last = Math.min(cols - 1, Math.floor((x + r) / BUCKET));
      const lastRow = Math.min(rows - 1, Math.floor((y + r) / BUCKET));
      for (let j = Math.max(0, Math.floor((y - r) / BUCKET)); j <= lastRow; j++) {
        for (let i = Math.max(0, Math.floor((x - r) / BUCKET)); i <= last; i++) {
          for (const p of buckets.get(j * cols + i) || []) {
            visit(p);
          }
        }
      }
    };
    /* The point closest to (x, y) within the radius r for which accept(point) is true, or null */
    const nearest = (x, y, r, accept) => {
      let best = null;
      let bestDistance = r;
      around(x, y, r, (p) => {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < bestDistance && (!accept || accept(p))) {
          best = p;
          bestDistance = d;
        }
      });
      return best;
    };
    return { around, nearest };
  }

  /* Connects crossings to grids. Returns the two best ones as {n, H, points}: number of crossings that fit
     (49 at most), homography from grid to image coordinates, and the crossings as [[i, j], [x, y], point]. */
  function grids(img, w, h) {
    const { points: candidates, directions, brightness } = crossings(img, w, h);
    const points = candidates.map((p) => ({ ...p, th: directions(p) })).filter((p) => p.th);
    const size = Math.max(w, h);

    const { around, nearest } = neighborhood(points, w, h);

    /* Which of the four squares around p are the bright ones? 1: those in the directions a + b and -a - b,
       -1: the other two, 0: unknown. a, b: steps to the neighboring crossings.
       The sign changes from each crossing to the next. */
    const polarity = (p, a, b) => {
      const length = Math.min(Math.hypot(...a), Math.hypot(...b));
      const k = Math.min(0.3, 8 / length);
      let sum = 0;
      for (const [i, j, sign] of [
        [1, 1, 1],
        [-1, -1, 1],
        [1, -1, -1],
        [-1, 1, -1],
      ]) {
        const x = p.x + k * (i * a[0] + j * b[0]);
        const y = p.y + k * (i * a[1] + j * b[1]);
        if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) {
          return 0;
        }
        sum += sign * brightness(x, y);
      }
      return Math.sign(sum);
    };

    /* Step [dx, dy] from a crossing to the next one in the direction angle, or null */
    const findStep = (start, angle) => {
      let best = null;
      let bestDistance = 1e9;
      const r = size / 7;
      around(start.x, start.y, r, (p) => {
        if (p === start) {
          return;
        }
        const dx = p.x - start.x;
        const dy = p.y - start.y;
        const d = Math.hypot(dx, dy);
        if (d < 13 || d > r || d >= bestDistance || lineAngle(Math.atan2(dy, dx), angle) > 0.16) {
          return;
        }
        // One of its edges must run in the same direction
        if (Math.min(lineAngle(p.th[0], angle), lineAngle(p.th[1], angle)) > 0.3) {
          return;
        }
        best = [dx, dy];
        bestDistance = d;
      });
      return best;
    };

    /* Extends the grid from one crossing to its neighbors, step by step.
       a, b: first steps in the directions i and j, sign: polarity of the start.
       Returns a map from 'i,j' to {p: point, a, b: local steps}. */
    const grow = (start, a, b, sign) => {
      const grid = new Map([['0,0', { p: start, a, b }]]);
      const queue = [[0, 0]];
      while (queue.length && grid.size < 90) {
        const [i, j] = queue.shift();
        const cell = grid.get(i + ',' + j);
        for (const [di, dj] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const I = i + di;
          const J = j + dj;
          const key = I + ',' + J;
          if (grid.has(key) || Math.abs(I) > 8 || Math.abs(J) > 8) {
            continue;
          }
          const step = di ? cell.a.map((v) => v * di) : cell.b.map((v) => v * dj);
          const next = nearest(
            cell.p.x + step[0],
            cell.p.y + step[1],
            0.24 * Math.hypot(...step),
            (p) => polarity(p, cell.a, cell.b) === ((I + J) % 2 ? -sign : sign),
          );
          if (!next) {
            continue;
          }
          const d = [next.x - cell.p.x, next.y - cell.p.y];
          grid.set(key, {
            p: next,
            a: di ? d.map((v) => v * di) : cell.a,
            b: dj ? d.map((v) => v * dj) : cell.b,
          });
          queue.push([I, J]);
        }
      }
      return grid;
    };

    const fit = (list) =>
      fitHomography(
        list.map((m) => m[0]),
        list.map((m) => m[1]),
        size,
      );

    /* Crossings that are where the homography H predicts them, as [[i, j], [x, y], point].
       tolerance: allowed distance as a fraction of the step width */
    const matches = (H, sign, tolerance) => {
      const list = [];
      const seen = new Set();
      for (let j = -8; j <= 8; j++) {
        for (let i = -8; i <= 8; i++) {
          const c = project(H, i, j);
          const right = project(H, i + 1, j);
          const up = project(H, i, j + 1);
          if (1 + H[6] * i + H[7] * j <= 0) {
            continue; // beyond the horizon
          }
          const width = Math.min(distance(right, c), distance(up, c));
          if (!(width > 8 && width < w) || c[0] < 0 || c[1] < 0 || c[0] >= w || c[1] >= h) {
            continue;
          }
          const p = nearest(c[0], c[1], Math.max(2, width * tolerance));
          if (
            p &&
            !seen.has(p) &&
            polarity(p, [right[0] - c[0], right[1] - c[1]], [up[0] - c[0], up[1] - c[1]]) ===
              ((i + j) % 2 ? -sign : sign)
          ) {
            seen.add(p);
            list.push([[i, j], [p.x, p.y], p]);
          }
        }
      }
      return list;
    };

    /* The 7 x 7 part of the grid with the most crossings: a board does not have more */
    const bestWindow = (list) => {
      let best = null;
      for (let j0 = -8; j0 <= 2; j0++) {
        for (let i0 = -8; i0 <= 2; i0++) {
          const inside = list.filter(([[i, j]]) => i >= i0 && i < i0 + 7 && j >= j0 && j < j0 + 7);
          if (!best || inside.length > best.length) {
            best = inside;
          }
        }
      }
      return best;
    };

    const result = [];
    const used = new Map(); // in how many grids a crossing already is
    for (const start of points.slice(0, 260)) {
      if ((used.get(start.i) || 0) > 1) {
        continue;
      }
      const a = findStep(start, start.th[0]);
      const b = findStep(start, start.th[1]);
      if (!a || !b) {
        continue;
      }
      const ratio = Math.hypot(...a) / Math.hypot(...b);
      if (ratio > 3 || ratio < 0.33) {
        continue;
      }
      const sign = polarity(start, a, b);
      if (!sign) {
        continue;
      }
      const grid = grow(start, a, b, sign);
      if (grid.size < 9) {
        continue;
      }
      // Fit a homography and collect the matching crossings again, three times
      let list = [...grid].map(([key, cell]) => [key.split(',').map(Number), [cell.p.x, cell.p.y], cell.p]);
      let H = null;
      for (let round = 0; round < 3; round++) {
        H = fit(list);
        if (!H) {
          break;
        }
        const better = matches(H, sign, round ? 0.09 : 0.14);
        if (better.length < 9) {
          H = null;
          break;
        }
        list = better;
      }
      if (!H) {
        continue;
      }
      list = bestWindow(list);
      H = fit(list);
      if (!H) {
        continue;
      }
      list.forEach((m) => used.set(m[2].i, (used.get(m[2].i) || 0) + 1));
      result.push({ n: list.length, H, points: list });
      if (list.length >= 42) {
        break; // nearly complete, no need to look any further
      }
    }
    return result.sort((a, b) => b.n - a.n).slice(0, 2);
  }

  /* Locates the board. img: from prep(), fen: position on the board (start position by default).
     Returns null or
       corners  the four board corners in pixels
       cost     see calibrate(), lower is better
       ok       the colors of pieces and squares fit the position
       empty    there are no pieces on the board
       n        number of crossings that were found, 49 at most */
  Vision.prototype.find = function (img, fen) {
    const { w, h } = this;
    let best = null;
    for (const grid of grids(img, w, h)) {
      if (grid.n < 12) {
        continue;
      }
      // Some crossings may be hidden, so the board can have several positions within the grid. Try all of them.
      const is = grid.points.map((m) => m[0][0]);
      const js = grid.points.map((m) => m[0][1]);
      const iMin = Math.min(...is);
      const iMax = Math.max(...is);
      const jMin = Math.min(...js);
      const jMax = Math.max(...js);
      for (let j = jMax - 7; j <= jMin - 1; j++) {
        for (let i = iMax - 7; i <= iMin - 1; i++) {
          const corners = BOARD_CORNERS.map((p) => project(grid.H, p[0] + i, p[1] + j));
          const visible = (p) => p[0] > -w * 0.02 && p[1] > -h * 0.02 && p[0] < w * 1.02 && p[1] < h * 1.02;
          if (!corners.every(visible)) {
            continue;
          }
          const r = this.calibrate(img, corners, fen, true);
          if (r && (!best || r.cost < best.cost)) {
            best = { corners, cost: r.cost, ok: r.ok, empty: r.empty, n: grid.n };
          }
        }
      }
      if (best && best.ok && grid.n >= 20) {
        break;
      }
    }
    return best;
  };

  /* Snaps corners that were set by hand, or that have moved a little, to the crossings of the squares.
     Returns the new corners counterclockwise, or the same array object if that is not possible. */
  Vision.prototype.refine = function (img, corners) {
    const { w, h } = this;
    const size = Math.max(w, h);
    const sorted = Vision.sortCorners(corners);
    let H = fitHomography(BOARD_CORNERS, sorted, size);
    if (!H) {
      return corners;
    }
    const { points, directions } = crossings(img, w, h);
    const { nearest } = neighborhood(points, w, h);
    // Is a point really a crossing? Only checked for the few that are near an expected one
    const checked = new Map();
    const isCrossing = (p) => {
      if (!checked.has(p)) {
        checked.set(p, !!directions(p));
      }
      return checked.get(p);
    };
    let best = corners;
    // Allowed distance between expected and real crossing as a fraction of a square, stricter in each round
    for (const tolerance of [0.3, 0.15, 0.1]) {
      const src = [];
      const dst = [];
      for (let j = 1; j < 8; j++) {
        for (let i = 1; i < 8; i++) {
          const c = project(H, i, j);
          const width = Math.min(distance(project(H, i + 1, j), c), distance(project(H, i, j + 1), c));
          const p = nearest(c[0], c[1], tolerance * width, isCrossing);
          if (p) {
            src.push([i, j]);
            dst.push([p.x, p.y]);
          }
        }
      }
      // Needs enough crossings that are not all in one or two rows
      if (
        src.length < 14 ||
        new Set(src.map((s) => s[1])).size < 3 ||
        new Set(src.map((s) => s[0])).size < 3
      ) {
        return best;
      }
      H = fitHomography(src, dst, size);
      if (!H) {
        return corners;
      }
      best = BOARD_CORNERS.map((p) => project(H, p[0], p[1]));
    }
    // A corner that moves by more than 0.6 squares means that the wrong crossings were matched
    const square = Math.hypot(sorted[1][0] - sorted[0][0], sorted[1][1] - sorted[0][1]) / 8;
    return best.every((p, i) => distance(p, sorted[i]) < 0.6 * square) ? best : corners;
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Vision;
  }
})(typeof window !== 'undefined' ? window : globalThis);
