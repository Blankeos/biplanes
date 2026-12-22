// Canvas renderer: everything is drawn on a 256x192 pixel grid and scaled up with image-rendering: pixelated.
import { HUD_H, WORLD, type BulletView, type Phase, type PilotView, type PlaneView, type Side } from '../shared/protocol'
import { SPAWNS } from '../shared/physics'
import { SIDE_COLORS, SIDE_LIST, bgImage, drawHeart, drawMiniPlane, drawPilot, drawPlane, PAL } from './art'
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

/** Draw left/right wrapped copies when a sprite sits near a side edge, so wrapping looks continuous. */
function wrapOffsets(x: number): number[] {
  const xs = [0]
  if (x < 18) xs.push(W)
  else if (x > W - 18) xs.push(-W)
  return xs
}

export class Renderer {
  constructor(private canvas: HTMLCanvasElement) {}

  private ctx() {
    const ctx = this.canvas.getContext('2d')
    if (ctx) ctx.imageSmoothingEnabled = false
    return ctx
  }

  draw(view: ViewState | null, localSide: Side, time: number, fx: Fx) {
    const ctx = this.ctx()
    if (!ctx) return
    ctx.imageSmoothingEnabled = false

    if (bgImage.complete && bgImage.naturalWidth) ctx.drawImage(bgImage, 0, 0)
    else {
      ctx.fillStyle = PAL.sky
      ctx.fillRect(0, 0, W, H)
    }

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
      for (const dx of wrapOffsets(p.x)) drawPlane(ctx, side, p.angle, frame, p.x + dx, p.y)
    }

    // bullets
    for (const b of view.bullets) {
      const c = SIDE_COLORS[b.side]
      const len = Math.hypot(b.vx, b.vy) || 1
      const ux = b.vx / len
      const uy = b.vy / len
      for (const dx of wrapOffsets(b.x)) {
        const bx = Math.round(b.x + dx)
        const by = Math.round(b.y)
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
      for (const dx of wrapOffsets(p.x)) {
        drawPilot(ctx, { ...p, x: p.x + dx, y: p.y }, time)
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
    const puA = -time * 2.1 + 2
    const pu = { x: 176 + Math.cos(puA) * 16, y: 146 + Math.sin(puA) * 16, ang: puA - Math.PI / 2 }
    drawPlane(ctx, 2, g.ang, (Math.floor(time * 30 + 1) % 2) as 0 | 1, g.x, g.y)
    drawPlane(ctx, 3, pu.ang, (Math.floor(time * 30) % 2) as 0 | 1, pu.x, pu.y)

    drawText(ctx, 'BIPLANES', W / 2, 30, { align: 'center', scale: 3, color: PAL.cream, outline: '#101018' })
    drawText(ctx, '2-4 PLAYER DOGFIGHT', W / 2, 60, { align: 'center', scale: 1, color: PAL.yellow, outline: '#101018' })
    if (Math.floor(time * 2) % 2 === 0) {
      drawText(ctx, 'FIRST TO 5 WINS', W / 2, 76, { align: 'center', scale: 1, color: PAL.cream, outline: '#101018' })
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
