// 8-bit sprites: four 32x32 biplane cells and four pilot poses generated as pixel art, snapped to a
// true grid with pixel-art-fixer, chroma-keyed from magenta and recolored per side at startup.
import { SIDES, type PilotView, type Side } from '../shared/protocol'
import planesUrl from './sprites-planes.png'
import pilotUrl from './sprites-pilot.png'
import bgUrl from './background.png'
import cloudsUrl from './clouds.png'
import hudUrl from './sprites-hud.png'
import housesUrl from './sprites-houses.png'
import pilotLandUrl from './sprites-pilot-land.png'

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
const cloudsImg = loadImg(cloudsUrl)
const hudImg = loadImg(hudUrl)
const housesImg = loadImg(housesUrl)
const landImg = loadImg(pilotLandUrl)

export const bgImage = new Image()
bgImage.src = bgUrl

export const cloudsImage = new Image()
cloudsImage.src = cloudsUrl

const planeSprites: HTMLCanvasElement[] = []
const pilotSprites: HTMLCanvasElement[][] = []
const hudSprites: HTMLCanvasElement[] = []
const landSprites: HTMLCanvasElement[] = []
const houseSprites: HTMLCanvasElement[] = []
const HOUSE_BOUNDS = [
  [7, 9, 18, 14],
  [6, 9, 20, 13],
  [7, 9, 18, 14],
  [7, 10, 18, 11],
] as const
export const HOUSE_SIZE = HOUSE_BOUNDS.map((b) => ({ w: b[2], h: b[3] }))

function hexRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
}

function cropCanvas(img: HTMLImageElement, sx: number, sy: number, sw: number, sh: number): HTMLCanvasElement | null {
  if (!img.naturalWidth) return null
  const c = document.createElement('canvas')
  c.width = sw
  c.height = sh
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  return c
}

function cellCanvas(img: HTMLImageElement, sx: number, sy: number): HTMLCanvasElement | null {
  return cropCanvas(img, sx, sy, 32, 32)
}

function keyMagenta(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d')!
  const d = ctx.getImageData(0, 0, c.width, c.height)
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
  const d = ctx.getImageData(0, 0, c.width, c.height)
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
  const himg = hudImgRef
  const oimg = housesImgRef
  const limg = landImgRef
  for (const side of SIDES) {
    const sx = (side % 2) * 32
    const sy = side >= 2 ? 32 : 0
    const pc = cellCanvas(pimg, sx, sy)
    if (pc) {
      keyMagenta(pc)
      planeSprites[side] = pc
    }
    // HUD icon: 19x10 crop from the 32x32 cell
    const hc = cropCanvas(himg, sx + 6, sy + 11, 19, 10)
    if (hc) {
      keyMagenta(hc)
      hudSprites[side] = hc
    }
    // landing pilot + collapsed chute: 20x9 crop from the single 64x64 sheet
    const lc = cropCanvas(limg, 22, 29, 20, 9)
    if (lc) {
      keyMagenta(lc)
      recolorPilot(lc, side)
      landSprites[side] = lc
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
  for (let i = 0; i < 4; i++) {
    const b = HOUSE_BOUNDS[i]!
    const hc = cropCanvas(oimg, (i % 2) * 32 + b[0], (i >= 2 ? 32 : 0) + b[1], b[2], b[3])
    if (hc) {
      keyMagenta(hc)
      houseSprites[i] = hc
    }
  }
}

let planesImgRef: HTMLImageElement
let pilotImgRef: HTMLImageElement
let hudImgRef: HTMLImageElement
let housesImgRef: HTMLImageElement
let landImgRef: HTMLImageElement

export const artReady: Promise<void> = Promise.all([planesImg, pilotImg, bgImg, cloudsImg, hudImg, housesImg, landImg])
  .then(([p, i, , , h, o, l]) => {
    planesImgRef = p
    pilotImgRef = i
    hudImgRef = h
    housesImgRef = o
    landImgRef = l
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

/** Which way up a plane heading along `angle` flies: it rolls to keep the pilot on top. */
export const isFlipped = (angle: number) => Math.cos(angle) < 0

export function drawPlane(ctx: CanvasRenderingContext2D, side: Side, angle: number, x: number, y: number, flipped = isFlipped(angle)) {
  const sp = planeSprites[side]
  if (!sp) return
  // Quantize to 32 headings so the rotation keeps the chunky 8-bit sprite feel.
  const q = Math.round(angle / (TAU / 32)) * (TAU / 32)
  ctx.save()
  ctx.translate(Math.round(x), Math.round(y))
  ctx.rotate(q)
  if (flipped) ctx.scale(1, -1)
  ctx.drawImage(sp, -16, -16)
  ctx.restore()
}

let hearts: { full: HTMLCanvasElement; empty: HTMLCanvasElement } | null = null
export function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, filled: boolean) {
  hearts ??= { full: pixels(HEART, { R: PAL.heart }), empty: pixels(HEART, { R: PAL.heartEmpty }) }
  ctx.drawImage(filled ? hearts.full : hearts.empty, Math.round(x), Math.round(y))
}

export function drawMiniPlane(ctx: CanvasRenderingContext2D, x: number, y: number, side: Side) {
  const sp = hudSprites[side]
  if (!sp) return
  ctx.drawImage(sp, Math.round(x), Math.round(y))
}

/** Draw one of the four horizon houses with its base at `baseY`; returns its top y. */
export function drawHouse(ctx: CanvasRenderingContext2D, variant: number, x: number, baseY: number): number {
  const sp = houseSprites[variant % 4]
  if (!sp) return baseY
  const top = Math.round(baseY) - sp.height
  ctx.drawImage(sp, Math.round(x), top)
  return top
}

// Bottom row of each 32x32 pilot cell (feet / anchor point) and the pose index in the sheet.
const PILOT_POSE = { standing: 0, falling: 1, chute: 2, popped: 3 } as const
const PILOT_BOTTOM = [23, 22, 29, 27] as const

/** The little pilot: flailing, swaying under a chute, popped chute, or standing after landing. */
export function drawPilot(ctx: CanvasRenderingContext2D, p: PilotView) {
  if (p.landed) {
    const land = landSprites[p.side]
    if (!land) return
    ctx.drawImage(land, Math.round(p.x) - 10, Math.round(p.y) - 9)
    return
  }
  const sideSprites = pilotSprites[p.side]
  if (!sideSprites) return
  const pose = p.popped ? PILOT_POSE.popped : p.chute ? PILOT_POSE.chute : PILOT_POSE.falling
  const sp = sideSprites[pose]
  if (!sp) return
  ctx.drawImage(sp, Math.round(p.x) - 16, Math.round(p.y) - PILOT_BOTTOM[pose]!)
}
