# Art source

Sprites and background were generated with Codex (`gpt-6.2-sol`) as fake pixel art and then snapped to a true 1x pixel grid with [Retro-Diffusion/pixel-art-fixer](https://github.com/Retro-Diffusion/pixel-art-fixer).

- `planes-sheet.png` → `planes-fixed.png` (64x64, four 32x32 biplane cells: red/blue/green/purple) → `client/sprites-planes.png`
- `pilot-sheet.png` → `pilot-sheet-fixed.png` (64x64, four 32x32 cells: standing, falling, open chute, popped chute) → `client/sprites-pilot.png`
- `pilot-land.png` → `pilot-land-fixed.png` (64x64, single tiny landed pilot + collapsed chute): no longer used. The pilot on foot, the hangar and the hearts are drawn in `client/art.ts`
- `hud-planes.png` → `hud-planes-fixed.png` (64x64, four 32x32 cells, trimmed 19x10 HUD icons) → `client/sprites-hud.png`
- `houses.png` → `houses-fixed.png` (64x64, four 32x32 cells, horizon houses) → `client/sprites-houses.png`
- `background.png` → `background-fixed.png` (256x192 with baked clouds + windsock flag). `background-noclouds.png` is the base with clouds removed (clouds live in `client/clouds.png` as a transparent layer so they can drift); the windsock flag is also removed there and animated in `client/render.ts`.
- `cover.png` → `cover-fixed.png` (the link preview's painting, without text) → `client/cover-v1.png`: `python art-src/cover.py` crops it to 240x126, sets the title in the game's own font and scales it by 5 to 1200x630. For a new picture raise the number, there and in `client/index.html`: chat apps cache it by name.

Fixer run (from the pixel-art-fixer repo's `python/` folder):

```py
import numpy as np
from PIL import Image
from pixelfixer import detect
from pixelfixer.reconstruct import reconstruct
rgba = np.array(Image.open(src).convert('RGBA'))
r = detect(rgba)
out = reconstruct(rgba, r['step_x'], r['step_y'], r['cols'], r['rows'])
Image.fromarray(out).save(dst)
```
