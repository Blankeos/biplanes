"""Builds the link preview: the fixed painting on a 240x126 grid, the title in the game's font, times five.

usage, from the repo root: python art-src/cover.py   (needs pillow and bun)
"""
import subprocess
from PIL import Image

W, H, SCALE = 240, 126, 5
# Where the 240x126 window sits on the fixed painting.
LEFT, TOP = 13, 17
INK = (16, 16, 24)
GOLD = [(252, 252, 252), (252, 252, 252), (252, 208, 0), (252, 152, 56), (216, 40, 0)]


def write(img, text, scale, y, colors, drop):
    rows = subprocess.check_output(['bun', 'art-src/cover-text.ts', text, str(scale)], text=True).split()
    tall = 7 * scale  # the font leaves its last row and column empty
    left = (W - len(rows[0]) + scale) // 2
    on = [(x, r) for r, row in enumerate(rows) for x, c in enumerate(row) if c == '1']
    for dy in range(-1, 2 + drop):
        for dx in (-1, 0, 1):
            for x, r in on:
                img.putpixel((left + x + dx, y + r + dy), INK)
    for x, r in on:
        img.putpixel((left + x, y + r), colors[min(len(colors) - 1, r * len(colors) // tall)])


art = Image.open('art-src/cover-fixed.png').convert('RGB').crop((LEFT, TOP, LEFT + W, TOP + H))
# The painter's near-identical blues and greys become a few flat colours, like the sprites.
art = art.quantize(32, method=Image.Quantize.MAXCOVERAGE, kmeans=4, dither=Image.Dither.NONE).convert('RGB')
write(art, 'BIPLANES', 3, 6, GOLD, 2)
big = art.resize((W * SCALE, H * SCALE), Image.NEAREST)
big.quantize(256, dither=Image.Dither.NONE).save('client/cover-v1.png', optimize=True)
