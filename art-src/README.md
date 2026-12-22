# Art source

Sprites and background were generated with Codex (`gpt-6.2-sol`) as fake pixel art and then snapped to a true 1x pixel grid with [Retro-Diffusion/pixel-art-fixer](https://github.com/Retro-Diffusion/pixel-art-fixer).

- `planes-sheet.png` → `planes-fixed.png` (64x64, four 32x32 biplane cells: red/blue/green/purple) → `client/sprites-planes.png`
- `pilot-sheet.png` → `pilot-sheet-fixed.png` (64x64, four 32x32 cells: standing, falling, open chute, popped chute) → `client/sprites-pilot.png`
- `background.png` → `background-fixed.png` (256x192) → `client/background.png`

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
