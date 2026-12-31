/* Locates the board on the real photos of the start position and prints what was found.

     node find-board.js          only print
     node find-board.js --save   also store the corners in corners/<name>.json (input for plate.js)

   Needs the files that prepare_photos.py creates in work/. */
const fs = require('fs');
const path = require('path');
const Vision = require('../www/find.js');

const WIDTH = 720;
const HEIGHT = 960;
const save = process.argv.includes('--save');

for (const name of ['wide', 'normal', 'normal2', 'flash']) {
  const file = path.join(__dirname, 'work', `${name}_start_full.rgba`);
  if (!fs.existsSync(file)) {
    if (fs.existsSync(path.join(__dirname, '../../private/photos'))) {
      console.log('Run this first: python3 app/test/prepare_photos.py');
      process.exit(1);
    }
    console.log('Skipped: needs private/photos (see docs/detection.md)');
    process.exit(0);
  }
  const vision = new Vision(WIDTH, HEIGHT, { wide: name === 'wide' });
  const img = vision.prep(fs.readFileSync(file));
  const started = Date.now();
  const found = vision.find(img);
  const ms = Date.now() - started;
  if (!found) {
    console.log(name, 'not found');
    process.exitCode = 1;
    continue;
  }
  const info = vision.calibrate(img, found.corners);
  // Mean color and standard deviation of a color class, see Vision.classStats()
  const color = (k) => {
    const { m, v } = vision.S[k];
    return m.map(Math.round).join('/') + ' ±' + v.map((x) => Math.sqrt(x) | 0).join('/');
  };
  console.log(name, 'found', found.ok, found.n, ms, 'ms', JSON.stringify(info));
  console.log(`  light ${color(1)} | dark ${color(2)} | white ${color(3)} | black ${color(4)}`);
  // Without the pieces the same board must not pass as the starting position
  const empty = vision.find(vision.prep(fs.readFileSync(file.replace('_start_', '_empty_'))));
  console.log(`  empty board: ${empty && empty.empty && !empty.ok ? 'recognized' : 'NOT RECOGNIZED'}`);
  if (!empty || !empty.empty || empty.ok) {
    process.exitCode = 1;
  }
  if (save) {
    const corners = found.corners.map((p) => [p[0] / WIDTH, p[1] / HEIGHT]);
    fs.writeFileSync(path.join(__dirname, 'corners', `${name}.json`), JSON.stringify({ c: corners }));
  }
}
