// The parts around the screen, drawn in the same pixels: sizes, icons, the soil below, stick and trigger.
import { PAL } from './art'
import { drawText } from './font'

const SCREEN = { w: 256, h: 192 }
/** The tallest and widest any menu gets, in pixels of the 8-bit kind. */
const MENU = { w: 232, h: 168 }

/**
 * Size everything from one 8-bit pixel. `--px` is a pixel of the screen, `--u` the same for menus and
 * controls, snapped to whole device pixels so their edges stay sharp.
 */
export function layout(ground: HTMLCanvasElement) {
  const { innerWidth: w, innerHeight: h } = window
  const dpr = window.devicePixelRatio || 1
  const tall = h > w
  const px = Math.min(w / SCREEN.w, h / (SCREEN.h + (tall ? MENU.h : 0)))
  const room = Math.min(w / MENU.w, (tall ? h - px * SCREEN.h : h) / MENU.h)
  const u = Math.max(1, Math.min(Math.round(px * dpr), Math.floor(room * dpr))) / dpr
  const set = (name: string, value: number) => document.documentElement.style.setProperty(name, `${value}px`)
  set('--px', px)
  set('--u', u)
  set('--tap', Math.max(22, Math.ceil(44 / u)) * u) // big enough for a thumb, still whole pixels
  drawGround(ground, Math.ceil(w / px), Math.ceil(Math.max(0, h - px * SCREEN.h) / px))
  return { u, roomForMenu: (tall ? h - px * SCREEN.h : h) / u }
}

/** The soil at the bottom of the screen runs on down, darker in steps. */
function drawGround(c: HTMLCanvasElement, w: number, h: number) {
  c.width = w
  c.height = Math.max(1, h)
  const ctx = c.getContext('2d')!
  const layers = [
    { to: 7, fill: '#a85830', speck: '#884028' },
    { to: 16, fill: '#7c3c24', speck: '#90482c' },
    { to: 28, fill: '#50241c', speck: '#602c20' },
    { to: Infinity, fill: '#241018', speck: '#30161c' },
  ]
  let from = 0
  // The same soil after every resize.
  let seed = 7
  const next = (n: number) => Math.floor((((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32) * n)
  for (const { to, fill, speck } of layers) {
    const bottom = Math.min(to, h)
    ctx.fillStyle = fill
    for (let x = 0; x < w; x += 4) ctx.fillRect(x, from ? from - next(3) : 0, 4, bottom)
    ctx.fillStyle = speck
    for (let i = (w * (bottom - from)) / 500; i > 0; i--) ctx.fillRect(next(w), from + next(Math.max(1, bottom - from)), 3 + next(9), 1)
    from = bottom
    if (from >= h) break
  }
}

/** Icons as rows of pixels, turned into crisp SVG that follows the text colour. */
function icon(...rows: string[]): string {
  const runs = rows.flatMap((row, y) => [...row.matchAll(/#+/g)].map((m) => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`))
  return `<svg viewBox="0 0 11 9" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="${runs.join('')}"/></svg>`
}
export const ICONS = {
  sound: icon('....#...#..', '...##....#.', '#####..#..#', '#####...#.#', '#####...#.#', '#####...#.#', '#####..#..#', '...##....#.', '....#...#..'),
  muted: icon('....#......', '...##......', '#####.#...#', '#####..#.#.', '#####...#..', '#####..#.#.', '#####.#...#', '...##......', '....#......'),
  chute: icon('...#####...', '.#########.', '###########', '#.#.###.#.#', '.#..#.#..#.', '..#.#.#.#..', '...#####...', '....###....', '....#.#....'),
  exit: icon('######.....', '#..........', '#......#...', '#......##..', '#..#######.', '#......##..', '#......#...', '#..........', '######.....'),
}

// ---- stick and trigger ----

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color
  for (let dy = -r; dy < r; dy++) {
    const half = Math.round(Math.sqrt(r * r - (dy + 0.5) ** 2))
    ctx.fillRect(x - half, y + dy, half * 2, 1)
  }
}

/** A round key: dark outline, lip below, lit face with a shine along the bottom and a glint on top. */
function key(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, c: { face: string; lit: string; lip: string; glint: string }, down: number) {
  disc(ctx, x, y + 4, r, PAL.ink)
  disc(ctx, x, y + down, r, PAL.ink)
  disc(ctx, x, y + 3, r - 1, c.lip)
  disc(ctx, x, y + down, r - 1, c.lit)
  // The face is the same disc minus its bottom rim, which stays lit.
  const half = (dy: number) => Math.round(Math.sqrt(Math.max(0, (r - 1) ** 2 - (dy + 0.5) ** 2)))
  ctx.fillStyle = c.face
  for (let dy = 1 - r; dy < r - 3; dy++) ctx.fillRect(x - Math.min(half(dy), half(dy + 2)), y + down + dy, Math.min(half(dy), half(dy + 2)) * 2, 1)
  ctx.fillStyle = c.glint
  const top = y + down - Math.round(r * 0.72)
  ctx.fillRect(x - Math.round(r * 0.45), top, Math.round(r * 0.5), 2)
  ctx.fillRect(x - Math.round(r * 0.6), top + 2, 3, 2)
}

export function drawControls({ pad, knob, fire }: { pad: HTMLCanvasElement; knob: HTMLCanvasElement; fire: HTMLCanvasElement }) {
  const base = pad.getContext('2d')!
  const mid = pad.width / 2
  disc(base, mid, mid, mid, PAL.ink)
  disc(base, mid, mid, mid - 2, PAL.slate)
  disc(base, mid, mid, mid - 4, '#1c1c28')
  base.fillStyle = PAL.grey
  for (let k = 0; k < 5; k++) {
    const [at, len] = [8 + k, 1 + k * 2]
    base.fillRect(mid - k - 0.5, at, len, 1)
    base.fillRect(mid - k - 0.5, pad.height - 1 - at, len, 1)
    base.fillRect(at, mid - k - 0.5, 1, len)
    base.fillRect(pad.width - 1 - at, mid - k - 0.5, 1, len)
  }
  // Two frames side by side: up and held.
  const steel = { face: '#c0c0cc', lit: PAL.white, lip: PAL.grey, glint: PAL.white }
  const brass = { face: PAL.yellow, lit: '#fcf0a0', lip: '#a87800', glint: PAL.white }
  key(knob.getContext('2d')!, 16, 15, 14, steel, 0)
  key(knob.getContext('2d')!, 48, 15, 14, brass, 0)
  const trigger = fire.getContext('2d')!
  const red = { face: PAL.red, lit: '#fc7858', lip: PAL.maroon, glint: '#fcc0b0' }
  const hot = { face: '#f84020', lit: '#fca890', lip: PAL.maroon, glint: '#fcc0b0' }
  key(trigger, 32, 31, 30, red, 0)
  key(trigger, 96, 31, 30, hot, 3)
  drawText(trigger, 'FIRE', 32, 28, { align: 'center', outline: PAL.maroon })
  drawText(trigger, 'FIRE', 96, 31, { align: 'center', outline: PAL.maroon })
}
