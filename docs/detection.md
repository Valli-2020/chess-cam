# Move recognition

## Basic idea

The starting position is known, and pressing the clock tells when a move is complete. So the question is never "which piece is on this square?" but **"which legal move explains the change in the picture best?"** This works without a neural network and without training data.

## Steps

1. **Find the board** (`find.js`): look for the crossings between squares, build a grid from them and use the pieces to find out which way round it lies. Corners set by hand snap to the grid (`refine`). If nothing is found, `searchBoard` in `cam.js` also looks at parts of the picture and lowers the brightness step by step while the picture is blown out.
2. **Camera position** (`geometry`, `calibrate`): the four corners give viewing angle, focal length, piece height and rotation. The best solution is the one whose predicted areas have the most uniform colors.
3. **Masks** (`build`, `render`): predict the picture area of every piece on every square, including pieces that hide others behind them. A piece may stand at nine positions within its square.
4. **Choose pictures** (`pickImage` in `cam.js`): after the clock is pressed, collect steady pictures without a hand and combine up to three of them by median.
5. **Align** (`align`): remove small camera movements, changes in brightness and color casts.
6. **Rate the moves** (`decode`):
   - `quick` checks all legal moves, `fine` looks closer at the best 26.
   - `fine` transfers the look of the moved piece from its old square to the new one. This helps most with dark pieces on dark squares.
   - Up to 12 positions stay open in parallel, so later pictures can correct earlier mistakes.
7. **Looking again:** if a move is uncertain or looks odd, it is checked with new pictures, up to five times in total. Pictures in which something else has changed are left out. The best result counts, and a confirmation by a player ends the checks.
8. **Illegal moves** (`odd`): if a move against the rules explains the picture clearly better than any legal one, the clock stops. The first two usable pictures have to agree.

A move counts as certain if it is more than 1 point ahead of the next best explanation and has more than 0.4 points itself (`result`). One point is roughly the area of a pawn.

## Speed

The loops that touch the most pixels also exist as WebAssembly with SIMD (`app/wasm/kernels.c`): smoothing an image, looking for crossings, comparing camera positions while calibrating, and aligning. The workers use them if the browser supports SIMD (Chrome 91 or newer), otherwise the same loops run in JavaScript. Both give exactly the same results.

After a change of `kernels.c` or of one of these loops:

1. `bash app/wasm/build.sh` compiles `kernels.c` to `app/www/kernels.wasm.js`. It needs `clang` and `wasm-ld`. The result belongs in Git, so building the app does not need them.
2. `node app/test/kernels.js` compares both versions bit by bit.

`Vision.kernels = null` switches WebAssembly off.

## Tuning constants in `vision.js`

| Name | Value | Meaning |
|---|---|---|
| `BEAM` | 12 | positions followed in parallel |
| `NEG` | 0.3 | how much a missing change counts against a move |
| `SH` | 0.8 | penalty for explaining a change as a shadow |
| `ABS` | 0.2 | weight of the comparison with the complete position |
| `SPR` | 0.8 | weight of the look of the piece |
| `WIDE`, `NMAX` | 4, 120 | noise model |
| `SEPARATION_LIMIT`, `SEPARATION` | 0.9, 0.95 | when the colors count as misled by a reflection, and how well an angle must then separate the brightness of both sides |
| `UNDERPROMOTION` | 2 | penalty for promoting to another piece than a queen |
| `PATTERN_LIMIT` | 0.55 | how much of the pattern of the squares may show where pieces should stand, above it the board is empty |
| `SECTION_CROSSINGS` (`cam.js`) | 24 | how many of the 49 inner crossings must be found in a part of the picture |
| `BLOWN_BOARD`, `BLOWN_PICTURE` (`cam.js`) | 0.04, 0.005 | share of blown out pixels above which the brightness is lowered |
| `MOVED_LIMIT`, `SHIFT_LIMIT` | 0.18, 0.3 | when the phone counts as moved before the picture of the empty board |

Run `replay.sh`, `composed.sh` and `illegal.sh` after every change. What improves one picture easily makes another one worse.

## Measured results

| Test | Result |
|---|---|
| Six real games on a phone, replayed with the current code | 203 of 203 half-moves, 4 of them uncertain. One was forbidden castling, which raises the alarm. In one more picture the piece was still being moved |
| Random games composed from photos of a real board, not used for tuning | 228 of 228 half-moves |
| Two well-known games composed the same way, on three photos | 413 of 414 half-moves |
| Illegal moves named exactly | 108 of 120 |
| Allowed and forbidden castling | 36 of 36 |
| "No piece moved" noticed | 24 of 24 |
| False alarms on legal moves | 0 of 516 |

**What this means:** there are only six real games so far, all on the same board. Five of them had a strong reflection of a lamp in the middle of the board, and four of these led to corrections of the calibration. So they are not independent evidence. The other numbers come from pictures that were composed from photos of that board. Logs of games on other boards are welcome.

## Known limits

- **Viewing angle:** at least 45°, better 60° or more.
- **Dark on dark:** pieces and squares of nearly the same color are the hardest case. A picture of the empty board ("More precise") helps, a flash does not.
- **Finding the board:** can fail if the photo is taken diagonally across a corner. Setting the corners by hand always works.
- **Promotion** counts as a queen. Correct other pieces in the move list.
- **Start:** a game has to begin from the starting position.

## Evaluating a log

Every game has a log that can be downloaded as a ZIP file from the bottom of the game view.

1. Unzip it to its own folder below `private/logs/`. The folder `private/` is ignored by Git, because logs contain pictures of your room and device IDs.
2. Write the moves that were really played to `moves.txt`, in standard notation and separated by spaces, for example `e4 e5 Bc4 Na6`. Add a question mark (`e4?`) if the piece was still being moved in the picture, then the move is not counted. Corrections made during the game are in the log as `correction`.
3. Run `bash app/test/replay.sh <folder name>`. It shows result, margin and alternatives for every move.

`log.jsonl` has one line per event: `setup` (device, camera), `camera` (view, corners), `begin`, `press`, `move` (with `margin`, `own`, `odd`, `dbg`), `alarm`, `correction`, `end`, `error`. `003.jpg` is the picture after half-move 3, `003b.jpg` the second look, `empty.jpg` the empty board.

## Tests with your own photos

The photo based tests need pictures of a board in `private/photos/`, taken from the same position: `<name>_start.jpg` with the starting position and `<name>_empty.jpg` without pieces, for the names `normal`, `normal2`, `wide` and `flash`. `python3 app/test/prepare_photos.py` prepares them. Without the photos these tests are skipped.
