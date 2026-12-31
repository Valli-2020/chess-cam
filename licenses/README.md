# Third-party software

ChessCam itself is licensed under the GNU General Public License v3.0, see [LICENSE](../LICENSE).
It contains or uses:

| Component | Version | License | Source |
|---|---|---|---|
| Stockfish.js (lite, single-threaded) | 19.0.2 | [GPL-3.0](stockfish-GPL-3.0.txt) | https://github.com/nmrugg/stockfish.js |
| chess.js, wrapped so that it also runs in a worker and in Node.js | 1.4.0 | [BSD-2-Clause](chess.js-BSD-2-Clause.txt) | https://github.com/jhlywa/chess.js |
| qrcode-generator | 2.0.4 | MIT, notice in the file header | https://github.com/kazuhikoarase/qrcode-generator |
| three.js, only for tests, downloaded by `setup.sh` | 0.188.0 | MIT | https://github.com/mrdoob/three.js |

The complete source code of the bundled Stockfish.js build is available at the address above.
