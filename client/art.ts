// 8-bit sprites drawn from pixel maps. Cached as tiny canvases and blitted crisp.
import type { PilotView, Side } from '../shared/protocol'

export const PAL = {
  sky: '#5c94fc',
  skyDark: '#3c78e0',
  cloud: '#fcfcfc',
  cloudShade: '#b8e0fc',
  sun: '#fcd000',
  sunEdge: '#f88800',
  hillFar: '#007800',
  hillMid: '#00a800',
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
  green: '#00a800',
  greenDark: '#006400',
  purple: '#b800b8',
  purpleDark: '#700070',
  heart: '#e43b44',
  heartEmpty: '#30304a',
} as const

export const SIDE_COLORS: Record<Side, { main: string; dark: string; light: string; name: string }> = {
  0: { main: PAL.red, dark: PAL.redDark, light: '#ffd0c0', name: 'RED' },
  1: { main: PAL.blue, dark: PAL.blueDark, light: '#c8e0ff', name: 'BLUE' },
  2: { main: PAL.green, dark: PAL.greenDark, light: '#c8ffc8', name: 'GREEN' },
  3: { main: PAL.purple, dark: PAL.purpleDark, light: '#f4c8ff', name: 'PURPLE' },
}

export const SIDE_LIST: Side[] = [0, 1, 2, 3]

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

const DIR_STEPS = 32
const TAU = Math.PI * 2

export function drawPlane(ctx: CanvasRenderingContext2D, side: Side, angle: number, frame: 0 | 1, x: number, y: number) {
  const sp = planeSprite(side, frame)
  // Quantize to 32 headings so the rotation keeps the chunky 8-bit sprite feel.
  const q = Math.round(angle / (TAU / DIR_STEPS)) * (TAU / DIR_STEPS)
  ctx.save()
  ctx.translate(Math.round(x), Math.round(y))
  ctx.rotate(q)
  ctx.drawImage(sp, -13, -7)
  ctx.restore()
}

export function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, filled: boolean) {
  const map: Record<string, string> = filled ? { R: PAL.heart } : { R: PAL.heartEmpty }
  const sp = pixels(HEART, map)
  ctx.drawImage(sp, Math.round(x), Math.round(y))
}

export function drawMiniPlane(ctx: CanvasRenderingContext2D, x: number, y: number, side: Side) {
  const c = SIDE_COLORS[side]
  ctx.fillStyle = PAL.cream
  ctx.fillRect(x + 3, y, 12, 2)
  ctx.fillRect(x + 4, y + 6, 12, 2)
  ctx.fillRect(x + 5, y + 2, 1, 4)
  ctx.fillRect(x + 12, y + 2, 1, 4)
  ctx.fillStyle = c.main
  ctx.fillRect(x + 1, y + 3, 16, 3)
  ctx.fillStyle = c.dark
  ctx.fillRect(x + 1, y + 5, 16, 1)
  ctx.fillRect(x, y + 1, 2, 4)
  ctx.fillStyle = PAL.yellow
  ctx.fillRect(x + 17, y + 1, 1, 6)
}

/** The little pilot who bails out: flailing while falling, then swaying under a chute, then standing. */
export function drawPilot(ctx: CanvasRenderingContext2D, p: PilotView, time: number) {
  const c = SIDE_COLORS[p.side]
  const x = Math.round(p.x)
  const y = Math.round(p.y)

  if (p.chute) {
    // strings
    ctx.fillStyle = PAL.cream
    ctx.fillRect(x - 8, y - 18, 1, 6)
    ctx.fillRect(x + 8, y - 18, 1, 6)
    ctx.fillRect(x - 4, y - 18, 1, 4)
    ctx.fillRect(x + 4, y - 18, 1, 4)
    // canopy
    ctx.fillStyle = PAL.cream
    ctx.fillRect(x - 8, y - 25, 16, 1)
    ctx.fillRect(x - 11, y - 24, 22, 2)
    ctx.fillRect(x - 12, y - 22, 24, 3)
    ctx.fillRect(x - 10, y - 19, 20, 1)
    ctx.fillStyle = c.main
    ctx.fillRect(x - 3, y - 24, 6, 2)
    ctx.fillRect(x - 4, y - 22, 8, 3)
    ctx.fillRect(x - 3, y - 19, 6, 1)
    ctx.fillStyle = c.dark
    ctx.fillRect(x - 12, y - 22, 2, 2)
    ctx.fillRect(x + 10, y - 22, 2, 2)
  }

  // pilot body (feet at y)
  const flail = !p.chute && !p.landed ? Math.round(Math.sin(time * 16 + p.id) * 2) : 0
  if (!p.landed) {
    // arms up
    ctx.fillStyle = PAL.cream
    ctx.fillRect(x - 5, y - 10 + (p.chute ? 0 : flail), 2, 2)
    ctx.fillRect(x + 3, y - 10 - (p.chute ? 0 : flail), 2, 2)
    // legs
    ctx.fillStyle = c.dark
    ctx.fillRect(x - 2, y - 2 + (p.chute ? 0 : -flail), 2, 3)
    ctx.fillRect(x + 1, y - 2 - (p.chute ? 0 : flail), 2, 3)
  } else {
    ctx.fillStyle = c.dark
    ctx.fillRect(x - 2, y - 2, 2, 2)
    ctx.fillRect(x + 1, y - 2, 2, 2)
  }
  // torso
  ctx.fillStyle = c.main
  ctx.fillRect(x - 2, y - 7, 5, 5)
  // head / helmet
  ctx.fillStyle = c.light
  ctx.fillRect(x - 2, y - 10, 4, 3)
  ctx.fillStyle = PAL.black
  ctx.fillRect(x, y - 9, 2, 1)
  // scarf
  ctx.fillStyle = PAL.yellow
  ctx.fillRect(x - 4, y - 7, 2, 1)
}
