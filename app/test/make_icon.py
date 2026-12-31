"""Draws the app icon: a knight in a dark lens on four squares.

python3 make_icon.py [file]     app/res/drawable-xxhdpi/icon.png by default
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ICON = Path(__file__).resolve().parent.parent / "res" / "drawable-xxhdpi" / "icon.png"
SIZE = 432  # pixels, 108 dp at the highest density (xxxhdpi), Android scales it down for other screens

PAGE = f"""
<body style="margin:0;background:#cdb27c">
<svg viewBox="0 0 108 108" width="{SIZE}" height="{SIZE}">
  <path fill="#7d4b35" d="M0 0h54v54H0zM54 54h54v54H54z"/>
  <circle cx="54" cy="54" r="34" fill="#0f0f10"/>
  <g transform="translate(26 26) scale(1.24)" fill="#f3e2b8">
    <path d="M14 38h18c1-12-1-24-13-27l-2-4-2 6c-4 3-6 7-7 12l4 3 6-4c0 5-5 7-4 14z"/>
  </g>
</svg>
</body>
"""


def main():
    target = sys.argv[1] if len(sys.argv) > 1 else str(ICON)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={"width": SIZE, "height": SIZE})
        page.set_content(PAGE)
        page.screenshot(path=target)
        browser.close()


if __name__ == "__main__":
    main()
