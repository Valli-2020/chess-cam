/* The loops of vision.js and find.js that touch the most pixels, as WebAssembly with SIMD.

   Every function here also exists in JavaScript, which is used where SIMD is missing and explains what is
   being computed. Both have to give exactly the same results, bit for bit, because the constants of the move
   recognition were tuned with them. So the order of all floating point operations matters, and numbers are
   stored with the same precision. app/test/kernels.js compares both.

   Arguments are addresses in the memory of the module and plain numbers, see app/www/kernels.js.
   Images have three bytes per pixel, pixels are counted row by row. build.sh compiles this file. */
#include <stdint.h>
#include <wasm_simd128.h>

#define EXPORT(name) __attribute__((export_name(#name))) name

typedef uint8_t u8;
typedef uint16_t u16;
typedef int32_t i32;

// The same as in JavaScript, also for NaN and -0
#define MIN(a, b) __builtin_wasm_min_f64(a, b)
#define MAX(a, b) __builtin_wasm_max_f64(a, b)
#define TO_INT(x) __builtin_wasm_trunc_saturate_s_i32_f64(x)

/* ---- SIMD helpers: f64x2 vectors, because JavaScript calculates with doubles ---- */

#define LOAD(p) wasm_v128_load(p)
#define ADD wasm_f64x2_add
#define SUB wasm_f64x2_sub
#define MUL wasm_f64x2_mul
#define ALL(x) wasm_f64x2_splat(x)
#define UPPER(v) wasm_i32x4_shuffle(v, v, 2, 3, 2, 3)
// Four floats or integers as two pairs of doubles
#define FLOATS_LOW(v) wasm_f64x2_promote_low_f32x4(v)
#define FLOATS_HIGH(v) wasm_f64x2_promote_low_f32x4(UPPER(v))
#define INTS_LOW(v) wasm_f64x2_convert_low_i32x4(v)
#define INTS_HIGH(v) wasm_f64x2_convert_low_i32x4(UPPER(v))
// Two pairs of doubles as four floats
#define TO_FLOATS(a, b) \
  wasm_i32x4_shuffle(wasm_f32x4_demote_f64x2_zero(a), wasm_f32x4_demote_f64x2_zero(b), 0, 1, 4, 5)

static inline i32 sum_of(v128_t v) {
  v = wasm_i32x4_add(v, UPPER(v));
  return wasm_i32x4_extract_lane(v, 0) + wasm_i32x4_extract_lane(v, 1);
}

/* ---- Vision.prep() ---- */

// A sixteenth, rounded like a Uint8ClampedArray does it: to the nearest number, halves to the even one
static inline v128_t sixteenth(v128_t v) {
  const v128_t odd = wasm_v128_and(wasm_u16x8_shr(v, 4), wasm_i16x8_splat(1));
  return wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_add(v, wasm_i16x8_splat(7)), odd), 4);
}

#define BLUR(a, b, c) wasm_i16x8_add(wasm_i16x8_add(a, c), wasm_i16x8_shl(b, 1))

/* rows: 4 * w * h numbers of working memory */
void EXPORT(prep)(const u8 *rgba, u8 *out, u16 *rows, i32 w, i32 h) {
  for (i32 y = 0; y < h; y++) {
    const u8 *in = rgba + y * w * 4;
    u16 *row = rows + y * w * 4;
    const i32 size = w * 4;
    for (i32 i = 0; i < size; i++) {
      // Without neighbors on both sides, or the rest that does not fill a vector
      if (i >= 4 && i + 16 <= size - 4) {
        const v128_t a = LOAD(in + i - 4);
        const v128_t b = LOAD(in + i);
        const v128_t c = LOAD(in + i + 4);
#define HALF(part) BLUR(wasm_u16x8_extend_##part(a), wasm_u16x8_extend_##part(b), wasm_u16x8_extend_##part(c))
        wasm_v128_store(row + i, HALF(low_u8x16));
        wasm_v128_store(row + i + 8, HALF(high_u8x16));
        i += 15;
      } else {
        row[i] = in[i < 4 ? i : i - 4] + 2 * in[i] + in[i < size - 4 ? i + 4 : i];
      }
    }
  }
  for (i32 y = 0; y < h; y++) {
    const u16 *a = rows + (y ? y - 1 : 0) * w * 4;
    const u16 *b = rows + y * w * 4;
    const u16 *c = rows + (y < h - 1 ? y + 1 : y) * w * 4;
    u8 *to = out + y * w * 3;
    i32 x = 0;
    // Four pixels at a time. The store writes 16 bytes for 12, so stop a bit earlier.
    for (; x + 6 <= w; x += 4) {
      const i32 i = x * 4;
      const v128_t low = sixteenth(BLUR(LOAD(a + i), LOAD(b + i), LOAD(c + i)));
      const v128_t high = sixteenth(BLUR(LOAD(a + i + 8), LOAD(b + i + 8), LOAD(c + i + 8)));
      const v128_t v = wasm_u8x16_narrow_i16x8(low, high);
      const v128_t rgb = wasm_i8x16_shuffle(v, v, 0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14, 3, 7, 11, 15);
      wasm_v128_store(to + x * 3, rgb);
    }
    for (; x < w; x++) {
      for (i32 i = 0; i < 3; i++) {
        const i32 sum = a[x * 4 + i] + 2 * b[x * 4 + i] + c[x * 4 + i];
        to[x * 3 + i] = (sum + 7 + ((sum >> 4) & 1)) >> 4;
      }
    }
  }
}

/* ---- saddlePoints() in find.js ---- */

// Kernel 1 4 6 4 1 for two values
static inline v128_t smooth(v128_t a, v128_t b, v128_t c, v128_t d, v128_t e) {
  const v128_t sum = ADD(ADD(ADD(ADD(a, MUL(ALL(4), b)), MUL(ALL(6), c)), MUL(ALL(4), d)), e);
  return MUL(sum, ALL(0.0625));
}

/* Smooths `from` into `to` for n values, step = distance of the neighbors */
static void smooth_row(const float *from, float *to, i32 n, i32 step) {
  i32 i = 0;
  for (; i + 4 <= n; i += 4) {
    const v128_t a = LOAD(from + i - 2 * step);
    const v128_t b = LOAD(from + i - step);
    const v128_t c = LOAD(from + i);
    const v128_t d = LOAD(from + i + step);
    const v128_t e = LOAD(from + i + 2 * step);
#define PART(half) smooth(half(a), half(b), half(c), half(d), half(e))
    wasm_v128_store(to + i, TO_FLOATS(PART(FLOATS_LOW), PART(FLOATS_HIGH)));
#undef PART
  }
  for (; i < n; i++) {
    const float *p = from + i;
    const double sum = (double)p[-2 * step] + 4 * (double)p[-step] + 6 * (double)p[0] + 4 * (double)p[step];
    to[i] = (float)((sum + (double)p[2 * step]) / 16);
  }
}

/* out: 3 floats per point: strength, x, y. Returns the number of points. gray: result, the smoothed image.
   rows, strength: working memory, w * h floats */
i32 EXPORT(saddlePoints)(const u8 *img, float *gray, float *rows, float *strength, float *out, i32 w, i32 h,
                         i32 border, double least) {
  const i32 n = w * h;
  const v128_t zero = wasm_i32x4_splat(0);
  i32 i = 0;
  for (; i + 6 <= n; i += 4) {
    const v128_t v = LOAD(img + i * 3);
#define CHANNEL(a, b, c, d) \
  wasm_i8x16_shuffle(v, zero, a, 16, 16, 16, b, 16, 16, 16, c, 16, 16, 16, d, 16, 16, 16)
    const v128_t red = CHANNEL(0, 3, 6, 9);
    const v128_t green = CHANNEL(1, 4, 7, 10);
    const v128_t blue = CHANNEL(2, 5, 8, 11);
#define PART(half) ADD(ADD(MUL(half(red), ALL(0.35)), MUL(half(green), ALL(0.5))), MUL(half(blue), ALL(0.15)))
    wasm_v128_store(gray + i, TO_FLOATS(PART(INTS_LOW), PART(INTS_HIGH)));
#undef PART
  }
  for (; i < n; i++) {
    gray[i] = (float)(img[i * 3] * 0.35 + img[i * 3 + 1] * 0.5 + img[i * 3 + 2] * 0.15);
  }
  __builtin_memset(rows, 0, n * sizeof(float));
  for (i32 y = 0; y < h; y++) {
    smooth_row(gray + y * w + 2, rows + y * w + 2, w - 4, 1);
  }
  for (i32 y = 2; y < h - 2; y++) {
    smooth_row(rows + y * w, gray + y * w, w, w);
  }

  const i32 d = 3; // distance for the derivatives
  __builtin_memset(strength, 0, n * sizeof(float));
  for (i32 y = border; y < h - border; y++) {
    const float *up = gray + (y - d) * w;
    const float *mid = gray + y * w;
    const float *down = gray + (y + d) * w;
    float *to = strength + y * w;
    i32 x = border;
    for (; x + 4 <= w - border; x += 4) {
      const v128_t center = LOAD(mid + x), left = LOAD(mid + x - d), right = LOAD(mid + x + d);
      const v128_t above = LOAD(up + x), above_left = LOAD(up + x - d), above_right = LOAD(up + x + d);
      const v128_t below = LOAD(down + x), below_left = LOAD(down + x - d), below_right = LOAD(down + x + d);
      v128_t part[2];
#define PART(index, half)                                                   \
  {                                                                         \
    const v128_t c = MUL(ALL(2), half(center));                             \
    const v128_t xx = SUB(ADD(half(right), half(left)), c);                 \
    const v128_t yy = SUB(ADD(half(below), half(above)), c);                \
    const v128_t sum = ADD(half(below_right), half(above_left));            \
    const v128_t rest = SUB(SUB(sum, half(below_left)), half(above_right)); \
    const v128_t xy = MUL(rest, ALL(0.25));                                 \
    part[index] = SUB(MUL(xy, xy), MUL(xx, yy));                            \
  }
      PART(0, FLOATS_LOW)
      PART(1, FLOATS_HIGH)
#undef PART
      wasm_v128_store(to + x, wasm_f32x4_pmax(zero, TO_FLOATS(part[0], part[1])));
    }
    for (; x < w - border; x++) {
      const double c = 2 * (double)mid[x];
      const double xx = (double)mid[x + d] + (double)mid[x - d] - c;
      const double yy = (double)down[x] + (double)up[x] - c;
      const double sum = (double)down[x + d] + (double)up[x - d];
      const double xy = (sum - (double)down[x - d] - (double)up[x + d]) / 4;
      const double s = xy * xy - xx * yy;
      to[x] = s > 0 ? (float)s : 0;
    }
  }

  i32 count = 0;
  for (i32 y = border; y < h - border; y++) {
    for (i32 x = border; x < w - border; x++) {
      const float *s = strength + y * w + x;
      // Most of the image has no strong points: skip four pixels at once
      const v128_t strong = wasm_f32x4_ge(LOAD(s), wasm_f32x4_splat((float)least));
      if (x + 4 <= w - border && !wasm_v128_any_true(strong)) {
        x += 3;
        continue;
      }
      const float v = *s;
      if (v < least) {
        continue;
      }
      for (i32 j = -4; j <= 4; j++) {
        for (i32 i = -4; i <= 4; i++) {
          const float other = s[j * w + i];
          if (other > v || (other == v && (j < 0 || (j == 0 && i < 0)))) {
            goto next;
          }
        }
      }
      out[count * 3] = v;
      out[count * 3 + 1] = (float)x;
      out[count * 3 + 2] = (float)y;
      count++;
    next:;
    }
  }
  return count;
}

/* ---- Aligner in vision.js ---- */

/* The images and lists of an Aligner, filled by kernels.js. Samples: every seventh pixel of the region */
typedef struct {
  i32 w, h;
  i32 n; // size of the region
  const i32 *roi;
  u8 *base;    // the image that the new one is compared with
  u8 *img;     // the new image
  u8 *warped;  // working memory for warp()
  i32 samples; // how many there are
  i32 *pixels; // index in the image of each sample
  u8 *colors;  // its red and green value
  i32 left, right, top, bottom; // rectangle around the samples
  i32 cell;       // size of a cell of the grid for the brightness in pixels
  i32 grid;       // cells per row and column
  double *ratios; // working memory, room for cell_room() numbers per cell
  i32 *counts;    // working memory, one per cell
} Aligner;

static inline i32 cell_room(const Aligner *s) {
  return s->cell * ((s->cell + 2) / 3);
}

/* The free squares show the learned background bg, if it was seen before step k. Then collects the samples.
   base contains the previous image before. */
void EXPORT(alignerStart)(Aligner *s, const u8 *bg, const u16 *since, const u8 *labels, i32 k) {
  for (i32 i = 0; i < s->n; i++) {
    const i32 p = s->roi[i];
    if (since[p] < k && !labels[p]) {
      s->base[p * 3] = bg[p * 3];
      s->base[p * 3 + 1] = bg[p * 3 + 1];
      s->base[p * 3 + 2] = bg[p * 3 + 2];
    }
  }
  s->left = s->w;
  s->right = 0;
  s->top = s->h;
  s->bottom = 0;
  s->samples = 0;
  for (i32 i = 0; i < s->n; i += 7) {
    const i32 p = s->roi[i];
    const i32 x = p % s->w;
    const i32 y = p / s->w;
    s->pixels[s->samples] = p;
    s->colors[s->samples * 2] = s->base[p * 3];
    s->colors[s->samples * 2 + 1] = s->base[p * 3 + 1];
    s->samples++;
    s->left = x < s->left ? x : s->left;
    s->right = x > s->right ? x : s->right;
    s->top = y < s->top ? y : s->top;
    s->bottom = y > s->bottom ? y : s->bottom;
  }
}

/* Infinity if the result is not below `limit` */
double EXPORT(difference)(const Aligner *s, i32 dx, i32 dy, double limit) {
  const i32 w = s->w;
  const i32 h = s->h;
  const i32 count = s->samples;
  const u8 *shifted = s->img + (dy * w + dx) * 3;
  double sum = 0;
  i32 i = 0;
  i32 n = 0;
  if (s->left + dx >= 0 && s->right + dx < w && s->top + dy >= 0 && s->bottom + dy < h) {
    while (i + 8 <= count) {
      // The sum only grows: stop as soon as it is too large
      if (sum / count >= limit) {
        return __builtin_inf();
      }
      const i32 end = i + 512 < count ? i + 512 : count;
      v128_t total = wasm_i32x4_splat(0);
      for (; i + 8 <= end; i += 8) {
        v128_t a = wasm_i32x4_splat(0);
#define SAMPLE(lane) a = wasm_v128_load16_lane(shifted + s->pixels[i + lane] * 3, a, lane);
        SAMPLE(0) SAMPLE(1) SAMPLE(2) SAMPLE(3) SAMPLE(4) SAMPLE(5) SAMPLE(6) SAMPLE(7)
        const v128_t b = LOAD(s->colors + i * 2);
        const v128_t absolute = wasm_v128_or(wasm_u8x16_sub_sat(a, b), wasm_u8x16_sub_sat(b, a));
        const v128_t both = wasm_u16x8_min(wasm_u16x8_extadd_pairwise_u8x16(absolute), wasm_i16x8_splat(60));
        total = wasm_i32x4_add(total, wasm_u32x4_extadd_pairwise_u16x8(both));
      }
      sum += sum_of(total);
    }
    n = i;
  }
  for (; i < count; i++) {
    const i32 x = s->pixels[i] % w + dx;
    const i32 y = s->pixels[i] / w + dy;
    if (x >= 0 && y >= 0 && x < w && y < h) {
      const u8 *p = s->img + (y * w + x) * 3;
      const i32 d = __builtin_abs(s->colors[i * 2] - p[0]) + __builtin_abs(s->colors[i * 2 + 1] - p[1]);
      sum += d < 60 ? d : 60;
      n++;
    }
  }
  return sum / n;
}

// The colors of a pixel as red and green, and as blue and nothing
typedef struct {
  v128_t rg, b;
} Color;

static inline Color color_at(const u8 *p) {
  const v128_t v = wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(p)));
  return (Color){INTS_LOW(v), INTS_HIGH(v)};
}

static inline v128_t mix(v128_t a, v128_t b, double f) {
  return ADD(MUL(a, ALL(1 - f)), MUL(b, ALL(f)));
}

// Stores a color rounded like a Uint8ClampedArray does it
static inline void store_color(u8 *to, v128_t rg, v128_t b) {
  const v128_t low = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(rg));
  const v128_t high = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(b));
  const v128_t v = wasm_i16x8_narrow_i32x4(low, high);
  const v128_t bytes = wasm_u8x16_narrow_i16x8(v, v);
  wasm_v128_store16_lane(to, bytes, 0);
  wasm_v128_store8_lane(to + 2, bytes, 4);
}

void EXPORT(warp)(Aligner *s, const double *H) {
  const i32 w = s->w;
  const double last_x = w - 1.01;
  const double last_y = s->h - 1.01;
  for (i32 i = 0; i < s->n; i++) {
    const i32 p = s->roi[i];
    const double x = p % w;
    const double y = p / w;
    const double d = H[6] * x + H[7] * y + 1;
    const double X = MAX(0, MIN(last_x, (H[0] * x + H[1] * y + H[2]) / d));
    const double Y = MAX(0, MIN(last_y, (H[3] * x + H[4] * y + H[5]) / d));
    const i32 u = TO_INT(X);
    const i32 v = TO_INT(Y);
    const double a = X - u;
    const double b = Y - v;
    const u8 *q = s->img + (v * w + u) * 3;
    const Color c0 = color_at(q), c1 = color_at(q + 3);
    const Color c2 = color_at(q + w * 3), c3 = color_at(q + w * 3 + 3);
    store_color(s->warped + p * 3, mix(mix(c0.rg, c1.rg, a), mix(c2.rg, c3.rg, a), b),
                mix(mix(c0.b, c1.b, a), mix(c2.b, c3.b, a), b));
  }
  __builtin_memcpy(s->img, s->warped, w * s->h * 3);
}

/* medianOf() in vision.js */
static double median_of(double *list, i32 n) {
  const i32 middle = n >> 1;
  i32 low = 0;
  i32 high = n - 1;
  while (low < high) {
    const double pivot = list[(low + high) >> 1];
    i32 i = low;
    i32 j = high;
    while (i <= j) {
      while (list[i] < pivot) {
        i++;
      }
      while (list[j] > pivot) {
        j--;
      }
      if (i <= j) {
        const double value = list[i];
        list[i++] = list[j];
        list[j--] = value;
      }
    }
    if (middle <= j) {
      high = j;
    } else if (middle >= i) {
      low = i;
    } else {
      break;
    }
  }
  return list[middle];
}

/* out: for each cell the median of the ratios or NaN, then those of the three colors */
void EXPORT(light)(const Aligner *s, i32 dx, i32 dy, double *out) {
  const i32 w = s->w;
  const i32 h = s->h;
  const i32 room = cell_room(s);
  const i32 cells = s->grid * s->grid;
  for (i32 j = 0; j < cells; j++) {
    s->counts[j] = 0;
  }
  for (i32 i = 0; i < s->n; i += 3) {
    const i32 p = s->roi[i];
    const i32 px = p % w;
    const i32 py = p / w;
    const i32 x = px + dx;
    const i32 y = py + dy;
    if (x < 0 || y < 0 || x >= w || y >= h) {
      continue;
    }
    const u8 *a = s->base + p * 3;
    const u8 *b = s->img + (y * w + x) * 3;
    const i32 u = a[0] + a[1] + a[2];
    const i32 v = b[0] + b[1] + b[2];
    if (u > 60 && v > 10 && u < 740 && v < 750) {
      const i32 j = py / s->cell * s->grid + px / s->cell;
      s->ratios[j * room + s->counts[j]++] = (double)v / u;
    }
  }
  for (i32 j = 0; j < cells; j++) {
    out[j] = s->counts[j] > 25 ? median_of(s->ratios + j * room, s->counts[j]) : __builtin_nan("");
  }

  const i32 most = (s->n + 8) / 9;
  double *casts = s->ratios; // not needed any more
  i32 count = 0;
  for (i32 i = 0; i < s->n; i += 9) {
    const i32 p = s->roi[i];
    const i32 x = p % w + dx;
    const i32 y = p / w + dy;
    if (x < 0 || y < 0 || x >= w || y >= h) {
      continue;
    }
    const u8 *a = s->base + p * 3;
    const u8 *b = s->img + (y * w + x) * 3;
    const i32 u = a[0] + a[1] + a[2];
    const i32 v = b[0] + b[1] + b[2];
    if (u > 120 && v > 60 && u < 700 && v < 720) {
      for (i32 c = 0; c < 3; c++) {
        casts[c * most + count] = (b[c] + 1.0) / v * u / (a[c] + 1.0);
      }
      count++;
    }
  }
  for (i32 c = 0; c < 3; c++) {
    out[cells + c] = count > 200 ? median_of(casts + c * most, count) : __builtin_nan("");
  }
}

// Math.exp of the browser: both versions need exactly the same function
__attribute__((import_module("math"), import_name("exp"))) double js_exp(double x);

/* across: gains of the rows of cells for every x. above, part: for every y the row of cells above, and the
   part of the one below it */
void EXPORT(apply)(const Aligner *s, u8 *out, i32 dx, i32 dy, const double *across, const i32 *above,
                   const double *part, double red, double green, double blue) {
  const i32 w = s->w;
  const i32 h = s->h;
  __builtin_memset(out, 0, w * h * 3);
  const v128_t rg = wasm_f64x2_make(red, green);
  const v128_t b = wasm_f64x2_make(blue, 0);
  for (i32 i = 0; i < s->n; i++) {
    const i32 p = s->roi[i];
    const i32 px = p % w;
    const i32 py = p / w;
    const i32 x = px + dx < 0 ? 0 : px + dx > w - 1 ? w - 1 : px + dx;
    const i32 y = py + dy < 0 ? 0 : py + dy > h - 1 ? h - 1 : py + dy;
    const double *row = across + above[py] * w + px;
    const v128_t gain = ALL(js_exp(-(row[0] * (1 - part[py]) + row[w] * part[py])));
    const Color c = color_at(s->img + (y * w + x) * 3);
    store_color(out + p * 3, MUL(MUL(c.rg, gain), rg), MUL(MUL(c.b, gain), b));
  }
}

/* ---- Outlines of the pieces: PolygonRows, Vision.ringHull() and Vision.pieceOutline() ---- */

#define RINGS 5
#define RING 12 // points per ring

/* A camera pose from Vision.geometry() and the model of the pieces, filled by JavaScript */
typedef struct {
  double m[12]; // three rows with the directions of the axes X, Y, Z and the origin in the camera system
  double F, cx, cy;
  double ring_z[RINGS]; // fraction of the height of a piece
  double ring_x[RINGS * RING], ring_y[RINGS * RING]; // offsets of the points from the center in squares
} Model;

typedef struct {
  double x, y;
} Point;

static inline Point project(const Model *s, double X, double Y, double Z) {
  const double *m = s->m;
  const double d = m[8] * X + m[9] * Y + m[10] * Z + m[11];
  return (Point){
      s->cx + (s->F * (m[0] * X + m[1] * Y + m[2] * Z + m[3])) / d,
      s->cy + (s->F * (m[4] * X + m[5] * Y + m[6] * Z + m[7])) / d,
  };
}

#define MAX_HEIGHT 4096 // of an image, cam.js makes them much smaller

static struct {
  i32 w, h;
  i32 top, bottom; // rows of the closed polygon
  i32 y0, y1;      // rows of the polygon that is not closed yet
  i32 first[MAX_HEIGHT], last[MAX_HEIGHT];
  double left[MAX_HEIGHT], right[MAX_HEIGHT];
} rows;

static void start_rows(i32 w, i32 h) {
  rows.w = w;
  rows.h = h;
  rows.y0 = h;
  rows.y1 = -1;
  for (i32 y = 0; y < h; y++) {
    rows.left[y] = __builtin_inf();
    rows.right[y] = -__builtin_inf();
  }
}

static void edge(Point a, Point b) {
  const i32 y0 = TO_INT(MAX(0, __builtin_ceil(MIN(a.y, b.y))));
  const i32 y1 = TO_INT(MIN(rows.h, __builtin_ceil(MAX(a.y, b.y)))) - 1;
  if (y0 > y1) {
    return;
  }
  for (i32 y = y0; y <= y1; y++) {
    const double x = a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y);
    rows.left[y] = x < rows.left[y] ? x : rows.left[y];
    rows.right[y] = x > rows.right[y] ? x : rows.right[y];
  }
  rows.y0 = y0 < rows.y0 ? y0 : rows.y0;
  rows.y1 = y1 > rows.y1 ? y1 : rows.y1;
}

static void close_rows(void) {
  for (i32 y = rows.y0; y <= rows.y1; y++) {
    rows.first[y] = y * rows.w + TO_INT(MIN(rows.w, MAX(0, __builtin_ceil(rows.left[y]))));
    rows.last[y] = y * rows.w + TO_INT(MAX(-1, MIN(rows.w - 1, __builtin_floor(rows.right[y]))));
    rows.left[y] = __builtin_inf();
    rows.right[y] = -__builtin_inf();
  }
  rows.top = rows.y0;
  rows.bottom = rows.y1;
  rows.y0 = rows.h;
  rows.y1 = -1;
}

// Order of the points of two neighboring rings from left to right, kept because the next piece is similar
static u8 ring_order[RINGS - 1][2 * RING];

/* Convex hull around two neighboring rings (2 * RING points) */
static void ring_hull(const Point *points, u8 *order) {
  if (order[0] == order[1]) { // the first time
    for (i32 i = 0; i < 2 * RING; i++) {
      order[i] = i;
    }
  }
  for (i32 i = 1; i < 2 * RING; i++) {
    const u8 index = order[i];
    const Point p = points[index];
    i32 j = i - 1;
    for (; j >= 0; j--) {
      const Point q = points[order[j]];
      if (!(q.x > p.x || (q.x == p.x && q.y > p.y))) {
        break;
      }
      order[j + 1] = order[j];
    }
    order[j + 1] = index;
  }
  for (i32 half = 0; half < 2; half++) {
    Point chain[2 * RING];
    i32 n = 0;
    for (i32 i = 0; i < 2 * RING; i++) {
      const Point p = points[order[half ? 2 * RING - 1 - i : i]];
      while (n > 1) {
        const Point a = chain[n - 2];
        const Point b = chain[n - 1];
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) {
          break;
        }
        n--;
      }
      chain[n++] = p;
    }
    for (i32 i = 1; i < n; i++) {
      edge(chain[i - 1], chain[i]);
    }
  }
  close_rows();
}

/* Image points of the rings of a piece that stands at (x, y) on the board */
static void ring_points(const Model *model, double x, double y, double height, Point *points) {
  for (i32 i = 0; i < RINGS * RING; i++) {
    const double z = model->ring_z[i / RING] * height;
    points[i] = project(model, x + model->ring_x[i], y + model->ring_y[i], z);
  }
}

/* Runs PART for every hull `ring` of a piece, with its pixels in `rows` */
#define PIECE_OUTLINE(model, x, y, height, PART)         \
  {                                                      \
    Point points[RINGS * RING];                          \
    ring_points(model, x, y, height, points);            \
    for (i32 ring = 0; ring + 1 < RINGS; ring++) {       \
      ring_hull(points + ring * RING, ring_order[ring]); \
      PART                                               \
    }                                                    \
  }

/* Runs BODY for every pixel p in `rows` */
#define EACH_PIXEL(p, BODY)                                  \
  for (i32 row = rows.top; row <= rows.bottom; row++) {      \
    const i32 end = rows.last[row];                          \
    for (i32 p = rows.first[row]; p <= end; p++) {           \
      BODY                                                   \
    }                                                        \
  }

// Adds the upper four numbers to the lower four
static inline v128_t join(v128_t v) {
  return wasm_i32x4_add(wasm_u32x4_extend_low_u16x8(v), wasm_u32x4_extend_high_u16x8(v));
}

/* Adds the number of pixels, the sums of red, green and blue, and the sums of their squares to `sums` */
static void add_colors(const u8 *p, i32 n, double *sums) {
  const v128_t zero = wasm_i32x4_splat(0);
  v128_t total = zero;
  v128_t squares = zero;
  for (i32 i = n; i > 0; i -= 4, p += 12) {
    v128_t v = LOAD(p);
    // Red, green, blue, 0 of four pixels. At the end only of those that still belong to the area
    v = wasm_i8x16_shuffle(v, zero, 0, 1, 2, 16, 3, 4, 5, 16, 6, 7, 8, 16, 9, 10, 11, 16);
    if (i < 4) {
      const v128_t lanes = wasm_i32x4_make(0, 1, 2, 3);
      v = wasm_v128_and(v, wasm_i32x4_lt(lanes, wasm_i32x4_splat(i)));
    }
    const v128_t low = wasm_u16x8_extend_low_u8x16(v);
    const v128_t high = wasm_u16x8_extend_high_u8x16(v);
    total = wasm_i32x4_add(total, join(wasm_i16x8_add(low, high)));
    squares = wasm_i32x4_add(squares, join(wasm_i16x8_mul(low, low)));
    squares = wasm_i32x4_add(squares, join(wasm_i16x8_mul(high, high)));
  }
  sums[0] += n;
  sums[1] += wasm_i32x4_extract_lane(total, 0);
  sums[2] += wasm_i32x4_extract_lane(total, 1);
  sums[3] += wasm_i32x4_extract_lane(total, 2);
  sums[4] += wasm_i32x4_extract_lane(squares, 0);
  sums[5] += wasm_i32x4_extract_lane(squares, 1);
  sums[6] += wasm_i32x4_extract_lane(squares, 2);
}

/* Vision.poseStats(): sums of the colors per class.
   squares, kinds, heights: the n pieces from far to near, with their class and height
   king: height of a king, classes: working memory, one byte per pixel
   sums: result, for each class 0..5 the number of pixels, the sums of red, green, blue and their squares */
void EXPORT(poseStats)(const Model *model, const i32 *squares, const i32 *kinds, const double *heights, i32 n,
                       double king, const u8 *img, u8 *classes, double *sums, i32 w, i32 h) {
  start_rows(w, h);
  __builtin_memset(classes, 0, w * h);
  for (i32 s = 0; s < 64; s++) {
    const i32 x = s % 8;
    const i32 y = s / 8;
    const Point a = project(model, x, y, 0);
    const Point b = project(model, x + 1, y, 0);
    const Point c = project(model, x + 1, y + 1, 0);
    const Point d = project(model, x, y + 1, 0);
    edge(a, b);
    edge(b, c);
    edge(c, d);
    edge(d, a);
    close_rows();
    EACH_PIXEL(p, { classes[p] = (x + y) % 2 ? 1 : 2; })
  }
  for (i32 s = 0; s < 64; s++) {
    PIECE_OUTLINE(model, s % 8 + 0.5, s / 8 + 0.5, king, EACH_PIXEL(p, {
      classes[p] = classes[p] ? classes[p] : 5; // outside the board, but a piece can be visible here
    }))
  }
  for (i32 i = 0; i < n; i++) {
    PIECE_OUTLINE(model, squares[i] % 8 + 0.5, squares[i] / 8 + 0.5, heights[i], EACH_PIXEL(p, {
      classes[p] = classes[p] ? kinds[i] : 0;
    }))
  }

  // Neighboring pixels mostly have the same class
  for (i32 i = 0; i < 6 * 7; i++) {
    sums[i] = 0;
  }
  for (i32 y = 0; y < h; y++) {
    const i32 end = (y + 1) * w;
    for (i32 p = y * w; p < end;) {
      const u8 k = classes[p];
      const i32 start = p;
      if (!k) {
        // Skip the area around the board quickly
        while (p + 16 <= end && !wasm_v128_any_true(LOAD(classes + p))) {
          p += 16;
        }
        while (p < end && !classes[p]) {
          p++;
        }
        continue;
      }
      const v128_t same = wasm_i8x16_splat(k);
      while (p + 16 <= end && wasm_i8x16_all_true(wasm_i8x16_eq(LOAD(classes + p), same))) {
        p += 16;
      }
      while (p < end && classes[p] == k) {
        p++;
      }
      add_colors(img + start * 3, p - start, sums + k * 7);
    }
  }
}
