"""
Bedrock Mocap — Final Pack Icon Generator (Ghost Runner)
Generates crisp 256x256 RGBA pack_icon.png files for both BP and RP using Pillow (PIL).
Built on an exact 32x32 hand-crafted pixel-art master scaled 8x (NEAREST).

Usage (writes directly to your local Bedrock Mocap BP/ and RP/ folders):
    python scripts/generate_pack_icon.py
"""

import argparse
from pathlib import Path
from PIL import Image

DEFAULT_PROJECT_ROOT = r"C:\Users\varun\OneDrive\Desktop\projects\bedrock-mocap"

PALETTE = {
    ".": (15, 20, 34, 255),     # Clean deep navy-slate canvas
    "_": (19, 26, 44, 255),     # Subtle mocap floor strip
    ",": (26, 36, 60, 255),     # Floor calibration markers
    "K": (8, 11, 20, 255),      # Crisp dark outline
    "W": (245, 248, 255, 255),  # Lead actor white
    "w": (198, 210, 232, 255),  # Lead actor cool shadow
    "s": (132, 148, 182, 255),  # Lead actor deep shadow
    "R": (255, 92, 118, 255),   # Crimson REC highlight
    "r": (230, 34, 68, 255),    # Crimson REC core
    "V": (138, 92, 244, 255),   # Near violet ghost afterimage
    "v": (86, 54, 174, 255),    # Near violet ghost shadow
    "u": (52, 34, 112, 255),    # Far dark-violet ghost afterimage
    "U": (36, 25, 78, 255),     # Far ghost deep shadow
}

GHOST_RUNNER_32 = [
    "................................",  # 0
    "................................",  # 1
    "..........................rrr...",  # 2
    ".........................rRRrr..",  # 3
    ".........................rRrrr..",  # 4
    "..........................rrr...",  # 5
    ".................KKKKKK.........",  # 6
    ".....uuuu..VVVVVKWWWWWWK........",  # 7
    "....uuuuu.VVVVVVKWWWWWwK........",  # 8
    "....uuuuu.VVVVVVKWWWWWwK........",  # 9
    "....uuuuu.VVVVVvKWWWWWwK........",  # 10
    "....UUUUu.vvvvvvKwwwwwsK........",  # 11
    "......uu....vvv..KKKKKK.........",  # 12
    ".....uuuu..VVVVVKKKKKK..........",  # 13
    "....uuuuu.VVVVVKWWWWWWKK........",  # 14
    "...uuUuuuVVVVVvKWWWWWwWWK.......",  # 15
    "...uU.uuuVVV.vvKWWWWwKWWK.......",  # 16
    "..uU..uuuVV..vvKWWWWwKwwK.......",  # 17
    "......uuuV...vvKWWWWwKKK........",  # 18
    "......UUu....vvKwwwwsK..........",  # 19
    ".....uuuu...VVVKKKKKKK..........",  # 20
    "....uuuuu..VVVvKWWWWwWK.........",  # 21
    "....uu.uu..VV.vKWWwKWWK.........",  # 22
    "...uu..uu.VV..vKWwK.KWwK........",  # 23
    "...uU..uu.vv..vKWwK..KWwK.......",  # 24
    "..uU...UU.vv..vKwsK..KwsK.......",  # 25
    "...............KKK....KKK.......",  # 26
    "________________________________",  # 27
    "___,___,___,___,___,___,___,____",  # 28
    "________________________________",  # 29
    "................................",  # 30
    "................................",  # 31
]


def build_pack_icon(out_size: int = 256) -> Image.Image:
    """Render the 32x32 Ghost Runner master and scale strictly nearest-neighbour."""
    assert len(GHOST_RUNNER_32) == 32
    master = Image.new("RGBA", (32, 32), (0, 0, 0, 255))
    for y, row in enumerate(GHOST_RUNNER_32):
        assert len(row) == 32, f"Row {y} width {len(row)} != 32"
        for x, ch in enumerate(row):
            master.putpixel((x, y), PALETTE[ch])
    return master.resize((out_size, out_size), resample=Image.Resampling.NEAREST)


def verify_png(path: Path) -> None:
    """Reopen generated PNG from disk and verify Minecraft pack_icon specs."""
    assert path.exists(), f"Missing file: {path}"
    with Image.open(path) as im:
        assert im.size == (256, 256), f"Expected 256x256, got {im.size}"
        assert im.mode == "RGBA", f"Expected RGBA, got {im.mode}"
        colors = im.getcolors(maxcolors=256)
        assert colors and len(colors) == len(PALETTE), f"Unexpected color count: {len(colors) if colors else 0}"
        print(f"  [PASS] {path} | {im.size[0]}x{im.size[1]} | {im.mode} | colors={len(colors)} | {path.stat().st_size:,} bytes")


def main():
    parser = argparse.ArgumentParser(description="Generate final Bedrock Mocap 256x256 pack_icon.png for BP and RP.")
    parser.add_argument("--project-root", default=DEFAULT_PROJECT_ROOT, help="Project root containing BP/ and RP/")
    args = parser.parse_args()

    root = Path(args.project_root)
    icon = build_pack_icon(256)

    targets = [root / "BP" / "pack_icon.png", root / "RP" / "pack_icon.png"]
    print("=== GENERATING & VERIFYING PACK ICONS ===")
    for t in targets:
        t.parent.mkdir(parents=True, exist_ok=True)
        icon.save(t, format="PNG")
        verify_png(t)
    print("=== ALL CHECKS PASSED ===")


if __name__ == "__main__":
    main()
