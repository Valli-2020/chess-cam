# Architecture

## Overview

```mermaid
flowchart LR
  subgraph phone["Camera phone (Android app)"]
    activity["MainActivity<br>WebView + bridge window.App"]
    cam["cam.html<br>keeps the state of the game"]
    worker["vision-worker.js<br>finds the board, recognizes moves"]
    frames["frame-worker.js<br>prepares the camera images"]
    engine["Stockfish (WebAssembly)"]
    server["Server.java<br>port 8088"]
    activity --> cam
    cam <--> worker
    cam <--> frames
    cam <--> engine
    cam <--> server
  end
  subgraph second["Second device (any browser)"]
    clock["index.html<br>chess clock, live view, analysis"]
  end
  server <-- "HTTP over Wi-Fi or hotspot" --> clock
```

`cam.html` is the single source of truth for the game. The second device only sends events and draws the state it gets back. Only the running clock itself lives on the second device.

The camera has to run inside the app because browsers only allow camera access over HTTPS or from `localhost`. Inside the app the page is `localhost`. The second device needs no camera, so plain HTTP is enough and nothing has to be installed there.

## Files

| File | Purpose |
|---|---|
| `app/java/…/MainActivity.java` | Web view, camera permission, bridge `window.App`, back button |
| `app/java/…/Server.java` | HTTP server without libraries, also runs on a PC for tests |
| `app/java/…/Updater.java` | Checks GitHub for a new release, downloads and installs it |
| `app/www/cam.html`, `cam.js`, `cam.css` | Camera page: picture, alignment, game, log, Elo, Stockfish, bot, archive |
| `app/www/index.html`, `clock.js`, `clock.css` | Chess clock, settings, pairing by code, illegal move dialog |
| `app/www/vision.js` | Move recognition, see [detection.md](detection.md) |
| `app/www/find.js` | Finds the board and snaps corners to it, extends `Vision` |
| `app/www/kernels.js`, `kernels.wasm.js` | The slowest loops of `vision.js` and `find.js` as WebAssembly, built from `app/wasm/kernels.c` |
| `app/www/vision-worker.js` | Runs `vision.js` in the background, keeps one section per camera position |
| `app/www/frame-worker.js` | Prepares the camera images in the background, for the recognition and for the live view |
| `app/www/review.js`, `review.css` | Game view, list of past games, move ratings, PGN; used on both devices |
| `app/www/remote.js`, `remote.css` | Live view, zoom, corners, brightness, focus |
| `app/www/bot.js` | Card with board, arrow and step-by-step instructions for the bot's move |
| `app/www/link.js` | Connection: receives events, sends messages, reconnects |
| `app/www/chess.js`, `qrcode.js`, `stockfish-19-lite-single.*` | [Third-party code](../licenses/README.md) |

The pages use classic scripts without a bundler, so all scripts of a page share **one global namespace**. Check for duplicates before you add a top-level function.

## Server

| Path | Role | Purpose |
|---|---|---|
| `/api/events` | both | Event stream (SSE), a `ping` every 2 s with the number of connected devices |
| `/api/send` | both | Passes a message to all devices of the other role |
| `/api/frame` | cam: POST, clock: GET | Live view. GET waits up to 4 s for a new picture. `X-View` is zoom and center |
| `/api/log` | cam: write, clock: download ZIP | Log per game, the last 30 are kept |
| `/api/urls` | cam | Addresses with key (`u`) and the pairing code (`c`) |
| `/api/pair?c=` | open | Swaps the pairing code for the key, 6 wrong attempts per minute |
| `/api/chesscom?u=` | cam | Public ratings from chess.com |
| `/api/ok` | both | Checks the key |

**Access:** `role=cam` is only accepted from `localhost`. `role=clock` needs `k=<key>`. The key is created on first start and stays the same, the pairing code is new on every start. Traffic on the local network is not encrypted.

## Messages

All messages are JSON with a type in the field `t`.

**Second device to camera**

- Game: `init`, `new` (with `cfg`), `begin`, `press` (with `side`, `clk`), `over`, `fix`, `drop`, `undo`, `legal`, `botok`, `ack`
- Alignment: `view`, `zoom`, `corners`, `find`, `hand`, `apply`, `edit`, `accept`, `cancel`, `empty`, `shoot`, `set`, `lens`
- Other: `sync`, `games`, `open`, `log`, `clock`, `cc`, `ccset`

**Camera to second device**

- `state`: the complete game plus `cam`, the state of the camera
- `games`: saved games and players
- `arch`: analysis of a past game, also in pieces
- `cc`: answer from chess.com

`hello` and `ping` come from the server itself.

## States

- `mode` in `cam.js`: `start`, `align`, `busy`, `check`, `empty`, `refill`, `run`, `err`
- `peers` on the clock: above 0 connected, 0 camera missing, -1 no connection, -2 key wrong or missing

## Stored data

| Where | Key | Content |
|---|---|---|
| Web view of the app | `games` | Up to 100 games, updated after every recognized move |
| | `players` | Elo, number of games, chess.com origin |
| | `setup` | Settings of the last game |
| Second device | `chessclock`, `chessclock-run`, `chessclock-key` | Settings, state of the clock, key |
| App storage | `files/logs/<game>` | `log.jsonl` and pictures |

A game is `{date, moves: [{san, sure, fixed, clk}], analysis: {<fen>: {cp | mate, best}}, result, why, names, bot, rating, players}`. `date` is also its ID. Evaluations are always from White's point of view.

The web view stores data per origin, and the port is part of it. If port 8088 is taken, the server moves to the next free one and saved games seem to be missing until 8088 is free again.

## Stockfish

- One worker does everything, in this order: bot move, running game, opened past game (`think()`).
- It starts when the alignment is accepted or something has to be analyzed, not while the camera is starting. While a move is being recognized no new analysis begins.
- Analysis: 900 ms per position, every position only once.
- Bot from 1320 Elo: Stockfish's own `UCI_LimitStrength` and `UCI_Elo`. Below that `weakPick()` chooses among 14 candidates with noise added to their evaluation and an occasional random move.
- For the bot's moves the recognition knows what to expect and compares the board with it.

## Updates

1. On start, `cam.js` calls `App.checkUpdate(false)`. `Updater.java` asks `api.github.com` for the latest release. Drafts and pre-releases are ignored. Without internet nothing happens.
2. If the tag is a higher version than the installed one, `window.onUpdate({state: 'available', …})` shows a card. It never appears during a game.
3. After a tap on "Update now" the app downloads the first `.apk` file of the release, compares size and SHA-256 checksum with what GitHub reports, and checks package name and version code. If a game was started in the meantime, the installation waits until it is over.
4. Android's package installer does the rest. It rejects any file that is not signed with the same key as the installed app.
