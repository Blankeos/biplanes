// 8-bit sprites: four 32x32 biplane cells and four pilot poses generated as pixel art, snapped to a
// true grid with pixel-art-fixer, chroma-keyed from magenta and recolored per side at startup.
import type { PilotView, Side } from '../shared/protocol'
import planesUrl from './sprites-planes.png'
import pilotUrl from './sprites-pilot.png'
import bgUrl from './background.png'

export const PAL = {
  sky: '#5c94fc',
  cloud: '#fcfcfc',
  yellow: '#fcd000',
  black: '#101018',
  cream: '#fcfcfc',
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

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(img)
    img.src = src
  })
}

const planesImg = loadImg(planesUrl)
const pilotImg = loadImg(pilotUrl)
const bgImg = loadImg(bgUrl)

export const bgImage = new Image()
bgImage.src = bgUrl

const planeSprites: HTMLCanvasElement[] = []
const pilotSprites: HTMLCanvasElement[][] = []

function hexRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
}

function cellCanvas(img: HTMLImageElement, sx: number, sy: number): HTMLCanvasElement | null {
  if (!img.naturalWidth) return null
  const c = document.createElement('canvas')
  c.width = 32
  c.height = 32
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, sx, sy, 32, 32, 0, 0, 32, 32)
  return c
}

function keyMagenta(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d')!
  const d = ctx.getImageData(0, 0, 32, 32)
  const a = d.data
  for (let i = 0; i < a.length; i += 4) {
    const r = a[i]!
    const g = a[i + 1]!
    const b = a[i + 2]!
    // Only the pure magenta key colour (#ff00ff), never the purple plane (#b800b8).
    if (r > 230 && g < 50 && b > 230) a[i + 3] = 0
  }
  ctx.putImageData(d, 0, 0)
}

/** Swap the red outfit accent in the pilot sheet for this side's colour (bright + dark shades). */
function recolorPilot(c: HTMLCanvasElement, side: Side) {
  const ctx = c.getContext('2d')!
  const d = ctx.getImageData(0, 0, 32, 32)
  const a = d.data
  const main = hexRgb(SIDE_COLORS[side].main)
  const dark = hexRgb(SIDE_COLORS[side].dark)
  for (let i = 0; i < a.length; i += 4) {
    const r = a[i]!
    const g = a[i + 1]!
    const b = a[i + 2]!
    if (a[i + 3] === 0) continue
    if (r > 120 && g < 110 && b < 110 && r > g + 50 && r > b + 50) {
      const c3 = r >= 170 ? main : dark
      a[i] = c3[0]
      a[i + 1] = c3[1]
      a[i + 2] = c3[2]
    }
  }
  ctx.putImageData(d, 0, 0)
}

function buildSprites() {
  const pimg = planesImgRef
  const iimg = pilotImgRef
  for (const side of SIDE_LIST) {
    const sx = (side % 2) * 32
    const sy = side >= 2 ? 32 : 0
    const pc = cellCanvas(pimg, sx, sy)
    if (pc) {
      keyMagenta(pc)
      planeSprites[side] = pc
    }
    // pilot cells: standing, falling, open chute, popped chute
    const cells = [
      [0, 0],
      [32, 0],
      [0, 32],
      [32, 32],
    ]
    const row: HTMLCanvasElement[] = []
    for (const [cx, cy] of cells) {
      const c = cellCanvas(iimg, cx!, cy!)
      if (c) {
        keyMagenta(c)
        recolorPilot(c, side)
      }
      row.push(c as HTMLCanvasElement)
    }
    pilotSprites[side] = row
  }
}

let planesImgRef: HTMLImageElement
let pilotImgRef: HTMLImageElement

export const artReady: Promise<void> = Promise.all([planesImg, pilotImg, bgImg])
  .then(([p, i]) => {
    planesImgRef = p
    pilotImgRef = i
    buildSprites()
  })
  .catch(() => {})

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

const TAU = Math.PI * 2

export function drawPlane(ctx: CanvasRenderingContext2D, side: Side, angle: number, _frame: 0 | 1, x: number, y: number) {
  const sp = planeSprites[side]
  if (!sp) return
  // Quantize to 32 headings so the rotation keeps the chunky 8-bit sprite feel.
  const q = Math.round(angle / (TAU / 32)) * (TAU / 32)
  ctx.save()
  ctx.translate(Math.round(x), Math.round(y))
  ctx.rotate(q)
  ctx.drawImage(sp, -16, -16)
  ctx.restore()
}

export function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, filled: boolean) {
  const map: Record<string, string> = filled ? { R: PAL.heart } : { R: PAL.heartEmpty }
  const sp = pixels(HEART, map)
  ctx.drawImage(sp, Math.round(x), Math.round(y))
}

export function drawMiniPlane(ctx: CanvasRenderingContext2D, x: number, y: number, side: Side) {
  const c = SIDE_COLORS[side]
  ctx.fillStyle = PAL.black
  ctx.fillRect(x + 1, y - 1, 17, 10)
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

// Bottom row of each 32x32 pilot cell (feet / anchor point) and the pose index in the sheet.
const PILOT_POSE = { standing: 0, falling: 1, chute: 2, popped: 3 } as const
const PILOT_BOTTOM = [23, 22, 29, 27] as const

/** The little pilot: flailing, swaying under a chute, popped chute, or standing after landing. */
export function drawPilot(ctx: CanvasRenderingContext2D, p: PilotView, _time: number) {
  const sideSprites = pilotSprites[p.side]
  if (!sideSprites) return
  const pose = p.landed ? PILOT_POSE.standing : p.popped ? PILOT_POSE.popped : p.chute ? PILOT_POSE.chute : PILOT_POSE.falling
  const sp = sideSprites[pose]
  if (!sp) return
  ctx.drawImage(sp, Math.round(p.x) - 16, Math.round(p.y) - PILOT_BOTTOM[pose]!)
}
