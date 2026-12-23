// Pixel particles, smoke trails and big red explosions. Purely visual; triggered on each phone.
import type { Side } from '../shared/protocol'
import { normAngle } from '../shared/physics'
import { drawText } from './font'

const calm = matchMedia('(prefers-reduced-motion: reduce)')

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  color: string
  size: number
  gravity: number
}

interface Puff {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  size: number
  color: string
  alpha: number
}

interface Blast {
  x: number
  y: number
  age: number
  max: number
  radius: number
}

/** "+1" floating up from where a point was won. */
interface Note {
  x: number
  y: number
  life: number
  text: string
  color: string
}

const NOTE_LIFE = 1

const rnd = (a: number, b: number) => a + Math.random() * (b - a)

function disc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  if (r <= 0.5) return
  ctx.fillStyle = color
  const ri = Math.round(r)
  const x0 = Math.round(cx)
  const y0 = Math.round(cy)
  for (let dy = -ri; dy <= ri; dy++) {
    const hw = Math.floor(Math.sqrt(Math.max(0, ri * ri - dy * dy)))
    if (hw > 0) ctx.fillRect(x0 - hw, y0 + dy, hw * 2, 1)
  }
}

interface TrailState {
  x: number
  y: number
  angle: number
  emit: number
}

export class Fx {
  private parts: Particle[] = []
  private puffs: Puff[] = []
  private blasts: Blast[] = []
  private notes: Note[] = []
  private trails = new Map<Side, TrailState>()
  shake = 0
  flash = 0

  reset() {
    this.parts = []
    this.puffs = []
    this.blasts = []
    this.notes = []
    this.trails.clear()
    this.shake = 0
    this.flash = 0
  }

  note(x: number, y: number, text: string, color: string) {
    this.notes.push({ x: Math.max(12, Math.min(244, x)), y, life: NOTE_LIFE, text, color })
  }

  private jolt(shake: number, flash: number) {
    if (calm.matches) return
    this.shake = Math.max(this.shake, shake)
    this.flash = Math.max(this.flash, flash)
  }

  boom(x: number, y: number) {
    this.jolt(9, 1)
    this.blasts.push({ x, y, age: 0, max: 0.42, radius: 46 })
    // Big, red, loud: mostly reds with hot yellow/white cores.
    const fire = ['#ff2020', '#ff2020', '#ff4020', '#d82800', '#a80000', '#fcd000', '#ff8000', '#fcfcfc']
    for (let i = 0; i < 72; i++) {
      const a = rnd(0, Math.PI * 2)
      const sp = rnd(26, 180)
      const max = rnd(0.35, 1.05)
      this.parts.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 14,
        life: max,
        max,
        color: fire[Math.floor(Math.random() * fire.length)]!,
        size: Math.random() < 0.4 ? 4 : Math.random() < 0.5 ? 3 : 2,
        gravity: 60,
      })
    }
    // dark billowing smoke
    for (let i = 0; i < 18; i++) {
      const a = rnd(0, Math.PI * 2)
      const sp = rnd(6, 40)
      const max = rnd(0.7, 1.5)
      this.puffs.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 12,
        life: max,
        max,
        size: Math.random() < 0.5 ? 5 : 4,
        color: Math.random() < 0.5 ? '#3a1a20' : '#6a2a2a',
        alpha: 0.8,
      })
    }
  }

  hit(x: number, y: number) {
    this.jolt(2.5, 0)
    for (let i = 0; i < 12; i++) {
      const a = rnd(0, Math.PI * 2)
      const sp = rnd(24, 96)
      const max = rnd(0.12, 0.3)
      this.parts.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: max,
        max,
        color: i % 3 === 0 ? '#fcfcfc' : i % 2 ? '#fcd000' : '#ff4020',
        size: 2,
        gravity: 24,
      })
    }
  }

  muzzle(x: number, y: number, angle: number, color: string) {
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    for (let i = 0; i < 4; i++) {
      const max = rnd(0.05, 0.11)
      this.parts.push({
        x,
        y,
        vx: dx * rnd(30, 80) + rnd(-10, 10),
        vy: dy * rnd(30, 80) + rnd(-10, 10),
        life: max,
        max,
        color: i === 0 ? '#fcfcfc' : '#fcd000',
        size: 2,
        gravity: 0,
      })
    }
    const max = 0.09
    this.parts.push({ x, y, vx: dx * 20, vy: dy * 20, life: max, max, color, size: 2, gravity: 0 })
  }

  spawn(x: number, y: number) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2
      const max = 0.28
      this.parts.push({
        x,
        y,
        vx: Math.cos(a) * 34,
        vy: Math.sin(a) * 34,
        life: max,
        max,
        color: i % 2 ? '#fcfcfc' : '#fcd000',
        size: 2,
        gravity: 0,
      })
    }
  }

  /** Continuous smoke trails behind every flying plane; thicker in tight turns (loops). */
  emitTrails(
    dt: number,
    planes: { active: boolean; alive: boolean; x: number; y: number; angle: number; hp: number; side: Side }[],
  ) {
    if (dt <= 0) return
    for (const p of planes) {
      if (!p.active || !p.alive) {
        this.trails.delete(p.side)
        continue
      }
      const prev = this.trails.get(p.side)
      if (!prev) {
        this.trails.set(p.side, { x: p.x, y: p.y, angle: p.angle, emit: 0 })
        continue
      }
      // A wrap jump is not a turn: restart the trail on the other side.
      if (Math.abs(p.x - prev.x) > 80 || Math.abs(p.y - prev.y) > 80) {
        this.trails.set(p.side, { x: p.x, y: p.y, angle: p.angle, emit: 0 })
        continue
      }
      const turnRate = Math.abs(normAngle(p.angle - prev.angle)) / dt
      const turning = turnRate > 1.3
      prev.x = p.x
      prev.y = p.y
      prev.angle = p.angle
      prev.emit -= dt
      const interval = turning ? 0.013 : 0.032
      if (prev.emit > 0) continue
      prev.emit = interval

      const tx = p.x - Math.cos(p.angle) * 13
      const ty = p.y - Math.sin(p.angle) * 13
      const damaged = p.hp <= 1
      const count = turning ? 2 : 1
      for (let k = 0; k < count; k++) {
        const life = turning ? 1.2 : 0.65
        const color = damaged
          ? Math.random() < 0.5
            ? '#4a4a5a'
            : '#8a8a9a'
          : Math.random() < 0.55
            ? '#fcfcfc'
            : '#dce8f8'
        this.puffs.push({
          x: tx + rnd(-1.5, 1.5),
          y: ty + rnd(-1.5, 1.5),
          vx: -Math.cos(p.angle) * 4 + rnd(-4, 4),
          vy: -Math.sin(p.angle) * 4 + rnd(-5, 3),
          life,
          max: life,
          size: turning ? 4 : 3,
          color,
          alpha: damaged ? 0.75 : 0.62,
        })
      }
    }
  }

  update(dt: number) {
    this.shake = Math.max(0, this.shake - dt * 22)
    this.flash = Math.max(0, this.flash - dt * 5.5)

    this.notes = this.notes.filter((n) => (n.life -= dt) > 0)

    const blasts: Blast[] = []
    for (const b of this.blasts) {
      b.age += dt
      if (b.age < b.max) blasts.push(b)
    }
    this.blasts = blasts

    const next: Particle[] = []
    for (const p of this.parts) {
      p.life -= dt
      if (p.life <= 0) continue
      p.vy += p.gravity * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      next.push(p)
    }
    this.parts = next

    const puffs: Puff[] = []
    for (const p of this.puffs) {
      p.life -= dt
      if (p.life <= 0) continue
      p.x += p.vx * dt
      p.y += p.vy * dt
      puffs.push(p)
    }
    this.puffs = puffs
  }

  /** Trail + smoke puffs, drawn behind the planes. */
  drawSmoke(ctx: CanvasRenderingContext2D) {
    if (!this.puffs.length) return
    ctx.save()
    for (const p of this.puffs) {
      const k = Math.max(0, Math.min(1, p.life / p.max))
      ctx.globalAlpha = p.alpha * Math.min(1, k * 1.6)
      const s = p.size + (1 - k) * 1.5
      const si = Math.round(s)
      ctx.fillStyle = p.color
      ctx.fillRect(Math.round(p.x) - (si >> 1), Math.round(p.y) - (si >> 1), si, si)
    }
    ctx.restore()
  }

  /** Fireballs, embers and explosion smoke, drawn in front of the planes. */
  drawBoom(ctx: CanvasRenderingContext2D) {
    for (const b of this.blasts) {
      const t = b.age / b.max
      const R = b.radius * (0.22 + 0.78 * Math.sqrt(t))
      const cx = Math.round(b.x)
      const cy = Math.round(b.y)
      disc(ctx, cx, cy, R, '#a80000')
      if (t < 0.88) disc(ctx, cx, cy, R * 0.78, '#d82800')
      if (t < 0.72) disc(ctx, cx, cy, R * 0.56, '#ff8000')
      if (t < 0.45) disc(ctx, cx, cy, R * 0.32, '#fcfcfc')
    }
    for (const p of this.parts) {
      ctx.fillStyle = p.color
      const s = p.life / p.max < 0.35 ? Math.max(1, p.size - 1) : p.size
      ctx.fillRect(Math.round(p.x), Math.round(p.y), s, s)
    }
  }

  drawNotes(ctx: CanvasRenderingContext2D) {
    for (const n of this.notes) {
      const rise = 1 - (n.life / NOTE_LIFE) ** 3 // quick at first, then settling
      drawText(ctx, n.text, n.x, n.y - 10 - rise * 14, { align: 'center', scale: 2, color: n.color, outline: '#101018' })
    }
  }

  /** Red impact flash over the arena. */
  drawFlash(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    if (this.flash <= 0) return
    ctx.fillStyle = `rgba(255,70,30,${(this.flash * 0.42).toFixed(3)})`
    ctx.fillRect(x, y, w, h)
  }
}
