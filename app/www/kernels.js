/* The slowest loops of vision.js and find.js as WebAssembly, several times faster than JavaScript. The source
   is app/wasm/kernels.c. Sets the global variable Kernels, or null if the browser has no SIMD (before Chrome
   91): then the same loops run in JavaScript, with exactly the same results.

   Only for workers and Node.js, because a page may not compile WebAssembly without waiting. Images are
   Uint8ClampedArrays as described in vision.js. They are copied to the memory of the module and back, which
   takes little time compared with the loops.

   Aligner and poseStats() keep images in the memory for several calls. Only one of them can be in use. */
(function (root) {
  if (typeof module !== 'undefined' && module.exports) {
    require('./kernels.wasm.js');
  }

  function load() {
    try {
      const bytes = Uint8Array.from(atob(root.KERNELS_WASM), (c) => c.charCodeAt(0));
      const imports = { math: { exp: Math.exp } };
      return new WebAssembly.Instance(new WebAssembly.Module(bytes), imports).exports;
    } catch (x) {
      return null;
    }
  }

  const wasm = load();
  const { memory } = wasm || {};

  let free = 0; // address behind the blocks of keep()

  /* Addresses of memory blocks with the given sizes in bytes. They replace the ones of the last call. */
  function reserve(...sizes) {
    return blocks(sizes).addresses;
  }

  /* The same, but the blocks stay until the next call of keep() */
  function keep(...sizes) {
    free = wasm.__heap_base.value;
    const { addresses, end } = blocks(sizes);
    free = end;
    return addresses;
  }

  function blocks(sizes) {
    let end = free || wasm.__heap_base.value;
    const addresses = sizes.map((size) => {
      const start = (end + 15) & ~15;
      end = start + size + 16; // SIMD may read a bit more than necessary
      return start;
    });
    const missing = end - memory.buffer.byteLength;
    if (missing > 0) {
      memory.grow(Math.ceil(missing / 65536));
    }
    return { addresses, end };
  }

  /* Copies a typed array into the memory */
  const put = (address, { buffer, byteOffset, byteLength }) =>
    new Uint8Array(memory.buffer, address, byteLength).set(new Uint8Array(buffer, byteOffset, byteLength));
  /* Copies n numbers of the type Type out of it */
  const take = (Type, address, n) => new Type(memory.buffer, address, n).slice();

  /* The i-th number of every row */
  const column = (Type, rows, i) => Type.from(rows, (row) => row[i]);

  /* Camera pose and model of the pieces, see Model in kernels.c */
  const MODEL = 15 + 5 + 2 * 60;

  /* See Aligner in vision.js */
  class Aligner {
    constructor({ old, bg, since, labels, k, roi, w, h, grid, cell }) {
      const samples = Math.ceil(roi.length / 7);
      const ratios = grid * grid * cell * Math.ceil(cell / 3);
      const images = [old.length, old.length, old.length];
      const lists = [roi.length * 4, samples * 4, samples * 2, ratios * 8, grid * grid * 4];
      const [struct, base, image, warped, region, pixels, colors, work, counts] = keep(
        18 * 4,
        ...images,
        ...lists,
      );
      Object.assign(this, { struct, image, w, h, grid, cell });
      put(base, old);
      put(region, roi);
      // In the order of Aligner in kernels.c. The fields with 0 are filled by alignerStart().
      const fields = {
        w,
        h,
        n: roi.length,
        roi: region,
        base,
        img: image,
        warped,
        samples: 0,
        pixels,
        colors,
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        cell,
        grid,
        ratios: work,
        counts,
      };
      put(struct, Int32Array.from(Object.values(fields)));
      const [background, step, shown] = reserve(bg.length, since.length * 2, labels.length);
      put(background, bg);
      put(step, since);
      put(shown, labels);
      wasm.alignerStart(struct, background, step, shown, k);
    }

    use(img) {
      put(this.image, img);
    }

    difference(dx, dy, limit) {
      return wasm.difference(this.struct, dx, dy, limit);
    }

    warp(H) {
      const [matrix] = reserve(9 * 8);
      put(matrix, Float64Array.from(H));
      wasm.warp(this.struct, matrix);
    }

    light(dx, dy) {
      const cells = this.grid * this.grid;
      const [out] = reserve((cells + 3) * 8);
      wasm.light(this.struct, dx, dy, out);
      const medians = take(Float64Array, out, cells + 3);
      return { cells: medians.subarray(0, cells), casts: medians.subarray(cells) };
    }

    apply(dx, dy, across, rows, wb) {
      const { w, h } = this;
      const [out, a, above, part] = reserve(w * h * 3, across.length * 8, h * 4, h * 8);
      put(a, across);
      put(above, column(Int32Array, rows, 0));
      put(part, column(Float64Array, rows, 1));
      wasm.apply(this.struct, out, dx, dy, a, above, part, ...wb);
      return take(Uint8ClampedArray, out, w * h * 3);
    }
  }

  const Kernels = wasm && {
    Aligner,

    /* See Vision.prep() */
    prep(rgba, w, h) {
      const [a, out, rows] = reserve(w * h * 4, w * h * 3, w * h * 8);
      put(a, rgba);
      wasm.prep(a, out, rows, w, h);
      return take(Uint8ClampedArray, out, w * h * 3);
    },

    /* See saddlePoints() in find.js */
    saddlePoints(img, w, h, border, least) {
      const n = w * h;
      const [a, gray, rows, strength, out] = reserve(n * 3, n * 4, n * 4, n * 4, n * 12);
      put(a, img);
      const count = wasm.saddlePoints(a, gray, rows, strength, out, w, h, border, least);
      const numbers = take(Float32Array, out, count * 3);
      const maxima = Array.from({ length: count }, (_, i) => [...numbers.subarray(i * 3, i * 3 + 3)]);
      return { gray: take(Float32Array, gray, n), maxima };
    },

    /* See Vision.poseStats(). Returns a function (model, pieces, king) that returns the sums per class.
       pieces: list of [square, class, height] from far to near, king: height of a king */
    poseStats(img, w, h) {
      const sizes = [img.length, MODEL * 8, 64 * 4, 64 * 4, 64 * 8, w * h, 6 * 7 * 8];
      const [a, m, squares, kinds, heights, classes, sums] = keep(...sizes);
      put(a, img);
      return (model, pieces, king) => {
        put(m, model);
        put(squares, column(Int32Array, pieces, 0));
        put(kinds, column(Int32Array, pieces, 1));
        put(heights, column(Float64Array, pieces, 2));
        wasm.poseStats(m, squares, kinds, heights, pieces.length, king, a, classes, sums, w, h);
        return take(Float64Array, sums, 6 * 7);
      };
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Kernels;
  } else {
    root.Kernels = Kernels;
  }
})(globalThis);
