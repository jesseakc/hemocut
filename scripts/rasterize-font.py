#!/usr/bin/env python3
"""Rasterize Press Start 2P (SIL OFL 1.1) onto its native 8x8 pixel grid.

Writes shared/font8-pressstart2p.json with 95 glyphs (ASCII 32..126), 8 rows
each, bit 0 = leftmost pixel. Requires Pillow (python3 -m pip install pillow).
Run from the repo root: python3 scripts/rasterize-font.py
Then run: node scripts/gen-font.mjs
"""
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONT_PATH = ROOT / "shared" / "PressStart2P-Regular.ttf"
OUT = ROOT / "shared" / "font8-pressstart2p.json"

font = ImageFont.truetype(str(FONT_PATH), 8)
rows = []
for code in range(32, 127):
    img = Image.new("L", (8, 8), 0)
    ImageDraw.Draw(img).text((0, 0), chr(code), font=font, fill=255)
    glyph = []
    for y in range(8):
        bits = 0
        for x in range(8):
            if img.getpixel((x, y)) > 110:
                bits |= 1 << x
        glyph.append(bits)
    rows.append(glyph)
assert len(rows) == 95
assert all(any(g) for c, g in zip(range(32, 127), rows) if c != 32)
OUT.write_text(json.dumps({"first": 32, "count": 95, "font": "Press Start 2P", "license": "SIL OFL 1.1", "rows": rows}) + "\n")
print(f"rasterized 95 glyphs -> {OUT.relative_to(ROOT)}")
