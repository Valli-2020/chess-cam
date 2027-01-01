# ChessCam

**Play on a real chess board and get your game recorded, timed and analyzed.** An Android phone watches the board and recognizes every move. Any second device with a browser is the chess clock. Afterwards Stockfish goes through the game with you.

[![Latest release](https://img.shields.io/github/v/release/Valli-2020/chess-cam)](https://github.com/Valli-2020/chess-cam/releases/latest)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue)](LICENSE)

**[Download ChessCam.apk](https://github.com/Valli-2020/chess-cam/releases/latest/download/ChessCam.apk)** (Android 8 or newer)

<p align="center">
  <img src="docs/screenshots/clock.png" width="24%" alt="Chess clock with the last move, its rating and the remaining time">
  <img src="docs/screenshots/align.png" width="24%" alt="Live view of the board with a blue outline around every piece">
  <img src="docs/screenshots/bot.png" width="24%" alt="The bot's move as an arrow with step-by-step instructions">
  <img src="docs/screenshots/review.png" width="24%" alt="Game view with evaluation bar, accuracy and move ratings">
</p>

No account, no server, no special board. Everything runs on your own devices, even without internet.

## Contents

- [Features](#features)
- [What you need](#what-you-need)
- [Install](#install)
- [Your first game](#your-first-game)
- [Examples](#examples)
- [Updates](#updates)
- [Privacy and network](#privacy-and-network)
- [Troubleshooting](#troubleshooting)
- [Limits](#limits)
- [Build it yourself](#build-it-yourself)
- [How it works](#how-it-works)
- [License](#license)

## Features

- **Recognizes moves** on an ordinary board, including captures, castling and en passant
- **Notices illegal moves**, stops the clock and says what it saw
- **Chess clock** with Fischer, Bronstein and delay modes and different times for each side
- **Play against Stockfish** from 400 to 2800 Elo; you make the bot's moves on the board, step by step with a picture
- **Analysis** with move ratings, evaluation bar, best move, accuracy and material, live or only after the game
- **Elo ratings** per player, if you like starting from your public chess.com rating
- **Past games** to browse on both devices and export as PGN
- **Updates itself** from this repository, if you agree

## What you need

| | |
|---|---|
| Camera phone | Android 8 or newer with a rear camera |
| Second device | Any phone, tablet or laptop with a current browser. Nothing is installed there |
| Connection | Both devices in the same Wi-Fi, or the second one in the hotspot of the camera phone |
| Stand | Anything that holds the phone steadily above the edge of the board and shows the whole board |

The steeper the camera looks down, the better: at least 45°, ideally 60° or more.

## Install

1. Open the [latest release](https://github.com/Valli-2020/chess-cam/releases/latest) on the camera phone and download `ChessCam.apk`.
2. Open the file. Android asks once whether your browser may install apps. Allow it.
3. Start ChessCam and allow the camera.

Google Play Protect may warn you because the app does not come from the Play Store. You can check the download with the file `ChessCam.apk.sha256` from the release:

```bash
sha256sum -c ChessCam.apk.sha256
```

## Your first game

<img src="docs/screenshots/pairing.png" width="260" align="right" alt="QR code, address and six-digit code on the camera phone">

1. **Connect.** Scan the QR code on the camera phone with the second device. On a laptop, open the address shown below the code and type in the six digits.
2. **Aim the camera.** Set up the pieces and place the phone so that the whole board is visible. ChessCam finds the board and draws a blue outline around every piece. If the outlines fit, confirm. If not, tap "Edit corners" and drag the four yellow dots into place.
3. **Play.** Black taps their half of the clock to start White's time. After each move, tap your own half, just like on a real chess clock. The recognized move appears a moment later.
4. **Look at the game.** After checkmate, stalemate or "End game", open the game to see the analysis.

During the game the display of the camera phone turns almost black to save power. Leave the app open and don't move the phone. If it does get moved, tap the camera button on the clock and align it again. The game goes on.

<br clear="both">

## Examples

### Connect a laptop without a camera

The camera phone shows an address and a code, for example:

```text
192.168.1.23:8088     code 482 915
```

Open `http://192.168.1.23:8088` in the browser and type in `482915`. The browser remembers the connection, so a bookmark is enough next time. The code changes every time the app starts.

### Play without Wi-Fi

Turn on the hotspot of the camera phone and connect the second device to it. ChessCam shows the matching address. Mobile data can stay off.

### Blitz with an increment

Open the settings on the clock, choose a preset or set your own time, for example 5 minutes for both sides and 3 seconds as a Fischer increment. A handicap is possible too: 10 minutes for White, 3 minutes for Black.

### Play against the bot

1. In the settings, choose "Bot, you play White" and a strength, for example 1200 Elo.
2. Make your move on the board and tap your half of the clock.
3. The second device shows the bot's move with an arrow and instructions:

   ```text
   Bot (1200) plays Bxc6

   1. Take the black knight on c6 off the board.
   2. Move the white bishop from b5 to c6.
   ```

4. Make the move and tap "Done". ChessCam checks that the pieces are where they should be.

The bot's clock only counts its thinking time, not the time you need to move its pieces.

### Correct a wrong move

If a move is uncertain, ChessCam checks it again with up to four new pictures. If it stays uncertain, the clock asks "Was move 5 really Nf3?" and the move list marks it as "unsure". Tap the green button "That's right" next to the question if the move is correct, the clock keeps running. Otherwise tap the question and choose the right move: the most likely move is green, other likely ones are white. ChessCam works out the following moves again.

### An illegal move

<img src="docs/screenshots/illegal.png" width="260" align="right" alt="Alert: illegal move, black rook from a8 to b5">

If someone moves a pinned knight, for example, the clock stops and ChessCam says which move it saw. Take the move back and tap "Move taken back", or tap "Move was legal" if the camera was wrong. You can turn this off in the settings under "Rule check".

### Start with your chess.com rating

Enter the player's name in the settings, type in the chess.com user name and tap "Get". Then choose rapid, blitz, bullet or daily. Only public ratings are read, no password is needed.

### Export a game

Open "Past games", choose a game and tap "Save PGN" or "Share PGN". "All games as PGN" exports everything at once. Evaluations and clock times are included. The result works in Lichess, chess.com and every other chess program:

```pgn
[Event "Over-the-board game"]
[Site "?"]
[Date "2026.12.31"]
[Round "?"]
[White "Anna"]
[Black "Ben"]
[Result "1-0"]

1. e4 { [%eval 0.30] [%clk 0:05:00] } 1... e5 { [%eval 0.25] [%clk 0:04:59] } 2. Nf3 ...
```

<br clear="both">

## Updates

<img src="docs/screenshots/update.png" width="260" align="right" alt="Card on the camera phone: ChessCam 5.1 is available">

On start, ChessCam asks GitHub whether there is a newer [release](https://github.com/Valli-2020/chess-cam/releases). If there is one, a card appears on the camera phone. It is never shown during a game.

- **Update now** downloads and installs the new version. The first time, Android asks you to allow ChessCam to install apps. Your games stay.
- **Later** hides the card until the next start.
- **Check for updates** below the QR code looks for a new version at any time.

Before installing, ChessCam compares the checksum of the file with the one on GitHub. Android itself only accepts updates that are signed with the same key as the installed app.

<br clear="both">

## Privacy and network

Pictures, games and ratings stay on your devices. ChessCam only contacts the internet for two things:

| When | Address | What is sent |
|---|---|---|
| On start and when you check for updates | `api.github.com`, `github.com` | A request for the latest release, no personal data |
| When you tap "Get" for a chess.com rating | `api.chess.com` | The user name you typed in |

The second device needs a secret key, which is part of the QR code. Traffic in the local network is not encrypted, so use the phone's own hotspot in networks you don't trust.

Every game has a log with pictures from the camera. It stays on the camera phone, the last 30 are kept. Look through it before you attach it to a public bug report, because the pictures may show more than the board.

## Troubleshooting

| Problem | What helps |
|---|---|
| The second device cannot open the page | Both devices must be in the same Wi-Fi. Guest networks often block connections between devices, use the hotspot instead |
| The board is not found | A steeper angle, no lamp shining right on the board, all pieces in the starting position. Or set the four corners by hand |
| The board is too bright or too dark | ChessCam adapts the brightness by itself. Move the slider if you want to set it, "Auto" hands it back to the app |
| "The board looks empty" appears | Set up all pieces in the starting position first. The picture of the empty board comes after the outlines fit |
| Moves are often uncertain | Take a picture of the empty board when aligning the camera ("More precise"), avoid shadows and reflections |
| "Did the camera move?" appears | Tap the message and align the camera again |
| Saved games are missing | Another app uses port 8088, so ChessCam had to use a different one. Close that app and restart ChessCam |
| The update does not install | Allow ChessCam to install apps in the Android settings. A version you built yourself cannot be updated with a release, because it is signed with a different key |

Did a move go wrong? The log at the bottom of the game view contains everything needed to find out why. Please open an [issue](https://github.com/Valli-2020/chess-cam/issues).

## Limits

- A game has to start from the normal starting position.
- A promotion counts as a queen. Correct other pieces in the move list.
- Threefold repetition, the 50-move rule and agreed draws are not detected. Enter them with "End game".
- Very dark pieces on very dark squares are the hardest case for the recognition.
- Uninstalling the app deletes all games. Export them first.

ChessCam has been tested with one wooden board and only a few phones so far. [docs/detection.md](docs/detection.md) has the measured results.

## Build it yourself

You need Linux (or WSL) with JDK 17 or newer, `curl`, `zip` and `unzip`. No Android Studio, no Gradle.

```bash
git clone https://github.com/Valli-2020/chess-cam.git
cd chess-cam
bash setup.sh --build-only   # downloads the Android tools, about 120 MB
bash app/build.sh            # creates app/ChessCam-debug.apk
```

### Try it without a phone

The server also runs on a PC, and the camera page works with a webcam:

```bash
bash app/test/server.sh
```

Open `http://localhost:8088/cam.html` as the camera and `http://localhost:8088/?k=test` as the clock. `bash app/test/server.sh stop` ends the server.

### Run the tests

The tests also need Node.js 20 or newer and Python 3.

```bash
bash setup.sh                 # adds Playwright and a 3D library
bash app/test/all.sh --quick  # browser tests
bash app/test/all.sh          # everything, about 10 minutes
```

### Publishing a release

1. Raise `versionCode` and `versionName` in `app/AndroidManifest.xml` and describe the changes in `CHANGELOG.md`.
2. Commit and push to `main`.

The [release workflow](.github/workflows/release.yml) notices that this version is not published yet. It builds and signs the APK, creates the tag and publishes the release. **Installed apps offer the update on their next start, so raise the version only when everything is tested.** Pushes without a new version publish nothing.

The workflow needs the signing key as two repository secrets, which you set once:

```bash
base64 -w0 private/release.jks | gh secret set KEYSTORE_BASE64
. private/keystore.env && printf %s "$KEYSTORE_PASS" | gh secret set KEYSTORE_PASS
```

Keep a backup of the key. Without it, nobody can update the installed apps anymore. Everything in `private/` is ignored by Git and must never be published.

To build a signed APK on your own computer, put `release.jks` and `keystore.env` into `private/`. `app/build.sh` then creates `app/ChessCam.apk`.

## How it works

There is no neural network. ChessCam knows the starting position and the rules, so it only has to find out **which legal move explains the change in the picture best**. From the four corners of the board it computes where the camera is, predicts which part of the picture belongs to which piece, and compares that with what has changed.

```mermaid
flowchart LR
  A[Clock pressed] --> B[Steady pictures<br>without a hand]
  B --> C[Remove camera shake<br>and lighting changes]
  C --> D[Rate all legal moves]
  D --> E{Clear winner?}
  E -- yes --> F[Move recorded]
  E -- no --> G[Look again] --> F
  E -- illegal move fits better --> H[Clock stops]
```

| Folder | Content |
|---|---|
| `app/java` | Android app: web view, HTTP server, updater |
| `app/www` | Web pages: camera, clock, recognition, analysis |
| `app/wasm` | The slowest loops of the recognition in C, compiled to WebAssembly |
| `app/test` | Tests and simulation |
| `docs` | [Architecture](docs/architecture.md) and [move recognition](docs/detection.md) in detail |
| `licenses` | [Third-party licenses](licenses/README.md) |

What changed between versions is in the [changelog](CHANGELOG.md).

## License

ChessCam is free software under the [GNU General Public License v3.0](LICENSE). It comes without any warranty.

It includes [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0), [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), see [licenses](licenses/README.md).

ChessCam is not affiliated with chess.com, Lichess or Stockfish.
