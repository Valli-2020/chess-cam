"""Plays games in the 3D simulation (sim.html) and prints how many moves were recognized.

    python3 simulate.py '[["opera", 60, -90], ["random", 50, 0, {"n": 40, "hand": 0.2}]]' [prefix]

The first argument is a list of argument lists for game() in sim.html: name, camera angle above the board,
direction of the camera and options. With a prefix, the last image of each game is stored as
<prefix>_<angle>_<direction>.png.

Needs the web server:  python3 -m http.server 8099 --directory app
"""

import argparse
import base64
import json

from playwright.sync_api import sync_playwright

URL = "http://localhost:8099/test/sim.html"
# WebGL without a graphics card
BROWSER_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


def open_simulation(playwright):
    """Opens sim.html and waits until it is ready. Errors in the page are printed."""
    page = playwright.chromium.launch(args=BROWSER_ARGS).new_page()
    page.on("console", lambda message: print("LOG", message.text) if message.type == "error" else None)
    page.on("pageerror", lambda error: print("ERROR", error))
    page.goto(URL)
    page.wait_for_function("window.ready", timeout=60000)
    return page


def main():
    parser = argparse.ArgumentParser(description="Plays games in the 3D simulation.")
    parser.add_argument("games", type=json.loads, help="JSON list of argument lists for game()")
    parser.add_argument("prefix", nargs="?", help="store the last image of each game as PNG")
    args = parser.parse_args()

    with sync_playwright() as playwright:
        page = open_simulation(playwright)
        for game in args.games:
            print(json.dumps(page.evaluate("args => game(...args)", game)), flush=True)
            if args.prefix:
                data = page.evaluate("snap()").split(",")[1]
                with open(f"{args.prefix}_{game[1]}_{game[2]}.png", "wb") as file:
                    file.write(base64.b64decode(data))


if __name__ == "__main__":
    main()
