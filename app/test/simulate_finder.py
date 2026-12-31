"""Tests the automatic board detection in the 3D simulation (sim.html) from different directions.

Prints one line per case: n = crossings found (49 at most), err = largest error of a corner in pixels,
rot = the orientation of the board is right.

Needs the web server:  python3 -m http.server 8099 --directory app
"""

import json

from playwright.sync_api import sync_playwright

from simulate import open_simulation

# Camera angle above the board, direction, distance (1 = the board fills the image), seed, and the number of
# random half-moves that are played before the photo
CASES = [
    (80, 0, 1, 1, 0),
    (60, -90, 1, 2, 0),
    (50, 0, 1, 3, 0),
    (45, -45, 1, 4, 0),
    (35, 0, 1, 5, 0),
    (60, 20, 1.5, 6, 0),
    (60, 0, 2.2, 7, 0),
    (45, -90, 2.2, 8, 0),
    (60, 0, 1, 9, 30),
    (50, -90, 1, 10, 50),
    (75, 45, 1.3, 11, 20),
    (55, 180, 1.5, 12, 40),
]


def main():
    with sync_playwright() as playwright:
        page = open_simulation(playwright)
        for case in CASES:
            print(json.dumps(page.evaluate("args => finder(...args)", list(case))), flush=True)


if __name__ == "__main__":
    main()
