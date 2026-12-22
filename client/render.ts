// Canvas renderer: everything is drawn on a 256x192 pixel grid and scaled up with image-rendering: pixelated.
import { GROUND_Y, HUD_H, PLAY, WORLD, type BulletView, type Phase, type PilotView, type PlaneView, type Side } from '../shared/protocol'
import { CRASH_Y, PLAY_H, SPAWNS } from '../shared/physics'
import { SIDE_COLORS, SIDE_LIST, drawHeart, drawMiniPlane, drawPilot, drawPlane, PAL } from './art'
import { drawText } from './font'
import type { Fx } from './fx'

export interface ViewState {
  phase: Phase
  count: number
  planes: PlaneView[]
  bullets: BulletView[]
  pilots: PilotView[]
  scores: number[]
  winner: Side | null
  connected: boolean[]
  active: boolean[]
}

const W = WORLD.w
const H = WORLD.h

const CLOUD = [
  '.....WWWW.......',
  '...WWWWWWWW.....',
  '..WWWWWWWWWWW...',
  '.WWWWWWWWWWWWWW.',
  'WWWWWWWWWWWWWWWW',
  '.SSSSSSSSSSSSSS.',
  '...SSSSSSSSSS...',
]
const CLOUD_MAP: Record<string, string> = { W: PAL.cloud, S: PAL.cloudShade }

const CLOUDS = [
  { base: 10, y: 34, speed: 4, scale: 1 },
  { base: 120, y: 58, speed: 7, scale: 2 },
  { base: 210, y: 28, speed: 3, scale: 1 },
  { base: 70, y: 96, speed: 5, scale: 1 },
  { base: 180, y: 112, speed: 6, scale: 1 },
  { base: 40, y: 128, speed: 3.5, scale: 1 },
]

function hill(x: number, cx: number, rx: number, h: number) {
  const t = (x - cx) / rx
  return Math.abs(t) >= 1 ? 0 : h * (1 - t * t)
}

function paintBackground(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false

  // sky
  ctx.fillStyle = PAL.sky
  ctx.fillRect(0, 0, W, H)

  // sun (pixel circle)
  const sx = 214
  const sy = 36
  const sr = 11
  for (let dy = -sr; dy <= sr; dy++) {
    const hw = Math.floor(Math.sqrt(sr * sr - dy * dy))
    ctx.fillStyle = dy > 4 ? PAL.sunEdge : PAL.sun
    ctx.fillRect(sx - hw, sy + dy, hw * 2, 1)
  }

  // low far hills along the horizon
  for (let x = 0; x < W; x++) {
    const h = Math.max(hill(x, 40, 78, 26), hill(x, 160, 92, 32), hill(x, 250, 72, 22))
    const top = Math.round((GROUND_Y - h) / 2) * 2
    if (top < GROUND_Y) {
      ctx.fillStyle = PAL.hillFar
      ctx.fillRect(x, top, 1, GROUND_Y - top)
    }
  }

  // ground: grass strip + dirt
  ctx.fillStyle = PAL.grass
  ctx.fillRect(0, GROUND_Y, W, 9)
  ctx.fillStyle = PAL.grassLight
  ctx.fillRect(0, GROUND_Y, W, 2)
  for (let x = 3; x < W; x += 9) {
    const off = (x * 7) % 5
    ctx.fillStyle = PAL.grassLight
    ctx.fillRect(x + off, GROUND_Y - 1, 1, 1)
    ctx.fillStyle = PAL.grass
    ctx.fillRect(x + off + 4, GROUND_Y + 2, 2, 1)
  }
  const dirtY = GROUND_Y + 9
  ctx.fillStyle = PAL.dirt
  ctx.fillRect(0, dirtY, W, H - dirtY)
  ctx.fillStyle = PAL.dirtLight
  ctx.fillRect(0, dirtY, W, 1)
  ctx.fillStyle = PAL.dirtDark
  for (let row = 0; row < 2; row++) {
    const y = dirtY + 5 + row * 6
    ctx.fillRect(0, y, W, 1)
    for (let x = (row % 2) * 8; x < W; x += 16) ctx.fillRect(x, y, 1, 5)
  }

  // small trees along the horizon
  const tree = (tx: number, th: number) => {
    ctx.fillStyle = PAL.dirtDark
    ctx.fillRect(tx - 1, GROUND_Y - th * 0.35, 3, th * 0.35)
    ctx.fillStyle = PAL.hillFar
    const base = GROUND_Y - th * 0.3
    ctx.fillRect(tx - 6, base - 3, 12, 3)
    ctx.fillRect(tx - 4, base - 7, 8, 4)
    ctx.fillRect(tx - 2, base - 10, 4, 3)
  }
  tree(22, 18)
  tree(118, 14)
  tree(236, 20)
  // bushes
  ctx.fillStyle = PAL.hillFar
  ctx.fillRect(72, GROUND_Y - 2, 12, 2)
  ctx.fillRect(75, GROUND_Y - 4, 6, 2)
  ctx.fillRect(188, GROUND_Y - 2, 10, 2)
  ctx.fillRect(191, GROUND_Y - 4, 4, 2)

  return c
}

/** Draw something at its wrapped copies when it sits near an edge, so wrapping looks continuous. */
function wrapOffsets(x: number, y: number, vertical = true): { dx: number; dy: number }[] {
  const xs = [0]
  if (x < 18) xs.push(W)
  else if (x > W - 18) xs.push(-W)
  const ys = [0]
  if (vertical) {
    // Top wraps to just above the ground; the bottom is solid, so no ghost copy there.
    if (y < PLAY.y0 + 18) ys.push(PLAY_H)
  }
  const out: { dx: number; dy: number }[] = []
  for (const dx of xs) for (const dy of ys) out.push({ dx, dy })
  return out
}

export class Renderer {
  private bg: HTMLCanvasElement | null = null

  constructor(private canvas: HTMLCanvasElement) {}

  private ctx() {
    const ctx = this.canvas.getContext('2d')
    if (ctx) ctx.imageSmoothingEnabled = false
    return ctx
  }

  private drawClouds(ctx: CanvasRenderingContext2D, time: number) {
    for (const cl of CLOUDS) {
      const span = W + 100
      const x = (((cl.base + time * cl.speed) % span) + span) % span - 40
      const s = cl.scale
      for (let row = 0; row < CLOUD.length; row++) {
        const line = CLOUD[row]!
        for (let col = 0; col < line.length; col++) {
          const color = CLOUD_MAP[line[col]!]
          if (!color) continue
          ctx.fillStyle = color
          ctx.fillRect(Math.round(x + col * s), Math.round(cl.y + row * s), s, s)
        }
      }
    }
  }

  draw(view: ViewState | null, localSide: Side, time: number, fx: Fx) {
    const ctx = this.ctx()
    if (!ctx) return
    if (!this.bg) this.bg = paintBackground()
    ctx.imageSmoothingEnabled = false

    ctx.drawImage(this.bg, 0, 0)
    this.drawClouds(ctx, time)

    if (!view || view.phase === 'wait') {
      this.drawTitle(ctx, time)
      return
    }

    // smoke trails behind the planes
    fx.drawSmoke(ctx)

    ctx.save()
    if (fx.shake > 0.2) {
      const s = Math.ceil(fx.shake)
      ctx.translate(Math.round((Math.random() * 2 - 1) * s * 0.6), Math.round((Math.random() * 2 - 1) * s * 0.6))
    }

    // planes
    for (const side of SIDE_LIST) {
      const p = view.planes[side]
      if (!p || !p.active) continue
      if (!p.alive) {
        if (view.phase === 'play') {
          const sp = SPAWNS[side]
          if (Math.floor(time * 8) % 2 === 0) {
            drawText(ctx, 'RESPAWN', sp.x, sp.y - 8, { align: 'center', color: SIDE_COLORS[side].light })
            drawText(ctx, `${Math.max(0, Math.ceil(p.respawn))}`, sp.x, sp.y + 2, { align: 'center', color: PAL.cream, scale: 2 })
          }
        }
        continue
      }
      if (p.invuln > 0 && Math.floor(time * 18) % 2 === 0) continue
      const frame = (Math.floor(time * 30) % 2) as 0 | 1
      for (const off of wrapOffsets(p.x, p.y)) drawPlane(ctx, side, p.angle, frame, p.x + off.dx, p.y + off.dy)
    }

    // bullets
    for (const b of view.bullets) {
      const c = SIDE_COLORS[b.side]
      const len = Math.hypot(b.vx, b.vy) || 1
      const ux = b.vx / len
      const uy = b.vy / len
      for (const off of wrapOffsets(b.x, b.y, false)) {
        const bx = Math.round(b.x + off.dx)
        const by = Math.round(b.y + off.dy)
        ctx.fillStyle = c.main
        for (let k = 2; k <= 5; k++) ctx.fillRect(Math.round(bx - ux * k), Math.round(by - uy * k), 1, 1)
        ctx.fillStyle = PAL.cream
        ctx.fillRect(bx - 1, by - 1, 2, 2)
        ctx.fillStyle = PAL.yellow
        ctx.fillRect(Math.round(bx + ux), Math.round(by + uy), 1, 1)
      }
    }

    // pilots + parachutes
    for (const p of view.pilots) {
      for (const off of wrapOffsets(p.x, p.y, false)) {
        drawPilot(ctx, { ...p, x: p.x + off.dx, y: p.y + off.dy }, time)
      }
    }

    // fireballs + embers in front
    fx.drawBoom(ctx)
    ctx.restore()

    fx.drawFlash(ctx, 0, HUD_H, W, H - HUD_H)

    this.drawHud(ctx, view, localSide, time)

    if (view.phase === 'count') {
      if (view.count > 0.55) {
        drawText(ctx, 'READY', W / 2, 82, { align: 'center', scale: 3, color: PAL.cream })
      } else {
        drawText(ctx, 'FIGHT!', W / 2, 82, { align: 'center', scale: 3, color: PAL.yellow })
      }
    }
  }

  private drawTitle(ctx: CanvasRenderingContext2D, time: number) {
    // four biplanes showing off their loops
    const span = W + 90
    const rx = ((time * 42 + 20) % span) - 45
    const ry = 110 + Math.round(Math.sin(time * 2.2) * 6)
    drawPlane(ctx, 0, 0, (Math.floor(time * 30) % 2) as 0 | 1, rx, ry)
    const bx = W + 45 - ((time * 36 + 100) % span)
    const by = 128 + Math.round(Math.sin(time * 1.9 + 1) * 6)
    drawPlane(ctx, 1, Math.PI, (Math.floor(time * 30 + 1) % 2) as 0 | 1, bx, by)
    // green + purple loop in place
    const loop = (cx: number, cy: number, r: number, a: number) => ({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, ang: a + Math.PI / 2 })
    const g = loop(82, 146, 16, time * 2.4)
    const pu = loop(176, 146, 16, -time * 2.1 + 2)
    drawPlane(ctx, 2, g.ang, (Math.floor(time * 30 + 1) % 2) as 0 | 1, g.x, g.y)
    drawPlane(ctx, 3, pu.ang, (Math.floor(time * 30) % 2) as 0 | 1, pu.x, pu.y)

    drawText(ctx, 'BIPLANES', W / 2, 30, { align: 'center', scale: 3, color: PAL.cream })
    drawText(ctx, '2-4 PLAYER DOGFIGHT', W / 2, 60, { align: 'center', scale: 1, color: PAL.yellow })
    if (Math.floor(time * 2) % 2 === 0) {
      drawText(ctx, 'FIRST TO 5 WINS', W / 2, 76, { align: 'center', scale: 1, color: PAL.cream })
    }
  }

  private drawHud(ctx: CanvasRenderingContext2D, view: ViewState, localSide: Side, time: number) {
    ctx.fillStyle = 'rgba(16,16,24,0.55)'
    ctx.fillRect(0, 0, W, HUD_H)

    const slots = SIDE_LIST.filter((s) => view.planes[s]?.active)
    if (!slots.length) return
    const slotW = W / slots.length
    slots.forEach((side, i) => {
      const p = view.planes[side]!
      const x0 = Math.round(i * slotW)
      const x1 = Math.round((i + 1) * slotW)
      if (side === localSide) {
        ctx.fillStyle = 'rgba(252,252,252,0.10)'
        ctx.fillRect(x0, 0, x1 - x0, HUD_H)
        ctx.fillStyle = PAL.yellow
        ctx.fillRect(x0 + 1, 0, x1 - x0 - 2, 2)
      }
      const start = x0 + Math.max(2, Math.round((slotW - 59) / 2))
      drawMiniPlane(ctx, start, 8, side)
      for (let k = 0; k < 3; k++) drawHeart(ctx, start + 21 + k * 9, 9, k < p.hp)
      drawText(ctx, `${view.scores[side] ?? 0}`, start + 49, 5, { scale: 2, color: PAL.cream })
    })

    if (!view.active[localSide] && (view.phase === 'play' || view.phase === 'count')) {
      if (Math.floor(time * 2) % 2 === 0) {
        drawText(ctx, 'SPECTATING', W / 2, 44, { align: 'center', scale: 2, color: PAL.cream })
      }
    }
  }
}
