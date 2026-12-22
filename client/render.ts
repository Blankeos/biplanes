// Canvas renderer: everything is drawn on a 256x192 pixel grid and scaled up with image-rendering: pixelated.
import { WORLD, type BulletView, type Phase, type PlaneView, type Side } from '../shared/protocol'
import { drawHeart, drawMiniPlane, drawPlane, PAL, SIDE_COLORS } from './art'
import { drawText } from './font'
import type { Fx } from './fx'
import { spawnPoint } from '../shared/physics'

export interface ViewState {
  phase: Phase
  count: number
  planes: [PlaneView, PlaneView]
  bullets: BulletView[]
  scores: [number, number]
  winner: Side | null
  connected: [boolean, boolean]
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
  { base: 10, y: 22, speed: 4, scale: 1 },
  { base: 120, y: 46, speed: 7, scale: 2 },
  { base: 210, y: 16, speed: 3, scale: 1 },
  { base: 70, y: 68, speed: 5, scale: 1 },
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
  const sy = 34
  const sr = 11
  for (let dy = -sr; dy <= sr; dy++) {
    const hw = Math.floor(Math.sqrt(sr * sr - dy * dy))
    ctx.fillStyle = dy > 4 ? PAL.sunEdge : PAL.sun
    ctx.fillRect(sx - hw, sy + dy, hw * 2, 1)
  }

  // far rounded hills
  for (let x = 0; x < W; x++) {
    const h = Math.max(hill(x, 44, 74, 44), hill(x, 162, 86, 54), hill(x, 248, 70, 36))
    const top = Math.round((160 - h) / 2) * 2
    if (top < 160) {
      ctx.fillStyle = PAL.hillFar
      ctx.fillRect(x, top, 1, 160 - top)
    }
  }

  // ground: grass band + dirt
  ctx.fillStyle = PAL.grass
  ctx.fillRect(0, 160, W, 12)
  ctx.fillStyle = PAL.grassLight
  ctx.fillRect(0, 160, W, 2)
  // grass tufts
  for (let x = 3; x < W; x += 9) {
    const off = (x * 7) % 5
    ctx.fillStyle = PAL.grassLight
    ctx.fillRect(x + off, 159, 1, 1)
    ctx.fillStyle = PAL.grass
    ctx.fillRect(x + off + 4, 162, 2, 1)
    ctx.fillStyle = PAL.hillFar
    ctx.fillRect(x + off + 2, 165, 1, 1)
  }
  // dirt
  ctx.fillStyle = PAL.dirt
  ctx.fillRect(0, 172, W, H - 172)
  ctx.fillStyle = PAL.dirtLight
  ctx.fillRect(0, 172, W, 1)
  // strata / bricks
  ctx.fillStyle = PAL.dirtDark
  for (let row = 0; row < 3; row++) {
    const y = 177 + row * 6
    ctx.fillRect(0, y, W, 1)
    for (let x = (row % 2) * 8; x < W; x += 16) {
      ctx.fillRect(x, y, 1, 5)
    }
  }
  ctx.fillStyle = PAL.dirtLight
  for (let x = 6; x < W; x += 23) {
    ctx.fillRect(x, 181 + ((x * 3) % 5), 2, 1)
  }

  // trees
  const tree = (tx: number, th: number) => {
    ctx.fillStyle = PAL.dirtDark
    ctx.fillRect(tx - 1, 160 - th * 0.45, 3, th * 0.45)
    ctx.fillStyle = PAL.hillFar
    const base = 160 - th * 0.4
    ctx.fillRect(tx - 7, base - 4, 14, 4)
    ctx.fillRect(tx - 5, base - 9, 10, 5)
    ctx.fillRect(tx - 2, base - 13, 4, 4)
    ctx.fillStyle = PAL.grass
    ctx.fillRect(tx - 4, base - 8, 2, 2)
    ctx.fillRect(tx + 1, base - 3, 2, 2)
  }
  tree(22, 26)
  tree(118, 20)
  tree(236, 28)
  // bushes
  ctx.fillStyle = PAL.hillFar
  ctx.fillRect(72, 156, 14, 4)
  ctx.fillRect(75, 153, 8, 3)
  ctx.fillRect(188, 157, 12, 3)
  ctx.fillRect(191, 154, 6, 3)

  return c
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
          const ch = line[col]!
          const color = CLOUD_MAP[ch]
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

    ctx.save()
    if (fx.shake > 0.2) {
      const s = Math.ceil(fx.shake)
      ctx.translate(Math.round((Math.random() * 2 - 1) * s * 0.6), Math.round((Math.random() * 2 - 1) * s * 0.6))
    }

    // planes
    for (const side of [0, 1] as const) {
      const p = view.planes[side]
      if (!p.alive) {
        if (view.phase === 'play') {
          const sp = spawnPoint(side)
          if (Math.floor(time * 8) % 2 === 0) {
            drawText(ctx, 'RESPAWN', sp.x, sp.y - 8, { align: 'center', color: SIDE_COLORS[side].main === PAL.red ? '#ffd0c0' : '#c8e0ff' })
            drawText(ctx, `${Math.max(0, Math.ceil(p.respawn))}`, sp.x, sp.y + 2, { align: 'center', color: PAL.cream, scale: 2 })
          }
        }
        continue
      }
      if (p.invuln > 0 && Math.floor(time * 18) % 2 === 0) continue
      const frame = (Math.floor(time * 30) % 2) as 0 | 1
      drawPlane(ctx, side, p.dir, frame, p.x, p.y)
    }

    // bullets
    for (const b of view.bullets) {
      const dir = b.vx >= 0 ? 1 : -1
      const bx = Math.round(b.x)
      const by = Math.round(b.y)
      ctx.fillStyle = SIDE_COLORS[b.side].main
      ctx.fillRect(dir === 1 ? bx - 6 : bx + 2, by, 4, 1)
      ctx.fillStyle = PAL.cream
      ctx.fillRect(bx - 1, by - 1, 2, 2)
      ctx.fillStyle = PAL.yellow
      ctx.fillRect(bx - 1 + dir, by - 1, 1, 2)
    }

    fx.draw(ctx)
    ctx.restore()

    this.drawHud(ctx, view, localSide)

    if (view.phase === 'count') {
      if (view.count > 0.55) {
        drawText(ctx, 'READY', W / 2, 78, { align: 'center', scale: 3, color: PAL.cream })
      } else {
        drawText(ctx, 'FIGHT!', W / 2, 78, { align: 'center', scale: 3, color: PAL.yellow })
      }
    }
  }

  private drawTitle(ctx: CanvasRenderingContext2D, time: number) {
    // flyby
    const span = W + 90
    const rx = ((time * 42 + 20) % span) - 45
    const ry = 106 + Math.round(Math.sin(time * 2.2) * 6)
    drawPlane(ctx, 0, 1, (Math.floor(time * 30) % 2) as 0 | 1, rx, ry)
    const bx = W + 45 - ((time * 36 + 100) % span)
    const by = 124 + Math.round(Math.sin(time * 1.9 + 1) * 6)
    drawPlane(ctx, 1, -1, (Math.floor(time * 30 + 1) % 2) as 0 | 1, bx, by)

    drawText(ctx, 'BIPLANES', W / 2, 34, { align: 'center', scale: 3, color: PAL.cream })
    drawText(ctx, '2-PLAYER DOGFIGHT', W / 2, 64, { align: 'center', scale: 1, color: PAL.yellow })
    if (Math.floor(time * 2) % 2 === 0) {
      drawText(ctx, 'FIRST TO 5 WINS', W / 2, 80, { align: 'center', scale: 1, color: PAL.cream })
    }
  }

  private drawHud(ctx: CanvasRenderingContext2D, view: ViewState, localSide: Side) {
    // subtle dark strip behind the HUD
    ctx.fillStyle = 'rgba(16,16,24,0.45)'
    ctx.fillRect(0, 0, W, 24)

    // left (red / P1)
    drawMiniPlane(ctx, 6, 5, 0)
    for (let i = 0; i < 3; i++) drawHeart(ctx, 27 + i * 9, 7, i < view.planes[0].hp)
    // right (blue / P2)
    drawMiniPlane(ctx, W - 24, 5, 1)
    for (let i = 0; i < 3; i++) drawHeart(ctx, W - 33 - i * 9, 7, i < view.planes[1].hp)

    // score in the middle
    const s0 = `${view.scores[0]}`
    const s1 = `${view.scores[1]}`
    drawText(ctx, s0, W / 2 - 12, 5, { align: 'right', scale: 2, color: PAL.cream })
    drawText(ctx, '-', W / 2, 8, { align: 'center', scale: 1, color: PAL.yellow })
    drawText(ctx, s1, W / 2 + 12, 5, { align: 'left', scale: 2, color: PAL.cream })

    // who am I
    const col = SIDE_COLORS[localSide].main === PAL.red ? '#ffd0c0' : '#c8e0ff'
    if (localSide === 0) drawText(ctx, 'YOU', 6, 15, { color: col })
    else drawText(ctx, 'YOU', W - 6, 15, { align: 'right', color: col })
  }
}
