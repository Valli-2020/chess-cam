"""Creates the files in work/ from the photos in private/photos.

private/photos contains <name>_start.jpg (start position) and <name>_empty.jpg (empty board, same camera
position) for the names in NAMES. For each photo this writes

    work/<name>_<kind>.png         the photo in full size, for plate.js
    work/<name>_<kind>_full.rgba   720 x 960 pixels as raw RGBA bytes, for find-board.js
"""

from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
PHOTOS = HERE.parent.parent / "private" / "photos"
WORK = HERE / "work"
NAMES = ("wide", "normal", "normal2", "flash")


def main():
    if not PHOTOS.is_dir():
        print("Skipped: needs private/photos (see docs/detection.md)")
        return
    WORK.mkdir(exist_ok=True)
    for name in NAMES:
        for kind in ("start", "empty"):
            photo = PHOTOS / f"{name}_{kind}.jpg"
            if not photo.exists():
                # normal2 was taken from the same position as normal and shares its empty board
                photo = PHOTOS / "normal_empty.jpg"
            image = Image.open(photo).convert("RGBA")
            image.save(WORK / f"{name}_{kind}.png", compress_level=1)
            small = image.resize((720, 960), Image.LANCZOS)
            (WORK / f"{name}_{kind}_full.rgba").write_bytes(small.tobytes())
    print(f"{WORK} is ready")


if __name__ == "__main__":
    main()
