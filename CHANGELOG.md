# Changelog

## 5.3 (2027-01-02)

- Aligning the camera is much faster: the board is found and the outlines appear in a fraction of the time. The most expensive calculations are now written in C and run as WebAssembly. They give exactly the same results as before.
- Switching lenses takes less time, and the live view is back sooner afterwards.
- The camera phone reacts more smoothly: pictures are prepared in the background, the camera runs with 1280×960 pixels instead of 1920×1440, and Stockfish starts only after the camera and waits while a move is being recognized.
- Moves are recognized about twice as fast.
- Live view: dragging corners and zooming is smoother, and the picture follows the brightness and focus sliders while they are moved.
- The clock uses less battery, and the game view reacts faster in long games.
- After a loss of the Wi-Fi connection the second device is back sooner.
- Fixed: if the phone was moved while the board was being found, the app could show outlines that do not fit. It now looks for the board again.
- Fixed: with a long list of past games (about 70 analyzed games and more) opening the list cut the connection from the camera phone to the clock until the app was restarted.

## 5.2 (2027-01-01)

- An uncertain move is checked up to five times instead of twice. The clock shows the move already in the meantime.
- New button "That's right" to confirm an uncertain move, also while it is still being checked. It is next to the yellow notice on the clock, so the clock does not stop, and next to "Fix move" in the game view.
- "Fix move" is now directly below the board. The most likely move in the list is green.
- The likely moves are still offered for an uncertain move after the game has gone on.

## 5.1.2 (2027-01-01)

- Moves are recognized much more reliably in dark rooms with a lamp reflected on the board. The fix in 5.1.1 did not work in every setup, and the outlines of the pieces could still be far too long.
- A promotion is read as a queen more readily, also if the pawn or another piece stands in for it.

## 5.1.1 (2026-12-31)

- The update notice no longer squeezes the camera preview. It now lies over the bottom of the screen.
- An empty board no longer passes as the starting position, even with a strong reflection on it. The app says that the pieces are missing and goes on once they are set up.
- The picture of the empty board is no longer refused with "There still seem to be pieces on the board." It does not matter any more whether you take the pieces off before or after tapping "More precise".
- If the phone or the board was moved before that picture, the app now says so.
- Moves are recognized much more reliably if a lamp is reflected on the board. The outlines of the pieces could be far too long, so that Nf3 was read as f3, and the app claimed that this is not the starting position.
- The board is found more often and without help: the app also searches parts of the picture, so the board may be small or off center.
- The app lowers the brightness by itself if the board is overexposed, for example on a dark table. The slider still works, and "Auto" next to it hands the brightness back to the app. The outlines are calculated again after every change.
- Castling that the rules forbid, for example while the king is in check, raises an alarm with the reason. Until now it was silently read as a move of the king by one square.
- After something large has changed on the board at once, the following moves are recognized two to four times faster.
- Switching between the lenses of the phone: the app tries again if the camera is still in use, goes back to the earlier lens if the other one does not open, and offers another try on the second device. The brightness is kept, and the picture no longer jumps.
- Closing the camera panel after switching lenses during a game reliably brings back the earlier lens and alignment.

## 5.1 (2026-12-31)

- The R key no longer throws away a running game. Like the reset button, it first pauses the clock and only starts a new game when the clock is stopped.
- Corrected moves stay corrected if an earlier move, from before the camera was aligned again, is corrected later.
- If a wrongly recognized move ended the game as a draw, correcting the move now takes the draw back, including the Elo ratings.
- After such a correction the clock can go on. Until now it stayed stopped, even after a wrong checkmate.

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
