// Authoritative free-for-all dogfight simulation. Runs in the host phone's browser; guests send inputs.
import {
  GROUND_Y,
  NO_INPUT,
  PLAY,
  type BulletView,
  type ClientMsg,
  type Input,
  type Phase,
  type PilotView,
  type PlaneView,
  type ServerEvent,
  type ServerMsg,
  type Side,
  type Snapshot,
} from '../shared/protocol'
import {
  BULLET_LIFE,
  CRASH_Y,
  HIT_R,
  clonePlane,
  hitDist,
  makePlane,
  respawnPlane,
  stepPlane,
  wrapX,
} from '../shared/physics'

export interface GameOptions {
  countTime: number
  respawnTime: number
  invulnTime: number
  fireCooldown: number
  bulletSpeed: number
  scoreToWin: number
  inputTimeout: number
}

export const DEFAULTS: GameOptions = {
  countTime: 2.0,
  respawnTime: 1.5,
  invulnTime: 1.2,
  fireCooldown: 0.2,
  bulletSpeed: 230,
  scoreToWin: 5,
  inputTimeout: 0.45,
}

const SIDES: Side[] = [0, 1, 2, 3]

type Send = (to: Side, msg: ServerMsg) => void

function cleanInput(i: Partial<Input> | undefined): Input {
  return { l: i?.l ? 1 : 0, r: i?.r ? 1 : 0, u: i?.u ? 1 : 0, d: i?.d ? 1 : 0, f: i?.f ? 1 : 0 }
}

function round(n: number, digits = 2) {
  const m = 10 ** digits
  return Math.round(n * m) / m
}

function view(p: PlaneView): PlaneView {
  return {
    x: round(p.x),
    y: round(p.y),
    vx: round(p.vx),
    vy: round(p.vy),
    angle: round(p.angle, 3),
    hp: p.hp,
    alive: p.alive,
    active: p.active,
    respawn: round(p.respawn, 3),
    invuln: round(p.invuln, 3),
    fire: round(p.fire, 3),
  }
}

function pilotView(p: PilotView): PilotView {
  return {
    id: p.id,
    side: p.side,
    x: round(p.x),
    y: round(p.y),
    vx: round(p.vx),
    vy: round(p.vy),
    chute: p.chute,
    popped: p.popped,
    landed: p.landed,
    age: round(p.age, 3),
  }
}

export class Game {
  readonly opts: GameOptions
  phase: Phase = 'wait'
  count = 0
  planes: PlaneView[] = SIDES.map((side) => {
    const p = makePlane(side)
    p.active = false
    p.alive = false
    p.hp = 0
    return p
  })
  bullets: BulletView[] = []
  pilots: PilotView[] = []
  scores: number[] = [0, 0, 0, 0]
  winner: Side | null = null
  ready: boolean[] = [false, false, false, false]
  connected: boolean[] = [true, false, false, false]
  private inputs: Input[] = SIDES.map(() => ({ ...NO_INPUT }))
  private inputAt: number[] = SIDES.map(() => -Infinity)
  private clock = 0
  private nextBulletId = 1
  private nextPilotId = 1
  private send: Send

  constructor(send: Send, opts: Partial<GameOptions> = {}) {
    this.send = send
    this.opts = { ...DEFAULTS, ...opts }
  }

  // ---- lobby / lifecycle ----

  connectedSides(): Side[] {
    return SIDES.filter((s) => this.connected[s])
  }

  activeSides(): Side[] {
    return SIDES.filter((s) => this.planes[s]!.active)
  }

  setConnected(side: Side, on: boolean) {
    if (this.connected[side] === on) return
    this.connected[side] = on
    if (!on) {
      this.inputs[side] = { ...NO_INPUT }
      this.inputAt[side] = -Infinity
      this.ready[side] = false
      if (this.phase === 'play' && this.planes[side]!.active) {
        const remaining = SIDES.filter((s) => this.planes[s]!.active && this.connected[s]).length
        if (remaining >= 2) {
          // Enough pilots left: drop this one from the match and keep the dogfight going.
          this.deactivate(side)
        }
        // Otherwise keep their plane frozen in the air: play pauses until someone is back.
      } else if (this.phase === 'count' && this.planes[side]!.active) {
        const remaining = SIDES.filter((s) => this.planes[s]!.active && this.connected[s]).length
        if (remaining >= 2) this.deactivate(side)
      }
    }
    // A phone joining mid-match waits on the sideline until the next round.
    this.broadcast()
  }

  private deactivate(side: Side) {
    const p = this.planes[side]!
    if (p.active && p.alive && this.phase === 'play') this.emit({ t: 'boom', side, x: round(p.x), y: round(p.y) })
    p.active = false
    p.alive = false
    p.hp = 0
    p.vx = 0
    p.vy = 0
  }

  startMatch() {
    const players = this.connectedSides()
    if (players.length < 2) return
    this.scores = [0, 0, 0, 0]
    this.winner = null
    this.ready = [false, false, false, false]
    this.bullets = []
    this.pilots = []
    this.nextBulletId = 1
    this.nextPilotId = 1
    this.planes = SIDES.map((side) => {
      const p = makePlane(side)
      p.active = this.connected[side]!
      if (!p.active) {
        p.alive = false
        p.hp = 0
      }
      return p
    })
    this.phase = 'count'
    this.count = this.opts.countTime
    this.broadcast()
  }

  handle(side: Side, msg: ClientMsg) {
    if (msg.t === 'input') {
      this.inputs[side] = cleanInput(msg.input)
      this.inputAt[side] = this.clock
      return
    }
    if (msg.t === 'start') {
      if (side !== 0) return
      if ((this.phase === 'wait' || this.phase === 'over') && this.connectedSides().length >= 2) this.startMatch()
      return
    }
    if (msg.t === 'ready' && this.phase === 'over') {
      this.ready[side] = !!msg.on
      this.broadcast()
    }
  }

  // ---- simulation ----

  step(dt: number) {
    if (!(dt > 0)) return
    dt = Math.min(dt, 0.05)
    this.clock += dt

    for (const side of SIDES) {
      if (this.clock - (this.inputAt[side] ?? 0) > this.opts.inputTimeout) this.inputs[side] = { ...NO_INPUT }
    }

    if (this.phase === 'count') {
      this.count = Math.max(0, this.count - dt)
      if (this.count <= 0) {
        this.count = 0
        this.phase = 'play'
        this.emit({ t: 'go' })
      }
      return
    }

    if (this.phase === 'over') {
      // Freeze the planes behind the result panel; pilots still drift down.
      this.updatePilots(dt)
      return
    }

    if (this.phase !== 'play') return
    // Fewer than two pilots connected pauses the whole duel instead of leaving sitting ducks.
    const present = SIDES.filter((s) => this.planes[s]!.active && this.connected[s]).length
    if (present < 2) return

    // Planes + respawns
    for (const side of SIDES) {
      const p = this.planes[side]!
      if (!p.active) continue
      if (p.alive) {
        stepPlane(p, this.inputs[side]!, dt)
        if (p.y >= CRASH_Y) this.crash(side, p)
      } else {
        p.respawn -= dt
        if (p.respawn <= 0) {
          respawnPlane(p, side, this.opts.invulnTime)
          this.emit({ t: 'spawn', side })
        }
      }
    }

    // Firing
    for (const side of SIDES) {
      const p = this.planes[side]!
      if (!p.active || !p.alive || !this.inputs[side]!.f || p.fire > 0) continue
      p.fire = this.opts.fireCooldown
      const ang = p.angle
      const bx = wrapX(p.x + Math.cos(ang) * 15)
      const by = p.y + Math.sin(ang) * 15
      this.bullets.push({
        id: this.nextBulletId++,
        x: bx,
        y: by,
        vx: Math.cos(ang) * this.opts.bulletSpeed,
        vy: Math.sin(ang) * this.opts.bulletSpeed,
        side,
        life: BULLET_LIFE,
      })
      this.emit({ t: 'shoot', side, x: round(bx), y: round(by), angle: round(ang, 3) })
    }

    // Bullets wrap left/right but stop at the top and the ground
    const kept: BulletView[] = []
    for (const b of this.bullets) {
      b.x = wrapX(b.x + b.vx * dt)
      b.y += b.vy * dt
      b.life -= dt
      if (b.life <= 0 || b.y < PLAY.y0 - 4 || b.y >= GROUND_Y - 1) continue
      kept.push(b)
    }
    this.bullets = kept

    // Hits (shortest distance across the wrapping arena)
    const alive: BulletView[] = []
    let won = false
    for (const b of this.bullets) {
      let consumed = false
      for (const side of SIDES) {
        if (side === b.side) continue
        const p = this.planes[side]!
        if (!p.active || !p.alive) continue
        if (hitDist(b.x, b.y, p.x, p.y) > HIT_R) continue
        consumed = true
        if (p.invuln > 0) break // absorbed by spawn shield, no damage
        p.hp -= 1
        this.emit({ t: 'hit', side: b.side, on: side, x: round(b.x), y: round(b.y), hp: Math.max(0, p.hp) })
        if (p.hp <= 0) {
          p.hp = 0
          const px = p.x
          const py = p.y
          const pvx = p.vx
          const pvy = p.vy
          p.alive = false
          p.respawn = this.opts.respawnTime
          p.vx = 0
          p.vy = 0
          this.spawnPilot(side, px, py, pvx, pvy)
          this.emit({ t: 'boom', side, x: round(px), y: round(py) })
          this.scores[b.side] = (this.scores[b.side] ?? 0) + 1
          if (this.scores[b.side]! >= this.opts.scoreToWin) {
            this.phase = 'over'
            this.winner = b.side
            this.ready = [false, false, false, false]
            this.bullets = []
            this.emit({ t: 'win', side: b.side })
            won = true
          }
        }
        break
      }
      // Parachuting pilots are fair game: pop the chute for a bonus point.
      if (!consumed) {
        for (const pilot of this.pilots) {
          if (pilot.side === b.side || !pilot.chute || pilot.landed) continue
          if (hitDist(b.x, b.y, pilot.x, pilot.y) > 8) continue
          pilot.chute = false
          pilot.popped = true
          consumed = true
          this.emit({ t: 'pop', side: b.side, on: pilot.side, x: round(pilot.x), y: round(pilot.y) })
          this.scores[b.side] = (this.scores[b.side] ?? 0) + 1
          if (this.scores[b.side]! >= this.opts.scoreToWin) {
            this.phase = 'over'
            this.winner = b.side
            this.ready = [false, false, false, false]
            this.bullets = []
            this.emit({ t: 'win', side: b.side })
            won = true
          }
          break
        }
      }
      if (!consumed) alive.push(b)
      if (won) break
    }
    if (!won) this.bullets = alive

    this.updatePilots(dt)
  }

  /** Flying into the ground: big explosion, bail out, and lose a point (never below zero). */
  private crash(side: Side, p: PlaneView) {
    const px = p.x
    const py = CRASH_Y
    const pvx = p.vx
    const pvy = p.vy
    p.y = CRASH_Y
    p.hp = 0
    p.alive = false
    p.respawn = this.opts.respawnTime
    p.vx = 0
    p.vy = 0
    this.spawnPilot(side, px, py, pvx, pvy)
    this.emit({ t: 'boom', side, x: round(px), y: round(py) })
    this.scores[side] = Math.max(0, (this.scores[side] ?? 0) - 1)
  }

  private spawnPilot(side: Side, x: number, y: number, vx: number, vy: number) {
    const low = y > GROUND_Y - 36
    this.pilots.push({
      id: this.nextPilotId++,
      side,
      x,
      y,
      vx: low ? vx * 0.2 : vx * 0.35,
      vy: low ? 12 : vy * 0.35 - 34,
      chute: low,
      popped: false,
      landed: false,
      age: 0,
    })
  }

  private updatePilots(dt: number) {
    const next: PilotView[] = []
    for (const p of this.pilots) {
      p.age += dt
      if (p.landed) {
        if (p.age <= 1.1) next.push(p)
        continue
      }
      if (p.chute) {
        p.vy += (26 - p.vy) * Math.min(1, 6 * dt)
        p.vx = Math.sin(p.age * 3 + p.id) * 14
      } else {
        p.vy += (p.popped ? 240 : 170) * dt
        if (!p.popped && p.age >= 0.3) {
          p.chute = true
          p.vx *= 0.25
          p.vy = Math.min(p.vy, 18)
        }
      }
      p.x = wrapX(p.x + p.vx * dt)
      p.y += p.vy * dt
      if (p.y >= GROUND_Y) {
        p.y = GROUND_Y
        p.vx = 0
        p.vy = 0
        p.chute = false
        p.landed = true
        p.age = 0
      }
      next.push(p)
    }
    this.pilots = next
  }

  // ---- outbound ----

  snapshot(): Snapshot {
    return {
      phase: this.phase,
      count: round(this.count, 3),
      planes: this.planes.map(view),
      bullets: this.bullets.map((b) => ({
        id: b.id,
        x: round(b.x),
        y: round(b.y),
        vx: round(b.vx),
        vy: round(b.vy),
        side: b.side,
        life: round(b.life, 2),
      })),
      pilots: this.pilots.map(pilotView),
      scores: [...this.scores],
      winner: this.winner,
      ready: [...this.ready],
      connected: [...this.connected],
      active: this.planes.map((p) => p.active),
    }
  }

  broadcast() {
    const s = this.snapshot()
    for (const side of SIDES) {
      if (side === 0 || this.connected[side]) this.send(side, { t: 'state', s })
    }
  }

  private emit(e: ServerEvent) {
    for (const side of SIDES) {
      if (side === 0 || this.connected[side]) this.send(side, { t: 'ev', e })
    }
  }
}

export { clonePlane }
