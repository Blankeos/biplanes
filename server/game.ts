// Authoritative free-for-all dogfight. Runs in the host phone's browser; guests send inputs.
import {
  DT,

  HEADINGS,
  NO_INPUT,
  SCORE_TO_WIN,
  SIDES,
  toInput,
  type ClientMsg,
  type Input,
  type Phase,
  type PlaneView,
  type ServerEvent,
  type Side,
  type Snapshot,
  type World,
} from '../shared/protocol'
import { CRASH_Y, PARKED_Y, SPAWNS, crashed, hitsPilot, hitsPlane, isHome, makePlane, stepPilot, stepWorld } from '../shared/physics'

export const DEFAULTS = {
  countTime: 2,
  /** Shorter "get ready" after a frozen match comes back. */
  resumeTime: 1.5,
  /** Waiting out a death. Running to the hangar is quicker. */
  respawnTime: 3.5,
  /** Enough to take off and look around; shooting ends it early. */
  invulnTime: 3,
  scoreToWin: SCORE_TO_WIN,
}
export type GameOptions = typeof DEFAULTS

/** A phone silent for this many ticks lets go of the stick and trigger. */
const STALE_TICKS = 27
/** Never sit on more than this much unplayed input: it would all be lag. */
const MAX_QUEUE = 15

/**
 * One guest's inputs, played back one per tick. Packets arrive in clumps, so a dry tick repeats the
 * last input and leaves the late one to be played next; that builds just enough buffer to ride out
 * the jitter. If the buffer then never runs low for a second, one input is skipped to shrink it.
 */
class InputQueue {
  private queue: { n: number; input: Input }[] = []
  private newest = 0
  private dry = 0
  private low = Infinity
  private age = 0
  held: Input = NO_INPUT
  ack = 0

  push(n: number, q: [number, number][]) {
    q.forEach(([a, buttons], i) => {
      const at = n - q.length + 1 + i
      if (at <= this.newest) return
      this.newest = at
      this.queue.push({ n: at, input: cleanInput(a, buttons) })
    })
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE)
  }

  next(): Input {
    if (!this.queue.length) {
      if (++this.dry > STALE_TICKS) this.held = NO_INPUT
      this.low = 0
    } else {
      this.dry = 0
      this.take()
      this.low = Math.min(this.low, this.queue.length)
    }
    if (++this.age >= 60) {
      if (this.low > 1 && this.queue.length) this.take()
      this.age = 0
      this.low = Infinity
    }
    return this.held
  }

  private take() {
    const { n, input } = this.queue.shift()!
    this.held = input
    this.ack = n
  }
}

function cleanInput(a: unknown, buttons: unknown): Input {
  return toInput(Number.isInteger(a) && (a as number) >= 0 && (a as number) < HEADINGS ? (a as number) : -1, Number.isInteger(buttons) ? (buttons as number) : 0)
}

const none = () => SIDES.map(() => false)

/** A computer pilot: looks at the world once per tick and works the same stick and trigger as everyone. */
export type Bot = (world: World) => Input

export class Game implements World {
  readonly opts: GameOptions
  phase: Phase = 'wait'
  tick = 0
  count = 0
  planes = SIDES.map((side) => makePlane(side, false))
  bullets: World['bullets'] = []
  pilots: World['pilots'] = []
  scores = [0, 0, 0, 0]
  winner: Side | null = null
  ready = none()
  connected = [true, false, false, false]
  /** The host phone is asleep or in another app: everything freezes until it is back. */
  away = false
  /** Who belongs to this match, even while disconnected: they get their score back on return. */
  private roster = none()
  private wasPaused = false
  private bots: Partial<Record<Side, Bot>> = {}
  private queues = SIDES.map(() => new InputQueue())
  private inputs: Input[] = SIDES.map(() => NO_INPUT)
  private nextId = 1

  constructor(
    private emit: (e: ServerEvent) => void,
    opts: Partial<GameOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...opts }
  }

  // ---- lobby / lifecycle ----

  private get inMatch() {
    return this.phase === 'count' || this.phase === 'play'
  }

  /** Pilots flying in this match whose phones are here. */
  private present() {
    return SIDES.filter((s) => this.planes[s]!.active && this.connected[s])
  }

  /** A match freezes instead of leaving anyone a sitting duck. */
  get paused() {
    return this.inMatch && (this.away || this.present().length < 2)
  }

  /** `same` = this phone held the seat before, so it may fly on in the running match. */
  connect(side: Side, same: boolean) {
    this.queues[side] = new InputQueue()
    this.connected[side] = true
    if (!this.inMatch) return
    const p = this.planes[side]!
    if (!same) {
      this.roster[side] = false
      this.planes[side] = makePlane(side, false)
    } else if (this.roster[side] && !p.active) {
      Object.assign(p, makePlane(side, true), { alive: false, hp: 0, respawn: this.opts.respawnTime })
    }
  }

  seatBot(side: Side, bot: Bot) {
    this.bots[side] = bot
    this.connected[side] = true
  }

  disconnect(side: Side) {
    if (!this.connected[side]) return
    this.connected[side] = false
    this.ready[side] = false
    // With enough pilots left the dogfight goes on without them. Otherwise their plane stays
    // frozen in the air and the match waits for someone to come back.
    if (this.inMatch && this.planes[side]!.active && this.present().length >= 2) this.retire(side)
  }

  private retire(side: Side) {
    this.pilots = this.pilots.filter((o) => o.side !== side)
    const p = this.planes[side]!
    if (p.alive && this.phase === 'play') this.emit({ t: 'boom', side, by: null, x: p.x, y: p.y, points: 0 })
    this.planes[side] = makePlane(side, false)
  }

  private newPlane(side: Side, active = true): PlaneView {
    return { ...makePlane(side, active), invuln: active ? this.opts.invulnTime : 0 }
  }

  private startMatch() {
    this.scores = [0, 0, 0, 0]
    this.winner = null
    this.ready = none()
    this.bullets = []
    this.pilots = []
    this.wasPaused = false
    this.roster = [...this.connected]
    this.planes = SIDES.map((side) => this.newPlane(side, this.connected[side]!))
    this.phase = 'count'
    this.count = this.opts.countTime
  }

  handle(side: Side, msg: ClientMsg) {
    if (msg.t === 'input') {
      if (!Array.isArray(msg.q) || !Number.isInteger(msg.n)) return
      this.queues[side]!.push(msg.n, msg.q)
      return
    }
    if (msg.t === 'ready' && this.phase === 'over') this.ready[side] = true
    // The host can start over from the lobby, a finished match, or one nobody is coming back to.
    if (side !== 0 || (this.inMatch && !this.paused)) return
    if (msg.t === 'start' && this.connected.filter(Boolean).length >= 2) this.startMatch()
    if (msg.t === 'lobby') {
      this.phase = 'wait'
      this.wasPaused = false
      this.winner = null
      this.ready = none()
      this.bullets = []
      this.pilots = []
      this.planes = SIDES.map((s) => makePlane(s, false))
    }
  }

  // ---- simulation ----

  /** Advance the match by exactly one tick. `held` is the host's own stick: no network, no queue. */
  step(held: Input) {
    this.tick++
    this.inputs = SIDES.map((s) => (s === 0 ? held : (this.bots[s]?.(this) ?? this.queues[s]!.next())))
    if (this.paused) {
      this.wasPaused = true
      return
    }
    if (this.wasPaused) {
      // Back from a freeze: give everyone a moment to find their plane, and drop whoever is still gone.
      this.wasPaused = false
      for (const s of SIDES) if (this.planes[s]!.active && !this.connected[s]) this.retire(s)
      this.phase = 'count'
      this.count = Math.max(this.count, this.opts.resumeTime)
    }

    if (this.phase === 'count') {
      this.count = Math.max(0, this.count - DT)
      if (this.count === 0) {
        this.phase = 'play'
        this.emit({ t: 'go' })
      }
    } else if (this.phase === 'over') {
      // The planes freeze behind the result; pilots still drift down.
      for (const p of this.pilots) stepPilot(p, NO_INPUT, DT)
    } else if (this.phase === 'play') {
      this.play()
    }
  }

  private play() {
    for (const side of SIDES) {
      const p = this.planes[side]!
      if (!p.active || (p.alive && !p.empty)) continue
      let pilot = this.pilots.find((o) => o.side === side)
      if (pilot?.dead) {
        this.splat(pilot)
        pilot = undefined
      }
      if (pilot && !isHome(pilot)) continue // a new plane is a run away
      if (pilot) {
        this.pilots = this.pilots.filter((o) => o !== pilot)
        p.respawn = 0
      }
      p.respawn -= DT
      if (p.respawn > 0) continue
      if (p.alive) this.down(side, p, null, 0) // their old plane is still falling
      this.planes[side] = this.newPlane(side)
      this.emit({ t: 'spawn', side, x: SPAWNS[side].x, y: PARKED_Y })
    }

    stepWorld(this, this.inputs, DT, (side, deed) => {
      if (deed.did === 'shoot') {
        const { x, y, angle } = deed.bullet
        this.bullets.push({ ...deed.bullet, id: this.nextId++ })
        return this.emit({ t: 'shoot', side, x, y, angle })
      }
      if (deed.did === 'eject') this.planes[side]!.respawn = this.opts.respawnTime
      this.emit({ t: deed.did, side, x: deed.pilot.x, y: deed.pilot.y })
    })

    for (const side of SIDES) {
      const p = this.planes[side]!
      if (!p.alive || !crashed(p)) continue
      p.y = Math.min(p.y, CRASH_Y)
      if (p.empty) {
        this.down(side, p, null, 0)
        continue
      }
      this.down(side, p, null, this.blunder(side))
    }

    this.bullets = this.bullets.filter((b) => this.phase !== 'play' || !this.strike(b))
    if (this.phase !== 'play') this.bullets = []
  }

  /** Resolve one bullet against planes and parachutes; true when it hit something. */
  private strike(b: World['bullets'][number]): boolean {
    for (const side of SIDES) {
      const p = this.planes[side]!
      if (side === b.side || !p.alive || !hitsPlane(b.x, b.y, p)) continue
      if (p.invuln > 0) return true // the spawn shield soaks it up
      if (p.empty) {
        this.down(side, p, null, 0) // nothing to win from an empty plane
        return true
      }
      p.hp--
      this.emit({ t: 'hit', side: b.side, on: side, x: b.x, y: b.y, hp: p.hp })
      if (p.hp <= 0) {
        this.down(side, p, b.side, 1)
        this.score(b.side)
      }
      return true
    }
    // Pilots are fair game, in the air and on foot.
    for (const pilot of this.pilots) {
      const part = pilot.side !== b.side && !pilot.dead && hitsPilot(b.x, b.y, pilot)
      if (!part) continue
      pilot.by = b.side
      if (part === 'pilot') this.splat(pilot)
      else {
        pilot.chute = false
        pilot.popped = true
        this.emit({ t: 'pop', side: b.side, on: pilot.side, x: pilot.x, y: pilot.y - 20 })
      }
      return true
    }
    return false
  }

  private score(side: Side) {
    this.scores[side]!++
    if (this.scores[side]! < this.opts.scoreToWin) return
    this.phase = 'over'
    this.winner = side
    this.ready = none()
    this.emit({ t: 'win', side })
  }

  /** Dying without a rival's help costs a point, if there is one to lose. */
  private blunder(side: Side) {
    const lost = Math.min(1, this.scores[side]!)
    this.scores[side]! -= lost
    return -lost
  }

  /** The end of a pilot outside the plane: now the long wait, as after any death. */
  private splat(o: World['pilots'][number]) {
    this.pilots = this.pilots.filter((other) => other !== o)
    this.planes[o.side]!.respawn = this.opts.respawnTime
    this.emit({ t: 'splat', side: o.side, by: o.by, x: o.x, y: o.y, points: o.by === null ? this.blunder(o.side) : 1 })
    if (o.by !== null) this.score(o.by)
  }

  /** Explosion. Whoever is still inside goes with it. */
  private down(side: Side, p: PlaneView, by: Side | null, points: number) {
    p.hp = 0
    p.alive = false
    if (!p.empty) p.respawn = this.opts.respawnTime
    this.emit({ t: 'boom', side, by, x: p.x, y: p.y, points })
  }

  // ---- outbound ----

  /** The current state. Shares live objects with the game: clone before changing anything. */
  snapshot(): Snapshot {
    return {
      tick: this.tick,
      phase: this.phase,
      paused: this.paused,
      away: this.away,
      count: this.count,
      planes: this.planes,
      bullets: this.bullets,
      pilots: this.pilots,
      scores: this.scores,
      winner: this.winner,
      ready: this.ready,
      connected: this.connected,
      inputs: this.inputs,
      acks: this.queues.map((q) => q.ack),
    }
  }
}

