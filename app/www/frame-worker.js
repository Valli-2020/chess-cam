/* Web worker that prepares camera images: scaling, reading the pixels and smoothing would otherwise block the
   camera page several times per second. It is separate from vision-worker.js, which can be busy for seconds.
   Request: { id, bitmap, from: [x, y, width, height] visible part of the bitmap, w, h: size of the result },
   answer: { id, img } with an image as vision.js expects it, or { id, err: <text> }. */
importScripts('vision.js');

const tools = new Map(); // canvas context and Vision by image size

function toolsFor(w, h) {
  const key = w + 'x' + h;
  if (!tools.has(key)) {
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    tools.set(key, { ctx, vision: new Vision(w, h) });
  }
  return tools.get(key);
}

onmessage = (e) => {
  const { id, bitmap, from, w, h } = e.data;
  try {
    const { ctx, vision } = toolsFor(w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(bitmap, ...from, 0, 0, w, h);
    const img = vision.prep(ctx.getImageData(0, 0, w, h).data);
    postMessage({ id, img }, [img.buffer]);
  } catch (x) {
    postMessage({ id, err: String((x && x.stack) || x) });
  } finally {
    bitmap.close();
  }
};
