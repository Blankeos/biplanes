// Sprites: pixel art sheets keyed from magenta, then recoloured and marked per side at startup.
import { HANGAR } from '../shared/physics'
import { GROUND_Y, SIDES, type PilotView, type Side } from '../shared/protocol'
import backgroundUrl from './background.png'
import cloudsUrl from './clouds.png'
import housesUrl from './sprites-houses.png'
import hudUrl from './sprites-hud.png'
import pilotUrl from './sprites-pilot.png'
import planesUrl from './sprites-planes.png'

export const PAL = {
  ink: '#101018',
  white: '#fcfcfc',
  ice: '#bcdcfc',
  sky: '#5c94fc',
  yellow: '#fcd000',
  amber: '#fc9838',
  red: '#d82800',
  maroon: '#881400',
  grey: '#787888',
  slate: '#404050',
} as const

export const SIDE_COLORS: Record<Side, { main: string; dark: string; light: string; name: string }> = {
  0: { main: PAL.red, dark: PAL.maroon, light: '#fca890', name: 'RED' },
  1: { main: '#0058f8', dark: '#0030a8', light: '#9cc8fc', name: 'BLUE' },
  2: { main: '#00a800', dark: '#006400', light: '#90e890', name: 'GREEN' },
  3: { main: '#b800b8', dark: '#700070', light: '#f0a8fc', name: 'PURPLE' },
}

/** Each side paints its white wings its own way, so nobody has to tell planes apart by colour. */
const WING_MARK: Record<Side, (x: number) => boolean> = {
  0: () => false, // plain
  1: (x) => x % 4 < 2, // stripes
  2: (x) => x >= 7, // half
  3: () => true, // solid
}

type Sprite = HTMLCanvasElement

function sheet(w: number, h: number): [Sprite, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = src
  return img.decode().then(() => img)
}

/** Cut a rectangle out of a sheet, drop its magenta (only #ff00ff, never the purple plane) and edit its pixels. */
function cut(img: HTMLImageElement, sx: number, sy: number, w: number, h: number, edit?: (px: Uint8ClampedArray, x: number, y: number) => void): Sprite {
  const [c, ctx] = sheet(w, h)
  ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h)
  for (let i = 0; i < w * h; i++) {
    const px = data.data.subarray(i * 4, i * 4 + 4)
    if (px[0]! > 230 && px[1]! < 50 && px[2]! > 230) px[3] = 0
    else if (px[3]) edit?.(px, i % w, Math.floor(i / w))
  }
  ctx.putImageData(data, 0, 0)
  return c
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const isWhite = (px: Uint8ClampedArray) => px[0]! > 240 && px[1]! > 240 && px[2]! > 240

/** Paint this side's mark on the two wings, which start at column `left` in the given rows. */
const markWings = (side: Side, left: number, rows: number[]) => (px: Uint8ClampedArray, x: number, y: number) => {
  if (rows.includes(y) && isWhite(px) && WING_MARK[side](x - left)) px.set(rgb(SIDE_COLORS[side].main))
}

/** The pilot sheet is drawn in red: swap both shades for this side's colours. */
const dressPilot = (side: Side) => (px: Uint8ClampedArray) => {
  const [r, g, b] = px as unknown as [number, number, number]
  if (r > 120 && g < 110 && b < 110 && r > g + 50 && r > b + 50) px.set(rgb(r >= 170 ? SIDE_COLORS[side].main : SIDE_COLORS[side].dark))
}

// The poses in the pilot sheet, and the lowest row each one uses (feet).
const POSES = { falling: { sx: 32, sy: 0, bottom: 22 }, chute: { sx: 0, sy: 32, bottom: 29 }, popped: { sx: 32, sy: 32, bottom: 27 } }
type Pose = keyof typeof POSES
const HOUSES = [
  [7, 9, 18, 14],
  [38, 9, 20, 13],
  [7, 41, 18, 14],
  [39, 42, 18, 11],
] as const

/** The painting has one runway in the middle. Lay it across the sides instead, so it leads to the middle from both ends. */
function airfield(painting: HTMLImageElement): Sprite {
  const [c, ctx] = sheet(256, 192)
  const lay = (from: number, w: number, to: number) => ctx.drawImage(painting, from, 166, w, 7, to, 166, w, 7)
  ctx.drawImage(painting, 0, 0)
  for (const to of [88, 128]) lay(182, 40, to) // grass
  for (const to of [0, 196]) lay(92, 60, to) // tarmac
  lay(166, 2, 60)
  lay(88, 2, 194)
  return c
}

/** An arched steel hangar with the lights on, exactly as big as the one planes crash into. */
function buildHangar(): Sprite {
  const w = HANGAR.half * 2
  const h = GROUND_Y - HANGAR.top
  const [c, ctx] = sheet(w, h)
  const arch = (y: number, r: number) => Math.round(Math.sqrt(Math.max(0, 1 - ((10 - Math.min(10, y)) / 10.5) ** 2)) * r)
  const row = (y: number, half: number, color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(w / 2 - half, y, half * 2, 1)
  }
  for (let y = 0; y < h; y++) row(y, y ? arch(y, w / 2) : 5, PAL.ink)
  for (let y = 1; y < h; y++) row(y, arch(y, w / 2) - 1, y < 3 ? '#fce0a8' : y < 5 ? PAL.amber : '#d87028')
  for (let y = 7; y < h; y++) row(y, Math.min(9, arch(y - 5, 10)), PAL.ink)
  for (let y = 9; y < h; y++) row(y, 8, y < 11 ? '#584838' : '#382c30')
  // A lamp, and the light it throws on the floor.
  ctx.fillStyle = PAL.yellow
  ctx.fillRect(w / 2 - 1, 9, 2, 2)
  row(h - 2, 4, '#a87800')
  row(h - 1, 6, PAL.yellow)
  return c
}

function build([background, clouds, houses, hud, pilot, planes]: HTMLImageElement[]) {
  const perSide = <T>(make: (side: Side, sx: number, sy: number) => T) => SIDES.map((s) => make(s, (s % 2) * 32, s >= 2 ? 32 : 0))
  return {
    background: airfield(background!),
    hangar: buildHangar(),
    clouds: clouds!,
    // Dimmed to the green of the hills: far away, and nothing to fly around.
    houses: HOUSES.map(([x, y, w, h]) => cut(houses!, x, y, w, h, (px) => rgb('#286c44').forEach((c, i) => (px[i] = Math.round(px[i]! * 0.4 + c * 0.6))))),
    /** Two propeller frames, then an all-white one for the moment a plane is hit. */
    planes: perSide((side, sx, sy) => {
      const mark = markWings(side, 13, [9, 10, 17, 18])
      return [
        cut(planes!, sx, sy, 32, 32, mark),
        cut(planes!, sx, sy, 32, 32, (px, x, y) => (x >= 28 && (y < 14 || y > 18) ? (px[3] = 0) : mark(px, x, y))),
        cut(planes!, sx, sy, 32, 32, (px) => px.fill(252, 0, 3)),
      ]
    }),
    icons: perSide((side, sx, sy) => cut(hud!, sx + 6, sy + 11, 19, 10, markWings(side, 4, [1, 8]))),
    /** On foot, facing right: standing, then two steps of a run. */
    onFoot: SIDES.map((side) => {
      const { main, dark } = SIDE_COLORS[side]
      const colors = { o: PAL.ink, r: main, d: dark, s: '#f8b878', W: PAL.white }
      return LEGS.map((legs) => pixels([...RUNNER, ...legs], colors))
    }),
    pilots: perSide((side) => {
      const pose = (p: Pose) => cut(pilot!, POSES[p].sx, POSES[p].sy, 32, 32, dressPilot(side))
      return { falling: pose('falling'), chute: pose('chute'), popped: pose('popped') }
    }),
    heart: pixels(HEART, { o: PAL.ink, R: '#e43b44', W: PAL.white }),
    noHeart: pixels(HEART, { o: PAL.ink, R: PAL.slate, W: PAL.slate }),
  }
}

/** Filled in by loadArt(), before the first frame. */
export let art: ReturnType<typeof build>
export async function loadArt() {
  art = build(await Promise.all([backgroundUrl, cloudsUrl, housesUrl, hudUrl, pilotUrl, planesUrl].map(loadImage)))
}

const RUNNER = ['..oooo..', '.orrrro.', '.odosso.', '.oWWWo..', '.orrrso.', '.odrro..', '..oooo..']
const LEGS = [
  ['..oooo..', '..o..o..', '..o..o..', '..oo.oo.'],
  ['..ooooo.', '.oo..oo.', 'oo....oo', 'o.......'],
  ['...oo...', '...oo...', '..oo....', '...oo...'],
]

const HEART = ['.oo.oo.', 'oRRoRRo', 'oWRRRRo', 'oRRRRRo', '.oRRRo.', '..oRo..', '...o...']

function pixels(grid: string[], colors: Record<string, string>): Sprite {
  const [c, ctx] = sheet(grid[0]!.length, grid.length)
  grid.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (!colors[ch]) return
      ctx.fillStyle = colors[ch]
      ctx.fillRect(x, y, 1, 1)
    }),
  )
  return c
}

const HEADING = (Math.PI * 2) / 32

/** `flipped` rolls the plane over, to keep the pilot on top when it flies left. */
export function drawPlane(ctx: CanvasRenderingContext2D, side: Side, angle: number, x: number, y: number, flipped: boolean, frame: 0 | 1 | 2) {
  ctx.save()
  ctx.translate(Math.round(x), Math.round(y))
  ctx.rotate(Math.round(angle / HEADING) * HEADING) // 32 headings: chunky, like hand-drawn frames
  if (flipped) ctx.scale(1, -1)
  ctx.drawImage(art.planes[side]![frame]!, -16, -16)
  ctx.restore()
}

/** The little pilot: tumbling, swaying under the chute, or on foot. */
export function drawPilot(ctx: CanvasRenderingContext2D, p: PilotView, time: number) {
  const x = Math.round(p.x)
  const y = Math.round(p.y)
  if (p.dead) return
  if (!p.landed) {
    const pose: Pose = p.popped ? 'popped' : p.chute ? 'chute' : 'falling'
    return ctx.drawImage(art.pilots[p.side]![pose], x - 16, y - POSES[pose].bottom)
  }
  ctx.save()
  ctx.translate(x, y - 11)
  if (p.vx < 0) ctx.scale(-1, 1)
  ctx.drawImage(art.onFoot[p.side]![p.vx ? 1 + (Math.floor(time * 10) % 2) : 0]!, -4, 0)
  ctx.restore()
}
