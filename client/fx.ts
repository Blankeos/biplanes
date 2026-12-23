// Smoke, sparks, explosions and confetti. Purely visual, and each phone makes its own.
// No transparency: things fade by shrinking and stepping through fixed colours.
import { START_HP, type PlaneView, type Side } from '../shared/protocol'
import { normAngle } from '../shared/physics'
import { PAL, SIDE_COLORS } from './art'
import { drawText } from './font'

const calm = matchMedia('(prefers-reduced-motion: reduce)')

interface Bit {
  x: number
  y: number
  vx: number
  vy: number
  gravity: number
  life: number
  max: number
  /** Size and colour step through these as the bit ages. */
  size: number[]
  color: string[]
}

interface Note {
  x: number
  y: number
  life: number
  text: string
  color: string
}

const FIRE = [PAL.white, PAL.yellow, PAL.amber, PAL.red, PAL.maroon]
const TRAIL = [PAL.white, PAL.white, PAL.ice, '#8cb4fc']
const SMOKE = ['#d8d8e4', '#b8b8c8', '#a0a0b8', '#8890b8']
const SOOT = [PAL.slate, PAL.slate, PAL.grey, '#8890b8']
const BLAST_LIFE = 0.42
const HIT_FLASH = 0.1

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const pick = <T>(list: readonly T[], age: number) => list[Math.min(list.length - 1, Math.floor(age * list.length))]!

function disc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  ctx.fillStyle = color
  for (let dy = -Math.floor(r); dy <= r; dy++) {
    const half = Math.floor(Math.sqrt(r * r - dy * dy))
    if (half) ctx.fillRect(Math.round(cx) - half, Math.round(cy) + dy, half * 2, 1)
  }
}

export class Fx {
  private smoke: Bit[] = []
  private sparks: Bit[] = []
  private blasts: { x: number; y: number; age: number }[] = []
  private notes: Note[] = []
  private trails = new Map<Side, { x: number; y: number; angle: number; wait: number }>()
  private struck = [0, 0, 0, 0]
  private shake = 0

  reset() {
    this.smoke = []
    this.sparks = []
    this.blasts = []
    this.notes = []
    this.trails.clear()
    this.struck = [0, 0, 0, 0]
    this.shake = 0
  }

  private burst(n: number, x: number, y: number, speed: [number, number], life: [number, number], bit: Pick<Bit, 'size' | 'color' | 'gravity'>, into = this.sparks) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const v = rnd(...speed)
      const max = rnd(...life)
      into.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: max, max, ...bit })
    }
  }

  boom(x: number, y: number) {
    if (!calm.matches) this.shake = 7
    this.blasts.push({ x, y, age: 0 })
    this.burst(36, x, y - 2, [30, 170], [0.4, 1], { size: [3, 3, 2, 1], color: FIRE, gravity: 90 })
    this.burst(12, x, y - 4, [6, 34], [0.7, 1.4], { size: [6, 5, 4, 2], color: SOOT, gravity: -14 }, this.smoke)
  }

  /** `on` is the plane that was hit: it blinks white. */
  hit(x: number, y: number, on?: Side) {
    if (on !== undefined) this.struck[on] = HIT_FLASH
    this.burst(9, x, y, [30, 100], [0.12, 0.3], { size: [2, 2, 1], color: FIRE, gravity: 30 })
  }

  /** A little cloud of dust or silk. */
  puff(x: number, y: number) {
    this.burst(8, x, y, [10, 34], [0.25, 0.5], { size: [3, 3, 2, 1], color: TRAIL, gravity: 0 }, this.smoke)
  }

  muzzle(x: number, y: number) {
    this.sparks.push({ x: x - 1, y: y - 1, vx: 0, vy: 0, gravity: 0, life: 0.05, max: 0.05, size: [3], color: [PAL.white] })
  }

  spawn(x: number, y: number) {
    this.burst(10, x, y, [36, 44], [0.25, 0.3], { size: [2, 1], color: [PAL.white, PAL.yellow], gravity: 0 })
  }

  note(x: number, y: number, text: string, color: string) {
    this.notes.push({ x: Math.max(14, Math.min(242, x)), y, life: 1, text, color })
  }

  /** A pinch of confetti; call it every frame while someone celebrates. */
  confetti(dt: number, side: Side) {
    if (calm.matches || Math.random() > dt * 26) return
    const color = [pick([PAL.white, PAL.yellow, SIDE_COLORS[side].main], Math.random())]
    this.sparks.push({ x: rnd(0, 256), y: -2, vx: rnd(-12, 12), vy: rnd(26, 46), gravity: 0, life: 5, max: 5, size: [2], color })
  }

  isStruck = (side: Side) => this.struck[side]! > 0

  /** Vapour behind a hard turn, smoke after the first hit, fire after the second. A healthy plane flying level leaves the sky clean. */
  private trail(dt: number, planes: readonly PlaneView[]) {
    planes.forEach((p, i) => {
      const side = i as Side
      const prev = this.trails.get(side)
      if (!p.active || !p.alive) return void this.trails.delete(side)
      const jumped = !prev || Math.abs(p.x - prev.x) > 80 || Math.abs(p.y - prev.y) > 80
      const turning = !jumped && Math.abs(normAngle(p.angle - prev.angle)) / dt > 1.6
      const wait = (prev?.wait ?? 0) - dt
      const hurt = START_HP - p.hp
      const puff = !jumped && wait <= 0 && (hurt > 0 || turning)
      this.trails.set(side, { x: p.x, y: p.y, angle: p.angle, wait: puff ? 0.035 : wait })
      if (!puff) return
      const max = hurt ? 0.5 + hurt * 0.2 : 0.6
      const bit = { x: p.x - Math.cos(p.angle) * 14, y: p.y - Math.sin(p.angle) * 14, vx: rnd(-4, 4), gravity: 0 }
      this.smoke.push({
        ...bit,
        vy: hurt ? rnd(-14, -4) : rnd(-3, 3),
        life: max,
        max,
        size: hurt > 1 ? [3, 4, 3, 2] : [3, 3, 2, 1],
        color: hurt > 1 ? SOOT : hurt ? SMOKE : TRAIL,
      })
      // The engine burns: flames lick back over the fuselage.
      if (hurt < 2) return
      const along = rnd(2, 9)
      this.sparks.push({ ...bit, x: p.x + Math.cos(p.angle) * along, y: p.y + Math.sin(p.angle) * along - 2, vy: rnd(-30, -12), life: 0.28, max: 0.28, size: [4, 3, 2, 1], color: [PAL.yellow, PAL.amber, PAL.red, PAL.maroon] })
    })
  }

  /** `planes`: whoever is flying right now. */
  update(dt: number, planes: readonly PlaneView[] = []) {
    if (dt > 0) this.trail(dt, planes)
    this.shake = Math.max(0, this.shake - dt * 22)
    this.struck = this.struck.map((t) => Math.max(0, t - dt))
    this.notes = this.notes.filter((n) => (n.life -= dt) > 0)
    this.blasts = this.blasts.filter((b) => (b.age += dt) < BLAST_LIFE)
    const age = (b: Bit) => {
      b.vy += b.gravity * dt
      b.x += b.vx * dt
      b.y += b.vy * dt
      return (b.life -= dt) > 0
    }
    this.smoke = this.smoke.filter(age)
    this.sparks = this.sparks.filter(age)
  }

  /** How far the picture jumps this frame. */
  get jolt(): [number, number] {
    const s = this.shake * 0.6
    return s > 0.3 ? [Math.round(rnd(-s, s)), Math.round(rnd(-s, s))] : [0, 0]
  }

  private drawBits(ctx: CanvasRenderingContext2D, bits: Bit[]) {
    for (const b of bits) {
      const age = 1 - b.life / b.max
      const s = pick(b.size, age)
      ctx.fillStyle = pick(b.color, age)
      ctx.fillRect(Math.round(b.x) - (s >> 1), Math.round(b.y) - (s >> 1), s, s)
    }
  }

  /** Behind the planes. */
  drawSmoke(ctx: CanvasRenderingContext2D) {
    this.drawBits(ctx, this.smoke)
  }

  /** In front of the planes. */
  drawFire(ctx: CanvasRenderingContext2D) {
    for (const b of this.blasts) {
      const t = b.age / BLAST_LIFE
      const r = 34 * (0.3 + 0.7 * Math.sqrt(t))
      // The fireball burns out from the middle: hot colours leave first.
      const rings = [PAL.maroon, PAL.red, PAL.amber, PAL.white]
      rings.slice(0, 4 - Math.floor(t * 3)).forEach((color, i) => disc(ctx, b.x, b.y, r * (1 - i * 0.24), color))
    }
    this.drawBits(ctx, this.sparks)
    for (const n of this.notes) {
      const rise = 1 - n.life ** 3 // quick at first, then settling
      drawText(ctx, n.text, n.x, n.y - 12 - rise * 14, { align: 'center', color: n.color, outline: PAL.ink })
    }
  }
}
