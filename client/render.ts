// Canvas renderer: everything is drawn on a 256x192 pixel grid and scaled up with image-rendering: pixelated.
import { GROUND_Y, HUD_H, SIDES, WORLD, type Side, type Snapshot, type World } from '../shared/protocol'
import { SPAWNS } from '../shared/physics'
import { HOUSE_SIZE, SIDE_COLORS, bgImage, cloudsImage, drawHeart, drawHouse, drawMiniPlane, drawPilot, drawPlane, PAL } from './art'
import { drawText } from './font'
import type { Fx } from './fx'

/** The rules part comes from the newest snapshot, the moving part from wherever we are between snapshots. */
export type ViewState = Omit<Snapshot, keyof World> & World

const W = WORLD.w
const H = WORLD.h

// Cloud sprites cut from the background sheet; each drifts at its own speed and wraps around.
const CLOUDS = [
  { sx: 21, sy: 35, w: 46, h: 18, speed: 5.0 },
  { sx: 112, sy: 43, w: 31, h: 12, speed: 2.4 },
  { sx: 162, sy: 73, w: 52, h: 20, speed: 6.5 },
  { sx: 62, sy: 83, w: 42, h: 16, speed: 4.2 },
  { sx: 9, sy: 112, w: 33, h: 13, speed: 2.0 },
  { sx: 115, sy: 114, w: 40, h: 15, speed: 3.8 },
]

/** Draw left/right wrapped copies when a sprite sits near a side edge, so wrapping looks continuous. */
function wrapOffsets(x: number): number[] {
  const xs = [0]
  if (x < 18) xs.push(W)
  else if (x > W - 18) xs.push(-W)
  return xs
}

interface Bird {
  x: number
  y: number
  vx: number
  vy: number
  phase: number
}

const BIRD_UP = ['#...#', '.#.#.', '..#..']
const BIRD_DOWN = ['..#..', '.#.#.', '#...#']

export class Renderer {
  private houses: { x: number; variant: number }[] = []
  private birds: Bird[] = []
  private flockTimer = 5
  private lastT = 0
  /** Planes roll upright a little after they turn around, so flying straight up never flickers. */
  private flipped = [false, true, false, false]

  constructor(private canvas: HTMLCanvasElement) {
    // A few random farmhouses along the horizon, like the original BT Biplanes.
    const left = [8, 32, 56].sort(() => Math.random() - 0.5).slice(0, 2)
    const right = [202, 226].sort(() => Math.random() - 0.5).slice(0, 1)
    this.houses = [...left, ...right].map((x) => ({ x, variant: Math.floor(Math.random() * 4) }))
  }

  private ctx() {
    const ctx = this.canvas.getContext('2d')
    if (ctx) ctx.imageSmoothingEnabled = false
    return ctx
  }

  private drawClouds(ctx: CanvasRenderingContext2D, time: number) {
    if (!cloudsImage.complete || !cloudsImage.naturalWidth) return
    for (const cl of CLOUDS) {
      const span = W + cl.w
      const x = ((((cl.sx + cl.w + time * cl.speed) % span) + span) % span) - cl.w
      ctx.drawImage(cloudsImage, cl.sx, cl.sy, cl.w, cl.h, Math.round(x), cl.sy, cl.w, cl.h)
    }
  }

  /** The windsock flag (the pole is baked into the background) flutters in the breeze. */
  private drawFlag(ctx: CanvasRenderingContext2D, time: number) {
    for (let k = 0; k < 9; k++) {
      const wave = Math.round(Math.sin(time * 9 - k * 0.9))
      ctx.fillStyle = k < 3 || k >= 6 ? '#f87838' : '#fcfcfc'
      ctx.fillRect(180 + k, 155 + wave, 1, 2)
    }
  }

  private drawHouses(ctx: CanvasRenderingContext2D, time: number) {
    for (const h of this.houses) {
      const top = drawHouse(ctx, h.variant, h.x, GROUND_Y)
      // chimney smoke drifting up from the cottage and the farmhouse
      if (h.variant === 0 || h.variant === 2) {
        const w = HOUSE_SIZE[h.variant]!.w
        const cx = h.x + w - 6
        for (let k = 0; k < 3; k++) {
          const ph = (time * 0.28 + k / 3) % 1
          ctx.save()
          ctx.globalAlpha = Math.max(0, 1 - ph) * 0.65
          ctx.fillStyle = '#d8d8e4'
          const px = cx + Math.sin(ph * 6 + k) * 2 + ph * 3
          const py = top - 1 - ph * 11
          ctx.fillRect(Math.round(px), Math.round(py), 2, 2)
          ctx.restore()
        }
      }
    }
  }

  private updateBirds(dt: number, time: number) {
    if (!this.birds.length) {
      this.flockTimer -= dt
      if (this.flockTimer <= 0) {
        const dir = Math.random() < 0.5 ? 1 : -1
        const n = 2 + Math.floor(Math.random() * 3)
        const baseY = 38 + Math.random() * 76
        const speed = 20 + Math.random() * 12
        for (let i = 0; i < n; i++) {
          const row = Math.ceil(i / 2) * 5 * (i % 2 ? 1 : -1)
          this.birds.push({
            x: (dir > 0 ? -12 : W + 12) - dir * (i * 7),
            y: baseY + (i === 0 ? 0 : row),
            vx: dir * speed,
            vy: 0,
            phase: i * 0.45 + Math.random(),
          })
        }
        this.flockTimer = 11 + Math.random() * 12
      }
    } else {
      for (const b of this.birds) {
        b.x += b.vx * dt
        b.y += Math.sin(time * 2.2 + b.phase) * 5 * dt
      }
      this.birds = this.birds.filter((b) => b.x > -20 && b.x < W + 20)
    }
  }

  private drawBirds(ctx: CanvasRenderingContext2D, time: number) {
    for (const b of this.birds) {
      const frame = Math.floor(time * 7 + b.phase) % 2 === 0 ? BIRD_UP : BIRD_DOWN
      ctx.fillStyle = '#101018'
      const bx = Math.round(b.x)
      const by = Math.round(b.y)
      for (let r = 0; r < frame.length; r++) {
        const row = frame[r]!
        for (let c = 0; c < row.length; c++) {
          if (row[c] === '#') ctx.fillRect(bx - 2 + c, by - 1 + r, 1, 1)
        }
      }
    }
  }

  draw(view: ViewState | null, localSide: Side, time: number, fx: Fx) {
    const ctx = this.ctx()
    if (!ctx) return
    ctx.imageSmoothingEnabled = false

    const dt = Math.max(0, Math.min(0.1, time - this.lastT))
    this.lastT = time
    this.updateBirds(dt, time)

    if (bgImage.complete && bgImage.naturalWidth) ctx.drawImage(bgImage, 0, 0)
    else {
      ctx.fillStyle = PAL.sky
      ctx.fillRect(0, 0, W, H)
    }
    this.drawFlag(ctx, time)
    this.drawHouses(ctx, time)
    this.drawClouds(ctx, time)
    this.drawBirds(ctx, time)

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
    for (const side of SIDES) {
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
      if (p.invuln > 0 && Math.floor(time * 12) % 2 === 0) continue
      const facing = Math.cos(p.angle)
      if (Math.abs(facing) > 0.15) this.flipped[side] = facing < 0
      for (const dx of wrapOffsets(p.x)) drawPlane(ctx, side, p.angle, p.x + dx, p.y, this.flipped[side])
      if (side === localSide && (view.phase === 'count' || p.invuln > 0)) this.drawYou(ctx, p.x, p.y, time)
    }

    // bullets
    for (const b of view.bullets) {
      const c = SIDE_COLORS[b.side]
      const ux = Math.cos(b.angle)
      const uy = Math.sin(b.angle)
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
        drawPilot(ctx, { ...p, x: p.x + dx, y: p.y })
      }
    }

    // fireballs + embers in front
    fx.drawBoom(ctx)
    fx.drawNotes(ctx)
    ctx.restore()

    fx.drawFlash(ctx, 0, HUD_H, W, H - HUD_H)

    this.drawHud(ctx, view, localSide, time)

    if (view.phase === 'count' && !view.paused) {
      if (view.count > 0.55) {
        drawText(ctx, 'READY', W / 2, 82, { align: 'center', scale: 3, color: PAL.cream })
      } else {
        drawText(ctx, 'FIGHT!', W / 2, 82, { align: 'center', scale: 3, color: PAL.yellow })
      }
    }
  }

  /** A bobbing marker over your own plane while you find it. */
  private drawYou(ctx: CanvasRenderingContext2D, x: number, y: number, time: number) {
    const top = Math.round(y - 27 + Math.sin(time * 6))
    drawText(ctx, 'YOU', x, top, { align: 'center', color: PAL.yellow, outline: PAL.black })
    ctx.fillStyle = PAL.yellow
    for (let k = 0; k < 3; k++) ctx.fillRect(Math.round(x) - 2 + k, top + 10 + k, 5 - k * 2, 1)
  }

  private drawTitle(ctx: CanvasRenderingContext2D, time: number) {
    // four biplanes showing off their loops
    const span = W + 90
    const rx = ((time * 42 + 20) % span) - 45
    const ry = 110 + Math.round(Math.sin(time * 2.2) * 6)
    drawPlane(ctx, 0, 0, rx, ry)
    const bx = W + 45 - ((time * 36 + 100) % span)
    const by = 128 + Math.round(Math.sin(time * 1.9 + 1) * 6)
    drawPlane(ctx, 1, Math.PI, bx, by)
    // green + purple loop in place
    const loop = (cx: number, cy: number, r: number, a: number) => ({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, ang: a + Math.PI / 2 })
    const g = loop(82, 146, 16, time * 2.4)
    const puA = -time * 2.1 + 2
    const pu = { x: 176 + Math.cos(puA) * 16, y: 146 + Math.sin(puA) * 16, ang: puA - Math.PI / 2 }
    drawPlane(ctx, 2, g.ang, g.x, g.y)
    drawPlane(ctx, 3, pu.ang, pu.x, pu.y)

    drawText(ctx, 'BIPLANES', W / 2, 30, { align: 'center', scale: 3, color: PAL.cream, outline: '#101018' })
    drawText(ctx, '2-4 PLAYER DOGFIGHT', W / 2, 60, { align: 'center', scale: 1, color: PAL.yellow, outline: '#101018' })
    if (Math.floor(time * 2) % 2 === 0) {
      drawText(ctx, 'FIRST TO 5 WINS', W / 2, 76, { align: 'center', scale: 1, color: PAL.cream, outline: '#101018' })
    }
  }

  private drawHud(ctx: CanvasRenderingContext2D, view: ViewState, localSide: Side, time: number) {
    ctx.fillStyle = 'rgba(16,16,24,0.55)'
    ctx.fillRect(0, 0, W, HUD_H)

    const slots = SIDES.filter((s) => view.planes[s]?.active)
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
      const start = x0 + Math.max(2, Math.round((slotW - 58) / 2))
      drawMiniPlane(ctx, start, 8, side)
      for (let k = 0; k < 3; k++) drawHeart(ctx, start + 21 + k * 9, 9, k < p.hp)
      drawText(ctx, `${view.scores[side] ?? 0}`, start + 48, 5, { scale: 2, color: PAL.cream })
    })

    if (!view.planes[localSide]!.active && (view.phase === 'play' || view.phase === 'count')) {
      if (Math.floor(time * 2) % 2 === 0) {
        drawText(ctx, 'SPECTATING', W / 2, 44, { align: 'center', scale: 2, color: PAL.cream })
      }
    }
  }
}
