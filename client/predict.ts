// What a guest sees between snapshots.
//
// A snapshot is old by the time it arrives, and our own inputs are still on their way to the host.
// So on every snapshot we take the host's world and fly it forward through each input the host has
// not played yet, using the very same physics. The result is the world as it will be when our next
// input lands: our plane answers instantly, and rivals and bullets are drawn where our shots will
// actually meet them. When a rival changed course in the meantime, the correction is blended in.
import { CRASH_Y, crashed, hitsPlane, normAngle, stepWorld, wrapDx, wrapX } from '../shared/physics'
import { DT, NO_INPUT, SIDES, buttonsOf, type BulletView, type ClientMsg, type Input, type Side, type Snapshot, type World } from '../shared/protocol'

/** Stop guessing once the host has been quiet for this many ticks: freeze rather than fly off. */
const MAX_AHEAD = 40
/** Each input packet repeats this many recent ticks, so losing a few packets in a row costs nothing. */
const REPEAT = 8
/** Corrections fade with this time constant (seconds); anything bigger than SNAP px just jumps. */
const SETTLE = 0.09
const SNAP = 48

interface Offset {
  x: number
  y: number
  angle: number
}
const still = (): Offset[] => SIDES.map(() => ({ x: 0, y: 0, angle: 0 }))

export function cloneWorld(w: World): World {
  return { planes: w.planes.map((p) => ({ ...p })), bullets: w.bullets.map((b) => ({ ...b })), pilots: w.pilots.map((p) => ({ ...p })) }
}

/** The world a fraction of a tick later, for screens that draw between ticks. Nothing fires. */
export function glide(w: World, inputs: readonly Input[], seconds: number): World {
  const out = cloneWorld(w)
  if (seconds > 0) stepWorld(out, inputs.map((i) => ({ ...i, f: 0 })), seconds, () => {})
  return out
}

export class Predictor {
  snap: Snapshot | null = null
  private world: World | null = null
  private inputs: Input[] = SIDES.map(() => NO_INPUT)
  private offsets = still()
  /** Our inputs the host has not confirmed yet, oldest first. */
  private pending: { n: number; input: Input }[] = []
  private recent: [number, number][] = []
  private n = 0
  private ahead = 0
  private shotId = -1

  constructor(
    readonly side: Side,
    private onShot: (b: Omit<BulletView, 'id'>) => void = () => {},
  ) {}

  private get flying() {
    return this.snap!.phase === 'play' && !this.snap!.paused
  }

  receive(s: Snapshot) {
    if (this.snap && s.tick <= this.snap.tick) return // late or repeated packet
    const before = this.world
    const wasFlying = before !== null && this.flying
    this.snap = s
    this.world = cloneWorld(s)
    this.inputs = [...s.inputs]
    this.ahead = 0
    const ack = s.acks[this.side]!
    this.pending = this.pending.filter((p) => p.n > ack)
    for (const p of this.pending) this.advance(p.input, false)

    // Keep every plane where it was drawn, and let the difference fade.
    this.world.planes.forEach((p, i) => {
      const old = before?.planes[i]
      const o = this.offsets[i]!
      if (!wasFlying || !old || !old.alive || !p.alive) return void Object.assign(o, { x: 0, y: 0, angle: 0 })
      o.x += wrapDx(p.x, old.x)
      o.y += old.y - p.y
      o.angle = normAngle(o.angle + old.angle - p.angle)
      if (Math.hypot(o.x, o.y) > SNAP) Object.assign(o, { x: 0, y: 0, angle: 0 })
    })
  }

  /** One client tick with our current stick. Returns a message to send, or null when there is nothing to say. */
  tick(input: Input): ClientMsg | null {
    if (!this.snap || !this.world) return null
    for (const o of this.offsets) {
      const keep = Math.exp(-DT / SETTLE)
      o.x *= keep
      o.y *= keep
      o.angle *= keep
    }
    if (++this.ahead > MAX_AHEAD) return null
    const { phase } = this.snap
    const pilot = this.snap.planes[this.side]!.active && (phase === 'play' || phase === 'count')
    if (!pilot) {
      this.pending = []
      this.advance(NO_INPUT, false)
      return null
    }
    const last = this.recent.at(-1)
    const buttons = buttonsOf(input)
    const changed = !last || last[0] !== input.a || last[1] !== buttons
    this.n++
    this.pending.push({ n: this.n, input })
    this.recent.push([input.a, buttons])
    if (this.recent.length > REPEAT) this.recent.shift()
    this.advance(input, true)
    // Every other tick is plenty, except that a change of mind goes out at once.
    return changed || this.n % 2 === 0 ? { t: 'input', n: this.n, q: [...this.recent] } : null
  }

  private advance(own: Input, live: boolean) {
    const w = this.world!
    if (!this.flying) return
    this.inputs[this.side] = own
    // A plane that hit something waits there for the host's explosion.
    const down = w.planes.map((p) => (crashed(p) ? { ...p } : null))
    stepWorld(w, this.inputs, DT, (side, deed) => {
      if (deed.did !== 'shoot') return
      w.bullets.push({ ...deed.bullet, id: this.shotId-- })
      if (live && side === this.side) this.onShot(deed.bullet)
    })
    w.planes.forEach((p, i) => Object.assign(p, down[i] ?? { y: Math.min(p.y, CRASH_Y) }))
    // Only the host decides damage, but a bullet that reached a plane should not fly out the back.
    w.bullets = w.bullets.filter((b) => !w.planes.some((p, i) => i !== b.side && p.alive && hitsPlane(b.x, b.y, p)))
  }

  /** What to draw, `seconds` after the last tick. */
  view(seconds: number): World | null {
    if (!this.world || !this.snap) return null
    const out = glide(this.world, this.inputs, this.flying && this.ahead < MAX_AHEAD ? seconds : 0)
    out.planes.forEach((p, i) => {
      const o = this.offsets[i]!
      p.x = wrapX(p.x + o.x)
      p.y = Math.min(p.y + o.y, CRASH_Y)
      p.angle = normAngle(p.angle + o.angle)
    })
    return out
  }
}
