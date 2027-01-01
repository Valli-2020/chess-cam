/* Remote control for the camera, shown on the second device: live view, zoom, board corners, brightness
   and focus.
   Coordinates: corners and views refer to the whole camera image at 1× zoom, from 0 to 1 on both axes.
   A view {z, cx, cy} shows the part of that image centered on (cx, cy) with a size of 1/z. */

/* opts: send(msg), key (access key), peers() -> number of connected camera phones, onclose() */
function Remote(opts) {
  const el = document.createElement('div');
  el.className = 'rm';
  el.hidden = true;
  el.innerHTML = `
    <header><b></b><button data-a="close" aria-label="Close">✕</button></header>
    <div class="rm-stage">
      <canvas></canvas>
      <p class="rm-wait">Waiting for the camera image…</p>
    </div>
    <div class="rm-pan">
      <div class="rm-zoom" role="group" aria-label="Zoom"></div>
      <p class="rm-txt" aria-live="polite"></p>
      <div class="rm-btns"></div>
      <div class="rm-set">
        <label data-k="ev">
          Brightness
          <input type="range" aria-label="Brightness">
          <button data-a="ae">Auto</button>
        </label>
        <label data-k="fd">
          Focus
          <input type="range" aria-label="Focus">
          <button data-a="af">Auto</button>
        </label>
        <button data-a="lens">Switch lens</button>
      </div>
    </div>`;
  document.body.append(el);
  const query = (selector) => el.querySelector(selector);
  const canvas = query('canvas');
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(3, devicePixelRatio || 1);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  let state = null; // latest state message from the camera phone
  let cam = null; // its camera part: mode, corners, sliders, ...
  let frame = null; // latest camera image as ImageBitmap
  let frameView = null; // view that image was taken with
  let aspect = 0.75; // width / height of the camera image
  let localView = null; // view chosen here that the camera phone has not caught up with yet
  let corners = null; // corners shown here, may be ahead of the camera phone while dragging
  let dragIndex = null; // corner being dragged
  let loopId = 0; // increased to stop the running frame loop
  let viewTimer = 0; // tells the camera phone regularly that somebody is watching
  let frameSeq = 0; // number of the latest image, so the server only sends newer ones
  let lastViewChange = 0; // time of the last zoom or pan done here

  const currentView = () => localView || frameView || { z: 1, cx: 0.5, cy: 0.5 };
  // Camera image coordinates (0..1) to canvas pixels and back
  const toCanvas = (p, view = currentView()) => [
    ((p[0] - view.cx) * view.z + 0.5) * canvas.width,
    ((p[1] - view.cy) * view.z + 0.5) * canvas.height,
  ];
  const toImage = (x, y, view = currentView()) => [
    (x / canvas.width - 0.5) / view.z + view.cx,
    (y / canvas.height - 0.5) / view.z + view.cy,
  ];
  const inAlignMode = () => cam && cam.mode === 'align';

  /* ---------- Zoom and pan ---------- */

  /* Keeps a view inside the camera image. Below 1× a wide lens sees more than the image at 1×, so the
     allowed area grows with it. Changes and returns `view`. */
  function clampView(view) {
    const minZoom = (cam && cam.zmin) || 1;
    view.z = Math.max(minZoom, Math.min(4, view.z));
    const halfImage = 0.5 / Math.min(1, view.z < 1 ? minZoom : 1);
    const halfView = 0.5 / view.z;
    for (const axis of ['cx', 'cy']) {
      view[axis] = Math.max(0.5 - halfImage + halfView, Math.min(0.5 + halfImage - halfView, view[axis]));
    }
    return view;
  }

  /* View with the given zoom in which the image point `anchor` lies at canvas pixel `pixel` */
  function viewAround(zoom, view, anchor, pixel) {
    const { z } = clampView({ z: zoom, cx: view.cx, cy: view.cy });
    return clampView({
      z,
      cx: anchor[0] - (pixel[0] / canvas.width - 0.5) / z,
      cy: anchor[1] - (pixel[1] / canvas.height - 0.5) / z,
    });
  }

  let zoomSentAt = 0;
  let zoomTimer = 0;

  /* Sends the local view to the camera phone, at most every 140 ms unless `immediately` is set */
  function sendView(immediately) {
    const send = () => {
      zoomSentAt = Date.now();
      opts.send({ t: 'zoom', ...localView });
    };
    clearTimeout(zoomTimer);
    if (immediately || Date.now() - zoomSentAt > 140) {
      send();
    } else {
      zoomTimer = setTimeout(send, 140);
    }
    lastViewChange = Date.now();
  }

  /* ---------- Drawing ---------- */

  // For the lines on the board. In its plane neither the size of the image nor the focal length matters.
  const boardPlane = new Vision(1, 1);
  let drawRequest = 0;

  /* Draws with the next refresh of the screen. Two fingers, a new image and a state message can all ask for it
     before that. */
  function drawSoon() {
    if (!drawRequest) {
      drawRequest = requestAnimationFrame(draw);
    }
  }

  /* Canvas pixels of the top left and bottom right corner of the latest camera image */
  function frameBounds() {
    const half = 0.5 / frameView.z;
    return [
      toCanvas([frameView.cx - half, frameView.cy - half]),
      toCanvas([frameView.cx + half, frameView.cy + half]),
    ];
  }

  function draw() {
    cancelAnimationFrame(drawRequest);
    drawRequest = 0;
    if (el.hidden) {
      return;
    }
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (frame && frameView) {
      const [a, b] = frameBounds();
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(frame, a[0], a[1], b[0] - a[0], b[1] - a[1]);
    }
    if (!inAlignMode() || !corners) {
      return;
    }
    const points = corners.map((p) => toCanvas(p));
    ctx.strokeStyle = '#ffd23f';
    drawGrid(points);
    drawHandles(points);
    if (dragIndex != null && frame) {
      drawMagnifier(points[dragIndex]);
    }
  }

  /* Lines between the 64 squares, in the perspective given by the four corners */
  function drawGrid(points) {
    ctx.lineWidth = 1.2 * dpr;
    const geometry = boardPlane.geometry(Vision.sortCorners(points), 0, 0.8, 1);
    if (!geometry) {
      return;
    }
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      ctx.moveTo(...geometry.P(i, 0, 0));
      ctx.lineTo(...geometry.P(i, 8, 0));
      ctx.moveTo(...geometry.P(0, i, 0));
      ctx.lineTo(...geometry.P(8, i, 0));
    }
    ctx.stroke();
  }

  function drawHandles(points) {
    for (const p of points) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], 11 * dpr, 0, 7);
      ctx.fillStyle = '#0008';
      ctx.fill();
      ctx.lineWidth = 3 * dpr;
      ctx.stroke();
    }
  }

  /* Round 3× magnifier with crosshairs for the dragged corner, which is hidden under the finger. It sits
     at the top, on the side away from the corner. */
  function drawMagnifier(p) {
    const radius = 62 * dpr;
    const x = p[0] < canvas.width / 2 ? canvas.width - radius - 8 * dpr : radius + 8 * dpr;
    const y = radius + 8 * dpr;
    const scale = 3;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 7);
    ctx.clip();
    ctx.fillStyle = '#000';
    ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
    const [a, b] = frameBounds();
    ctx.drawImage(
      frame,
      x + (a[0] - p[0]) * scale,
      y + (a[1] - p[1]) * scale,
      (b[0] - a[0]) * scale,
      (b[1] - a[1]) * scale,
    );
    ctx.restore();
    ctx.lineWidth = 2.5 * dpr;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 7);
    ctx.stroke();
    ctx.lineWidth = 1.3 * dpr;
    const arm = 14 * dpr;
    ctx.beginPath();
    ctx.moveTo(x - arm, y);
    ctx.lineTo(x + arm, y);
    ctx.moveTo(x, y - arm);
    ctx.lineTo(x, y + arm);
    ctx.stroke();
  }

  /* Fits the canvas into the stage, keeping the aspect ratio of the camera image */
  function resize() {
    const stage = query('.rm-stage').getBoundingClientRect();
    if (!stage.width) {
      return;
    }
    const width = Math.min(stage.width, stage.height * aspect);
    canvas.style.width = width + 'px';
    canvas.style.height = width / aspect + 'px';
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round((width / aspect) * dpr);
    draw();
  }
  addEventListener('resize', resize);
  new ResizeObserver(resize).observe(query('.rm-stage'));

  /* ---------- Live view ---------- */

  function showFrame(bitmap, view) {
    if (frame && frame.close) {
      frame.close();
    }
    frame = bitmap;
    frameView = { z: view[0], cx: view[1], cy: view[2] };
    if (Math.abs(bitmap.width / bitmap.height - aspect) > 0.01) {
      aspect = bitmap.width / bitmap.height;
      resize();
    }
    query('.rm-wait').hidden = true;
    // The camera phone has had time to apply the zoom chosen here, so follow its view again
    if (localView && !pointers.size && Date.now() - lastViewChange > 900) {
      localView = null;
    }
    drawSoon();
  }

  /* Fetches camera images until the panel is closed. The server holds each request until there is a new
     image (or answers 204). */
  async function runFrameLoop(id) {
    while (id === loopId && !el.hidden) {
      try {
        const response = await fetch(
          '/api/frame?role=clock&k=' + encodeURIComponent(opts.key) + '&n=' + frameSeq,
        );
        if (response.status === 200) {
          frameSeq = +response.headers.get('X-Seq');
          const view = response.headers.get('X-View').split(',').map(Number);
          showFrame(await createImageBitmap(await response.blob()), view);
        } else if (response.status !== 204) {
          await sleep(700);
        }
      } catch (e) {
        await sleep(700);
      }
    }
  }

  /* ---------- Touch and mouse ---------- */

  const pointers = new Map(); // pointer id -> canvas position
  /* Current gesture. Dragging a corner: {offset}, distance from the finger to the corner.
     Zoom and pan: {view, points, panning, moved}, with the view and pointer positions at the start. */
  let gesture = null;
  const pointerPosition = (e) => {
    const box = canvas.getBoundingClientRect();
    return [
      ((e.clientX - box.left) * canvas.width) / box.width,
      ((e.clientY - box.top) * canvas.height) / box.height,
    ];
  };
  const startViewGesture = () => ({
    view: { ...currentView() },
    points: [...pointers.values()].map((p) => p.slice()),
  });

  /* Index of the corner within reach of a finger, -1 if there is none */
  function cornerAt(position) {
    let best = -1;
    let bestDistance = 34 * dpr;
    corners.forEach((corner, i) => {
      const p = toCanvas(corner);
      const distance = Math.hypot(p[0] - position[0], p[1] - position[1]);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    });
    return best;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!inAlignMode() && !(cam && cam.mode === 'check')) {
      return;
    }
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (error) {}
    const position = pointerPosition(e);
    pointers.set(e.pointerId, position);
    dragIndex = null;
    if (pointers.size === 1 && inAlignMode() && corners) {
      const index = cornerAt(position);
      if (index >= 0) {
        dragIndex = index;
        const p = toCanvas(corners[index]);
        gesture = { offset: [p[0] - position[0], p[1] - position[1]] };
        drawSoon();
        return;
      }
    }
    gesture = startViewGesture();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) {
      return;
    }
    const position = pointerPosition(e);
    pointers.set(e.pointerId, position);
    if (dragIndex != null) {
      corners[dragIndex] = toImage(position[0] + gesture.offset[0], position[1] + gesture.offset[1]);
      drawSoon();
      return;
    }
    if (!gesture || !gesture.view) {
      return;
    }
    const now = [...pointers.values()];
    const { view: startView, points: start } = gesture;
    if (now.length >= 2 && start.length >= 2) {
      // Pinch: the point between the fingers stays between the fingers
      const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const zoom = (startView.z * distance(now[0], now[1])) / Math.max(1, distance(start[0], start[1]));
      const anchor = toImage(...middle(start[0], start[1]), startView);
      localView = viewAround(zoom, startView, anchor, middle(now[0], now[1]));
    } else {
      const dx = (position[0] - start[0][0]) / canvas.width / startView.z;
      const dy = (position[1] - start[0][1]) / canvas.height / startView.z;
      // Ignore the small movements of a tap
      if (!gesture.panning && Math.hypot(position[0] - start[0][0], position[1] - start[0][1]) < 8 * dpr) {
        return;
      }
      gesture.panning = true;
      localView = clampView({ z: startView.z, cx: startView.cx - dx, cy: startView.cy - dy });
    }
    gesture.moved = true;
    sendView();
    drawSoon();
    updateZoomButtons();
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!cam || (cam.mode !== 'align' && cam.mode !== 'check')) {
        return;
      }
      e.preventDefault();
      const position = pointerPosition(e);
      const view = currentView();
      const anchor = toImage(position[0], position[1], view);
      localView = viewAround(view.z * Math.exp(-e.deltaY * 0.0015), view, anchor, position);
      sendView();
      drawSoon();
      updateZoomButtons();
    },
    { passive: false },
  );

  const endPointer = (e) => {
    if (!pointers.delete(e.pointerId)) {
      return;
    }
    if (dragIndex != null) {
      dragIndex = null;
      opts.send({ t: 'corners', c: corners });
      drawSoon();
    } else if (gesture && gesture.moved) {
      sendView(true);
    }
    // One finger may stay down after a pinch and go on panning
    gesture = pointers.size ? startViewGesture() : null;
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  /* ---------- Controls ---------- */

  function updateZoomButtons() {
    const box = query('.rm-zoom');
    const minZoom = (cam && cam.zmin) || 1;
    const levels = (minZoom < 1 ? [minZoom] : []).concat([1, 1.5, 2, 3]);
    const { z } = currentView();
    const levelKey = levels.join();
    box.hidden = !cam || (cam.mode !== 'align' && cam.mode !== 'check');
    if (box.dataset.k !== levelKey) {
      box.dataset.k = levelKey;
      box.innerHTML =
        levels.map((level) => `<button data-z="${level}">${Math.round(level * 10) / 10}×</button>`).join('') +
        '<span></span>';
    }
    box
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', Math.abs(b.dataset.z - z) < 0.04));
    box.querySelector('span').textContent = z.toFixed(1) + '×';
  }

  /* What to show for the current camera mode: title, text, tone ('', 'ok' or 'warn') and buttons as
     [action, label, is primary]. The actions are messages to the camera phone, except 'close'. */
  function describe() {
    const mode = cam && cam.mode;
    const inGame = state && state.on && !state.result;
    const title = 'Camera';
    if (!cam || opts.peers() < 1) {
      return {
        title,
        text: 'No connection to the camera phone. Is the app open there?',
        tone: '',
        buttons: [],
      };
    }
    switch (mode) {
      case 'err':
        return { title, text: cam.err, tone: 'warn', buttons: [['restart', 'Try again', 1]] };
      case 'start':
        return { title, text: 'The camera is starting…', tone: '', buttons: [] };
      case 'busy':
        return { title, text: 'Working on it…', tone: '', buttons: [] };
      case 'align':
        return describeAlign(inGame);
      case 'check':
        return describeCheck(inGame);
      case 'empty':
        return {
          title: 'Capture the empty board',
          text:
            cam.err ||
            "Take all pieces off the board. Don't move the phone or the board, and keep your hands out of the picture.",
          tone: cam.err ? 'warn' : '',
          buttons: [['shoot', 'Capture', 1], ['accept', 'Skip'], ...(cam.err ? [['find', 'Realign']] : [])],
        };
      case 'refill':
        return {
          title: 'Put the pieces back',
          text: inGame
            ? 'Put the pieces back where they were in the game, then you can go on.'
            : 'Set up the starting position again. The blue outlines show you where.',
          tone: '',
          buttons: [['accept', inGame ? 'Keep playing' : 'Go to clock', 1]],
        };
      case 'run':
        return {
          title: 'Live view',
          text: 'The blue outlines should sit on the pieces.',
          tone: '',
          buttons: [
            ['close', 'Back to clock', 1],
            ['edit', 'Realign'],
          ],
        };
      default:
        return { title, text: '', tone: '', buttons: [] };
    }
  }

  /* The camera phone looks for the board, or the corners are set by hand */
  function describeAlign(inGame) {
    const searching = cam.auto === 'search';
    const buttons = [];
    if (cam.corners) {
      buttons.push(['apply', 'Apply', 1]);
    }
    if (!searching) {
      buttons.push(['find', 'Find the board']);
    } else if (!cam.corners) {
      buttons.push(['hand', 'Set corners by hand']);
    }
    return {
      title: 'Align the camera',
      text:
        cam.err ||
        (searching && !cam.corners
          ? 'Looking for the board… It must be fully in the picture, ' +
            (inGame ? 'with the pieces as in the game.' : 'with the pieces in the starting position.')
          : (searching ? 'Still looking. You can also help: ' : '') +
            'Drag the yellow dots to the corners of the 64 squares, not to the wooden border. Zoom with two fingers or the mouse wheel.'),
      tone: cam.err ? 'warn' : '',
      buttons,
    };
  }

  /* The board was found: is the position right, and is the viewing angle (degrees above the board) good? */
  function describeCheck(inGame) {
    const { info } = cam;
    const angle = Math.round(info.elev);
    const buttons = [
      ['accept', inGame ? 'Keep playing' : 'Go to clock', 1],
      ['edit', 'Edit corners'],
    ];
    if (info.ok && !inGame) {
      buttons.push(['empty', 'More precise: capture the empty board']);
    }
    const title = 'Do the blue outlines fit?';
    if (!info.ok) {
      return {
        title,
        text: info.empty
          ? 'The board looks empty. Set up the pieces, then it goes on by itself.'
          : inGame
            ? "This doesn't match the position in the game. Check the pieces or the corners."
            : "This doesn't look like the starting position.",
        tone: 'warn',
        buttons,
      };
    }
    const verdict =
      angle < 35
        ? ': too flat. Put the camera phone higher.'
        : angle < 45
          ? ': borderline. Steeper would be safer.'
          : ': good.';
    const contrastHint =
      info.contrast < 8 && !inGame
        ? ' Dark pieces and dark squares look almost the same. A picture of the empty board makes this more reliable.'
        : '';
    return {
      title,
      text: 'Viewing angle ' + angle + '°' + verdict + contrastHint,
      tone: angle >= 45 ? 'ok' : 'warn',
      buttons,
    };
  }

  let shownButtons = ''; // buttons on screen; they are only rebuilt on a change, or taps would get lost
  function ui() {
    if (el.hidden) {
      return;
    }
    const { title, text, tone, buttons } = describe();
    // While the camera starts or calculates for a moment, the controls stay where they are but cannot be used.
    // Otherwise the picture would jump to another size and back.
    const waiting = !!cam && (cam.mode === 'start' || cam.mode === 'busy') && shownButtons !== '';
    const message = query('.rm-txt');
    message.style.minHeight = waiting ? message.offsetHeight + 'px' : '';
    query('header b').textContent = title;
    message.textContent = text;
    message.className = 'rm-txt ' + tone;
    query('.rm-pan').inert = waiting;
    if (waiting) {
      return drawSoon();
    }
    const buttonKey = JSON.stringify(buttons);
    if (buttonKey !== shownButtons) {
      shownButtons = buttonKey;
      query('.rm-btns').innerHTML = buttons
        .map(
          ([action, label, primary]) =>
            `<button data-a="${action}" class="${primary ? 'pri' : ''}">${label}</button>`,
        )
        .join('');
    }
    const adjustable = cam && (cam.mode === 'align' || cam.mode === 'check');
    updateSlider('ev', adjustable, cam && cam.ev);
    updateSlider('fd', adjustable, cam && cam.fd);
    const lensButton = query('[data-a=lens]');
    lensButton.hidden = !adjustable || !(cam.lenses > 1);
    lensButton.textContent = cam ? `Switch lens (${cam.lens + 1} of ${cam.lenses})` : '';
    updateZoomButtons();
    drawSoon();
  }

  let sliderMovedAt = 0; // time of the last movement of a slider
  /* range: {min, max, step, val}, or null if the camera has no such setting */
  function updateSlider(name, adjustable, range) {
    const label = query(`[data-k=${name}]`);
    const input = label.querySelector('input');
    label.hidden = !adjustable || !range;
    // Leave the slider alone while it is being moved. Not every browser focuses it then, and for a moment the
    // state still has the value from before the last movement.
    if (range && Date.now() - sliderMovedAt > 1000 && document.activeElement !== input) {
      input.min = range.min;
      input.max = range.max;
      input.step = range.step || 'any';
      input.value = range.val;
    }
  }

  let sliderTimer = 0;
  let sliderSentAt = 0;
  el.addEventListener('input', (e) => {
    const label = e.target.closest('[data-k]');
    if (!label) {
      return;
    }
    const { k } = label.dataset;
    const v = +e.target.value;
    sliderMovedAt = Date.now();
    // The camera follows the finger in steps of 200 ms. But another brightness makes it check an alignment
    // again, which blocks the controls for a moment, so that has to wait until the finger rests.
    const delay = k === 'ev' && !inAlignMode() ? 80 : Math.max(0, sliderSentAt + 200 - Date.now());
    clearTimeout(sliderTimer);
    sliderTimer = setTimeout(() => {
      sliderSentAt = Date.now();
      opts.send({ t: 'set', k, v });
    }, delay);
  });
  el.addEventListener('change', (e) => e.target.blur()); // released: updateSlider may set it again

  /* Zooms to a fixed level, centered on the board if its corners are known */
  function zoomTo(z) {
    const view = currentView();
    let center = [view.cx, view.cy];
    if (cam.corners) {
      center = [0, 1].map((axis) => cam.corners.reduce((sum, p) => sum + p[axis], 0) / 4);
    }
    localView = clampView({ z, cx: center[0], cy: center[1] });
    sendView(true);
    drawSoon();
    updateZoomButtons();
  }

  el.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) {
      return;
    }
    if (button.dataset.z) {
      zoomTo(+button.dataset.z);
      return;
    }
    const action = button.dataset.a;
    if (action === 'close') {
      // Closing while realigning keeps the earlier alignment
      if (cam && cam.back) {
        opts.send({ t: 'cancel' });
      }
      close();
      return;
    }
    if (action === 'accept') {
      opts.send({ t: 'accept' });
      close();
      return;
    }
    if (action === 'af' || action === 'ae') {
      sliderMovedAt = 0;
      opts.send({ t: 'set', k: action });
    } else if (action) {
      opts.send({ t: action });
    }
  });

  function close() {
    el.hidden = true;
    loopId++;
    clearInterval(viewTimer);
    if (opts.onclose) {
      opts.onclose();
    }
  }

  return {
    open() {
      if (!el.hidden) {
        return;
      }
      el.hidden = false;
      localView = null;
      shownButtons = '';
      resize();
      ui();
      const watch = () => opts.send({ t: 'view' });
      watch();
      clearInterval(viewTimer);
      viewTimer = setInterval(watch, 1500);
      runFrameLoop(++loopId);
    },
    close,
    /* Takes over a new state message */
    update(newState) {
      state = newState;
      cam = newState && newState.cam;
      if (dragIndex == null) {
        corners = cam && cam.corners ? cam.corners.map((p) => p.slice()) : null;
      }
      ui();
    },
    refresh: ui,
    get opened() {
      return !el.hidden;
    },
  };
}
