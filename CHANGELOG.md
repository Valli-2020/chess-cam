# Changelog

## 5 (2026-12-31)

First public release.

- The app is now called ChessCam and is completely in English.
- Updates itself: on start it looks for a newer release on GitHub and installs it when you agree.
- Runs next to the older app "Schachkamera" as a separate app. Games are not carried over; export them there as PGN first if you want to keep them.
- New default port 8088, so that both apps can run at the same time.
- Readable source code, translated tests, and a workflow that builds releases.

## 4.2

- Past games open correctly on the camera phone, with later analysis and PGN export.
- The running game is saved after every move.
- Pairing with a six-digit code for devices without a camera.
- The second device can be swapped in the middle of a game.

## 4.1

- Starting rating from a chess.com account.

## 4.0

- Play against a bot from 400 to 2800 Elo.
- Player names, Elo ratings and a performance rating per game.

## 3.1

- Recognition tuned with the log of a real game, and about twice as fast.

## 3.0

- Recognition compares the appearance of each piece, which helps with dark pieces on dark squares.
- Optional picture of the empty board for more accuracy.
- Alert on illegal moves.
- Log with pictures for every game as a ZIP file.

## 2

- Pairing by QR code comes first, everything else is controlled from the second device.
- Finds the board automatically.
- Live view with zoom, corners, brightness and focus.

## 1

- First version: corners set by hand, chess clock, analysis and PGN.
