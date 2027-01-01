/* Web worker that prepares camera images: scaling, reading the pixels, smoothing and JPEG compression would
   otherwise block the camera page several times per second. It is separate from vision-worker.js, which can be
   busy for seconds. The camera page runs it twice, for the recognition and for the live view.
   Request: { id, bitmap, from: [x, y, width, height] visible part of the bitmap, w, h: size of the result }
     Answer: { id, ok } with an image as vision.js expects it, or { id, err: <text> }.
   Live view: the same with quality (0..1), and optionally outline: { pixels: indices in an image that is `width`
   pixels wide, width }, or null to remove it. It stays until it is changed.
     Answer: { id, ok } with the JPEG file as a Blob. */
importScripts('kernels.wasm.js', 'kernels.js', 'vision.js');

const tools = new Map(); // canvas context and Vision by image size
let liveCtx = null;
let outline = null;
let outlineLayer = null; // canvas with the painted outline, because painting every pixel again is slow

function toolsFor(w, h) {
  const key = w + 'x' + h;
  if (!tools.has(key)) {
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    tools.set(key, { ctx, vision: new Vision(w, h) });
  }
  return tools.get(key);
}

function analysisImage({ bitmap, from, w, h }) {
  const { ctx, vision } = toolsFor(w, h);
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(bitmap, ...from, 0, 0, w, h);
  return vision.prep(ctx.getImageData(0, 0, w, h).data);
}

function paintOutline(w, h) {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const scale = w / outline.width;
  ctx.fillStyle = '#4dfaff';
  for (const p of outline.pixels) {
    ctx.fillRect((p % outline.width) * scale, ((p / outline.width) | 0) * scale, 1.7, 1.7);
  }
  return canvas;
}

function liveImage(m) {
  const { bitmap, from, w, h } = m;
  if (!liveCtx || liveCtx.canvas.width !== w || liveCtx.canvas.height !== h) {
    liveCtx = new OffscreenCanvas(w, h).getContext('2d');
    outlineLayer = null;
  }
  if (m.outline !== undefined) {
    outline = m.outline;
    outlineLayer = null;
  }
  liveCtx.clearRect(0, 0, w, h);
  liveCtx.drawImage(bitmap, ...from, 0, 0, w, h);
  if (outline) {
    outlineLayer = outlineLayer || paintOutline(w, h);
    liveCtx.drawImage(outlineLayer, 0, 0);
  }
  return liveCtx.canvas.convertToBlob({ type: 'image/jpeg', quality: m.quality });
}

onmessage = async (e) => {
  const m = e.data;
  try {
    const ok = m.quality ? await liveImage(m) : analysisImage(m);
    postMessage({ id: m.id, ok }, ok.buffer ? [ok.buffer] : []);
  } catch (x) {
    postMessage({ id: m.id, err: String((x && x.stack) || x) });
  } finally {
    m.bitmap.close();
  }
};
