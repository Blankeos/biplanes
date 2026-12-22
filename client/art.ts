// 8-bit sprites drawn from pixel maps. Cached as tiny canvases and blitted crisp.
import type { Side } from '../shared/protocol'

export const PAL = {
  sky: '#5c94fc',
  skyDark: '#3c78e0',
  cloud: '#fcfcfc',
  cloudShade: '#b8e0fc',
  sun: '#fcd000',
  sunEdge: '#f88800',
  hillFar: '#007800',
  grass: '#00a800',
  grassLight: '#58d854',
  dirt: '#a44000',
  dirtDark: '#6c2c00',
  dirtLight: '#c86c30',
  black: '#101018',
  cream: '#fcfcfc',
  yellow: '#fcd000',
  red: '#d82800',
  redDark: '#881400',
  blue: '#0058f8',
  blueDark: '#0030a8',
  heart: '#e43b44',
  heartEmpty: '#30304a',
} as const

export const SIDE_COLORS: Record<Side, { main: string; dark: string; name: string }> = {
  0: { main: PAL.red, dark: PAL.redDark, name: 'RED' },
  1: { main: PAL.blue, dark: PAL.blueDark, name: 'BLUE' },
}

const PLANE: string[] = [
  '..........................',
  '..........................',
  '..RR......................',
  '..RRR.....WWWWWWWWWWW.....',
  '..RRRR....WWWWWWWWWWW.....',
  '..RRRR....W.........W.....',
  '..RRRRR...W.........W.....',
  '..RRRRRRRRRRRRRRRRRRRRR...',
  '.DRRRRRRRRRRRRRRRRRRRRRR..',
  '..RRRRRRRRRRRRRRRRRRRRR...',
  '..RRRR....W.........W.....',
  '..........WWWWWWWWWWW.....',
  '..........WWWWWWWWWWW.....',
  '..........W..W.....W......',
  '...........KK.....KK......',
]

const HEART: string[] = ['.RR.RR.', 'RRRRRRR', 'RRRRRRR', '.RRRRR.', '..RRR..', '...R...']

function pixels(grid: string[], map: Record<string, string>): HTMLCanvasElement {
  const w = Math.max(...grid.map((r) => r.length))
  const h = grid.length
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  for (let y = 0; y < h; y++) {
    const row = grid[y]!
    for (let x = 0; x < row.length; x++) {
      const col = map[row[x]!]
      if (!col) continue
      ctx.fillStyle = col
      ctx.fillRect(x, y, 1, 1)
    }
  }
  return c
}

const planeCache = new Map<string, HTMLCanvasElement>()

export function planeSprite(side: Side, frame: 0 | 1): HTMLCanvasElement {
  const key = `${side}:${frame}`
  const hit = planeCache.get(key)
  if (hit) return hit
  const c = SIDE_COLORS[side]
  const map: Record<string, string> = { R: c.main, D: c.dark, W: PAL.cream, K: PAL.black, Y: PAL.yellow }
  const sp = pixels(PLANE, map)
  const ctx = sp.getContext('2d')!
  // spinning propeller at the nose (x 24-25)
  ctx.fillStyle = PAL.yellow
  if (frame === 0) {
    ctx.fillRect(24, 2, 1, 11)
    ctx.fillStyle = PAL.cream
    ctx.fillRect(24, 6, 1, 3)
  } else {
    ctx.fillRect(25, 5, 1, 6)
    ctx.fillStyle = PAL.cream
    ctx.fillRect(25, 7, 1, 2)
  }
  planeCache.set(key, sp)
  return sp
}

export function drawPlane(ctx: CanvasRenderingContext2D, side: Side, dir: 1 | -1, frame: 0 | 1, x: number, y: number) {
  const sp = planeSprite(side, frame)
  const px = Math.round(x - sp.width / 2)
  const py = Math.round(y - sp.height / 2)
  if (dir === 1) {
    ctx.drawImage(sp, px, py)
  } else {
    ctx.save()
    ctx.translate(px + sp.width, py)
    ctx.scale(-1, 1)
    ctx.drawImage(sp, 0, 0)
    ctx.restore()
  }
}

export function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, filled: boolean) {
  const map: Record<string, string> = filled
    ? { R: PAL.heart }
    : { R: PAL.heartEmpty }
  const sp = pixels(HEART, map)
  ctx.drawImage(sp, Math.round(x), Math.round(y))
}

export function drawMiniPlane(ctx: CanvasRenderingContext2D, x: number, y: number, side: Side) {
  const c = SIDE_COLORS[side]
  // wings
  ctx.fillStyle = PAL.cream
  ctx.fillRect(x + 3, y, 12, 2)
  ctx.fillRect(x + 4, y + 6, 12, 2)
  // struts
  ctx.fillRect(x + 5, y + 2, 1, 4)
  ctx.fillRect(x + 12, y + 2, 1, 4)
  // fuselage
  ctx.fillStyle = c.main
  ctx.fillRect(x + 1, y + 3, 16, 3)
  ctx.fillStyle = c.dark
  ctx.fillRect(x + 1, y + 5, 16, 1)
  // tail
  ctx.fillStyle = c.main
  ctx.fillRect(x, y + 1, 2, 4)
  // prop
  ctx.fillStyle = PAL.yellow
  ctx.fillRect(x + 17, y + 1, 1, 6)
}
