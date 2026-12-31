/* Builds composed images from two real photos taken from the same camera position: the empty board and the
   start position. The pieces are cut out by comparing the two photos, so they can be put on any square.
   This gives images of any position with the real board, the real pieces and the real light.

   const P = plate(name), with name = normal, normal2, wide or flash. Returns
     w, h          size of the images in pixels
     v             Vision object that is calibrated for this camera position, g = v.g
     corners       board corners in pixels
     empty         photo of the empty board, prepared like a camera image (see Vision.prep)
     draw(...)     RGB image of a position
     at(...)       reads a color between the pixels
   Needs work/<name>_{start,empty}.png (made by prepare_photos.py) and corners/<name>.json. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
// VD: folder with another version of vision.js and find.js, for comparisons
const Vision = require(path.resolve(process.env.VD || path.join(__dirname, '../www'), 'find.js'));

// Height of the pieces in squares, the same model as in vision.js
const HEIGHT = { p: 0.95, r: 1.15, n: 1.25, b: 1.4, q: 1.55, k: 1.8 };
const WIDTH = 480;
const IMAGE_HEIGHT = 640;

// Cuts a part out of a photo. Arguments: file, size of the result, center (0..1) and zoom. Prints RGBA bytes.
const CROP = `
import sys
from PIL import Image
file, w, h, cx, cy, z = sys.argv[1], *map(int, sys.argv[2:4]), *map(float, sys.argv[4:7])
im = Image.open(file).convert("RGBA")
W, H = im.size
box = ((cx - 0.5 / z) * W, (cy - 0.5 / z) * H, (cx + 0.5 / z) * W, (cy + 0.5 / z) * H)
sys.stdout.buffer.write(im.transform((w, h), Image.EXTENT, box, Image.BICUBIC).tobytes())
`;

/* Homography from the points src to dst, as a function (x, y) => [x, y] */
function mapping(src, dst) {
  const A = [];
  const B = [];
  src.forEach(([x, y], i) => {
    const [a, b] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -a * x, -a * y]);
    B.push(a);
    A.push([0, 0, 0, x, y, 1, -b * x, -b * y]);
    B.push(b);
  });
  const H = Vision.solve(A, B);
  return (x, y) => {
    const d = H[6] * x + H[7] * y + 1;
    return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
  };
}

module.exports = function plate(name) {
  const w = WIDTH;
  const h = IMAGE_HEIGHT;
  const file = (kind) => path.join(__dirname, 'work', `${name}_${kind}.png`);
  if (!fs.existsSync(file('start')) || !fs.existsSync(file('empty'))) {
    if (fs.existsSync(path.join(__dirname, '../../private/photos'))) {
      console.log('Run this first: python3 app/test/prepare_photos.py');
      process.exit(1);
    }
    console.log('Skipped: needs private/photos (see docs/detection.md)');
    process.exit(0);
  }

  // Zoom in like the app does, so that the board with the pieces fills the image. Corners are given as
  // fractions of the photo.
  const photoCorners = JSON.parse(fs.readFileSync(path.join(__dirname, 'corners', `${name}.json`))).c;
  const X = photoCorners.map((c) => c[0]);
  const Y = photoCorners.map((c) => c[1]);
  const boardWidth = Math.max(...X) - Math.min(...X);
  const boardHeight = Math.max(...Y) - Math.min(...Y);
  const z = Math.min(1 / (boardWidth * 1.32), 1 / (boardHeight * 1.32));
  const cx = (Math.max(...X) + Math.min(...X)) / 2;
  const cy = (Math.max(...Y) + Math.min(...Y)) / 2;
  const v = new Vision(w, h, {
    z,
    px: (0.5 - (cx - 0.5 / z)) * z * w,
    py: (0.5 - (cy - 0.5 / z)) * z * h,
    wide: name === 'wide',
  });

  const readPhoto = (kind) => {
    const rgba = execFileSync('python3', ['-c', CROP, file(kind), w, h, cx, cy, z].map(String), {
      maxBuffer: 1e8,
    });
    const rgb = new Uint8Array(w * h * 3);
    for (let p = 0; p < w * h; p++) {
      for (let c = 0; c < 3; c++) {
        rgb[p * 3 + c] = rgba[p * 4 + c];
      }
    }
    return { rgba, rgb };
  };
  const start = readPhoto('start');
  const emptyPhoto = readPhoto('empty');
  const startImage = v.prep(start.rgba);
  const corners = v.refine(
    startImage,
    photoCorners.map((c) => [((c[0] - cx) * z + 0.5) * w, ((c[1] - cy) * z + 0.5) * h]),
  );
  v.calibrate(startImage, corners);
  const g = v.g;

  /* Writes the color of src at (x, y), interpolated between the pixels, to out[index..index+2] */
  const at = (x, y, out, index, src) => {
    x = Math.max(0, Math.min(w - 1.01, x));
    y = Math.max(0, Math.min(h - 1.01, y));
    const X = x | 0;
    const Y = y | 0;
    const a = x - X;
    const b = y - Y;
    const p = (Y * w + X) * 3;
    for (let c = 0; c < 3; c++) {
      out[index + c] =
        (src[p + c] * (1 - a) + src[p + 3 + c] * a) * (1 - b) +
        (src[p + w * 3 + c] * (1 - a) + src[p + w * 3 + 3 + c] * a) * b;
    }
  };

  // The camera moved a little between the photos: map the empty board onto the start position
  const toEmpty = mapping(corners, v.refine(v.prep(emptyPhoto.rgba), corners));
  const background = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [sx, sy] = toEmpty(x, y);
      at(sx, sy, background, (y * w + x) * 3, emptyPhoto.rgb);
    }
  }
  // Give both photos the same brightness and color: median of the ratio on the board, per channel
  for (let c = 0; c < 3; c++) {
    const ratios = [];
    for (const p of g.roi) {
      if (g.ground[p]) {
        ratios.push((start.rgb[p * 3 + c] + 1) / (background[p * 3 + c] + 1));
      }
    }
    const factor = ratios.sort((x, y) => x - y)[ratios.length >> 1];
    for (let p = 0; p < w * h; p++) {
      background[p * 3 + c] = Math.min(255, background[p * 3 + c] * factor);
    }
  }

  // Cut out the pieces. owner: square + 1 of the piece that a pixel of the start photo shows, 0 = none.
  // Candidates are the predicted masks and 5 pixels around them, if they differ from the empty board.
  const board = Vision.boardOf(Vision.START);
  const labels = v.render(g, board);
  const margin = new Uint8Array(w * h);
  for (const s of g.order) {
    if (!board[s]) {
      continue;
    }
    for (const p of g.masks[board[s].toLowerCase()][s]) {
      for (let j = -5; j <= 5; j++) {
        for (let i = -5; i <= 5; i++) {
          const q = p + j * w + i;
          if (!labels[q]) {
            margin[q] = margin[q] || s + 1;
          }
        }
      }
    }
  }
  const owner = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const s = labels[p] & 127 || margin[p];
    if (!s) {
      continue;
    }
    let difference = 0;
    for (let c = 0; c < 3; c++) {
      difference += Math.abs(start.rgb[p * 3 + c] - background[p * 3 + c]);
    }
    if (difference > 30 || (labels[p] && difference > 14)) {
      owner[p] = s;
    }
  }
  // Close small holes: a pixel belongs to a piece if at least 5 of its 8 neighbors do
  for (let round = 0; round < 3; round++) {
    const before = owner.slice();
    for (let p = w + 1; p < w * h - w - 1; p++) {
      if (!before[p]) {
        const count = {};
        for (const d of [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1]) {
          if (before[p + d]) {
            count[before[p + d]] = (count[before[p + d]] || 0) + 1;
          }
        }
        for (const k in count) {
          if (count[k] >= 5) {
            owner[p] = +k;
          }
        }
      }
    }
  }

  // Templates for each kind of piece: the squares of the start position where it is well visible
  const templates = {};
  for (let s = 0; s < 64; s++) {
    if (board[s]) {
      const mask = g.masks[board[s].toLowerCase()][s];
      let visible = 0;
      for (const p of mask) {
        if (owner[p] === s + 1) {
          visible++;
        }
      }
      (templates[board[s]] = templates[board[s]] || []).push({ s, share: visible / mask.length });
    }
  }
  for (const piece in templates) {
    const best = Math.max(...templates[piece].map((t) => t.share));
    templates[piece] = templates[piece].filter((t) => t.share > best - 0.12);
  }

  /* Coordinate system of a piece in the image, like g.frame in vision.js but for any offset (in squares) */
  const frame = (square, kind, offsetX = 0, offsetY = 0) => {
    const x = (square % 8) + 0.5 + offsetX;
    const y = (square >> 3) + 0.5 + offsetY;
    const b = g.P(x, y, 0);
    const top = g.P(x, y, HEIGHT[kind] * g.hs);
    const u = g.P(x + 0.3, y, 0);
    const u2 = g.P(x, y + 0.3, 0);
    const R = (Math.hypot(u[0] - b[0], u[1] - b[1]) + Math.hypot(u2[0] - b[0], u2[1] - b[1])) / 2;
    const d = [top[0] - b[0], top[1] - b[1]];
    const l = Math.hypot(...d);
    return { b, d, n: l > 1 ? [(-d[1] / l) * R, (d[0] / l) * R] : [R, 0], R, l };
  };

  /* RGB image of a position. All arguments are indexed by square:
       pieces   'P', 'n', ... or null (see Vision.boardOf)
       offsets  [x, y] distance of the piece from the center of its square, in squares
       pick     number that chooses between the two best templates
       flip     true to mirror the piece */
  function draw(pieces, offsets, pick, flip) {
    const out = Uint8Array.from(background);
    const color = [0, 0, 0];
    for (const s of g.order) {
      const piece = pieces[s];
      if (!piece) {
        continue;
      }
      const kind = piece.toLowerCase();
      const target = frame(s, kind, ...offsets[s]);
      // Prefer templates that are seen from a similar angle
      const tilt = (t) => {
        const f = frame(t.s, kind);
        return Math.hypot(f.d[0] - target.d[0], f.d[1] - target.d[1]);
      };
      const list = [...templates[piece]].sort((a, b) => tilt(a) - tilt(b));
      const from = list[Math.min(list.length - 1, pick[s] % 2)].s;
      const source = frame(from, kind);
      if (target.l < target.R * 1.3 || source.l < target.R * 1.3) {
        // Seen almost from above: use the image axes instead of the tilt
        const k = target.R / source.R;
        source.n = [source.R, 0];
        source.d = [0, -source.R];
        target.n = [source.R * k, 0];
        target.d = [0, -source.R * k];
      }

      // Soft shadow around the foot
      const r = target.R * 1.6;
      for (let y = Math.floor(target.b[1] - r); y < target.b[1] + r; y++) {
        for (let x = Math.floor(target.b[0] - r); x < target.b[0] + r; x++) {
          const e = Math.hypot(x - target.b[0], y - target.b[1]) / r;
          if (e < 1 && x >= 0 && y >= 0 && x < w && y < h) {
            const k = 1 - 0.28 * (1 - e);
            for (let c = 0; c < 3; c++) {
              out[(y * w + x) * 3 + c] *= k;
            }
          }
        }
      }

      // Copy the piece: a = position sideways, e = from the foot (0) to the top (1)
      const det = target.n[0] * target.d[1] - target.n[1] * target.d[0];
      const box = [
        [-2, -2],
        [2, -2],
        [-2, 1.6],
        [2, 1.6],
      ].map(([a, e]) => [
        target.b[0] + a * target.n[0] + e * target.d[0],
        target.b[1] + a * target.n[1] + e * target.d[1],
      ]);
      const x0 = Math.min(...box.map((p) => p[0]));
      const x1 = Math.max(...box.map((p) => p[0]));
      const y0 = Math.min(...box.map((p) => p[1]));
      const y1 = Math.max(...box.map((p) => p[1]));
      const sign = flip[s] ? -1 : 1;
      for (let y = Math.max(0, y0 | 0); y < Math.min(h, y1); y++) {
        for (let x = Math.max(0, x0 | 0); x < Math.min(w, x1); x++) {
          const ex = x - target.b[0];
          const ey = y - target.b[1];
          const a = (sign * (ex * target.d[1] - ey * target.d[0])) / det;
          const e = (target.n[0] * ey - target.n[1] * ex) / det;
          if (Math.abs(a) > 2) {
            continue;
          }
          const sx = source.b[0] + a * source.n[0] + e * source.d[0];
          const sy = source.b[1] + a * source.n[1] + e * source.d[1];
          if (owner[Math.round(sy) * w + Math.round(sx)] === from + 1) {
            at(sx, sy, color, 0, start.rgb);
            const q = (y * w + x) * 3;
            out[q] = color[0];
            out[q + 1] = color[1];
            out[q + 2] = color[2];
          }
        }
      }
    }
    return out;
  }

  const emptyRgba = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    for (let c = 0; c < 3; c++) {
      emptyRgba[p * 4 + c] = background[p * 3 + c];
    }
  }
  return { w, h, v, g, draw, at, corners, empty: v.prep(emptyRgba) };
};
