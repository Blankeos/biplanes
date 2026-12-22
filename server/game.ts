// Authoritative dogfight simulation. Runs in the host phone's browser; the guest only sends inputs.
import {
  NO_INPUT,
  START_HP,
  WORLD,
  type BulletView,
  type ClientMsg,
  type Input,
  type Phase,
  type PlaneView,
  type ServerEvent,
  type ServerMsg,
  type Side,
  type Snapshot,
} from '../shared/protocol'
import { HIT_R, clonePlane, makePlane, spawnPoint, stepPlane } from '../shared/physics'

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
  bulletSpeed: 220,
  scoreToWin: 5,
  inputTimeout: 0.45,
}

type Send = (to: 'host' | 'guest', msg: ServerMsg) => void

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
    dir: p.dir,
    hp: p.hp,
    alive: p.alive,
    respawn: round(p.respawn, 3),
    invuln: round(p.invuln, 3),
    fire: round(p.fire, 3),
  }
}

export class Game {
  readonly opts: GameOptions
  phase: Phase = 'wait'
  count = 0
  planes: [PlaneView, PlaneView] = [makePlane(0), makePlane(1)]
  bullets: BulletView[] = []
  scores: [number, number] = [0, 0]
  winner: Side | null = null
  ready: [boolean, boolean] = [false, false]
  guestOnline = false
  private inputs: [Input, Input] = [{ ...NO_INPUT }, { ...NO_INPUT }]
  private inputAt: [number, number] = [-Infinity, -Infinity]
  private clock = 0
  private nextBulletId = 1
  private send: Send

  constructor(send: Send, opts: Partial<GameOptions> = {}) {
    this.send = send
    this.opts = { ...DEFAULTS, ...opts }
  }

  // ---- lobby / lifecycle ----

  setGuestOnline(on: boolean) {
    if (this.guestOnline === on) return
    this.guestOnline = on
    if (!on) {
      this.inputs[1] = { ...NO_INPUT }
      this.inputAt[1] = -Infinity
      this.ready[1] = false
    } else if (this.phase === 'wait') {
      this.startMatch()
      return
    }
    this.broadcast()
  }

  startMatch() {
    this.scores = [0, 0]
    this.winner = null
    this.ready = [false, false]
    this.bullets = []
    this.nextBulletId = 1
    this.planes = [makePlane(0), makePlane(1)]
    this.planes[0].hp = START_HP
    this.planes[1].hp = START_HP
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
    if (msg.t === 'ready' && this.phase === 'over') {
      this.ready[side] = !!msg.on
      if (this.ready[0] && this.ready[1] && this.guestOnline) {
        this.startMatch()
        return
      }
      this.broadcast()
    }
  }

  // ---- simulation ----

  step(dt: number) {
    if (!(dt > 0)) return
    dt = Math.min(dt, 0.05)
    this.clock += dt

    for (const side of [0, 1] as const) {
      if (this.clock - this.inputAt[side] > this.opts.inputTimeout) this.inputs[side] = { ...NO_INPUT }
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
      for (const side of [0, 1] as const) stepPlane(this.planes[side], NO_INPUT, dt)
      return
    }

    if (this.phase !== 'play') return
    // One phone missing pauses the duel instead of leaving a sitting duck.
    if (!this.guestOnline) return

    // Planes + respawns
    for (const side of [0, 1] as const) {
      const p = this.planes[side]
      if (p.alive) {
        stepPlane(p, this.inputs[side], dt)
      } else {
        p.respawn -= dt
        if (p.respawn <= 0) {
          const sp = spawnPoint(side)
          p.x = sp.x
          p.y = sp.y
          p.vx = 0
          p.vy = 0
          p.dir = sp.dir
          p.hp = START_HP
          p.alive = true
          p.respawn = 0
          p.invuln = this.opts.invulnTime
          p.fire = 0
          this.emit({ t: 'spawn', side })
        }
      }
    }

    // Firing
    for (const side of [0, 1] as const) {
      const p = this.planes[side]
      if (!p.alive || !this.inputs[side].f || p.fire > 0) continue
      p.fire = this.opts.fireCooldown
      const bx = Math.max(2, Math.min(WORLD.w - 2, p.x + p.dir * 15))
      const by = Math.max(2, Math.min(WORLD.h - 2, p.y - 1))
      this.bullets.push({
        id: this.nextBulletId++,
        x: bx,
        y: by,
        vx: p.dir * this.opts.bulletSpeed + p.vx * 0.15,
        vy: p.vy * 0.15,
        side,
      })
      this.emit({ t: 'shoot', side, x: round(bx), y: round(by) })
    }

    // Bullets
    const kept: BulletView[] = []
    for (const b of this.bullets) {
      b.x += b.vx * dt
      b.y += b.vy * dt
      if (b.x < -6 || b.x > WORLD.w + 6 || b.y < 4 || b.y > 156) continue
      kept.push(b)
    }
    this.bullets = kept

    // Hits
    const alive: BulletView[] = []
    let won = false
    for (const b of this.bullets) {
      const enemy = (1 - b.side) as Side
      const ep = this.planes[enemy]
      if (ep.alive && Math.hypot(b.x - ep.x, b.y - ep.y) <= HIT_R) {
        if (ep.invuln > 0) continue // absorbed by spawn shield, no damage
        ep.hp -= 1
        this.emit({ t: 'hit', side: b.side, on: enemy, x: round(b.x), y: round(b.y), hp: Math.max(0, ep.hp) })
        if (ep.hp <= 0) {
          ep.hp = 0
          ep.alive = false
          ep.respawn = this.opts.respawnTime
          ep.vx = 0
          ep.vy = 0
          this.emit({ t: 'boom', side: enemy, x: round(ep.x), y: round(ep.y) })
          this.scores[b.side] += 1
          if (this.scores[b.side] >= this.opts.scoreToWin) {
            this.phase = 'over'
            this.winner = b.side
            this.ready = [false, false]
            this.bullets = []
            this.emit({ t: 'win', side: b.side })
            won = true
            break
          }
        }
        continue // bullet consumed
      }
      alive.push(b)
    }
    if (!won) this.bullets = alive
  }

  // ---- outbound ----

  snapshot(): Snapshot {
    return {
      phase: this.phase,
      count: round(this.count, 3),
      planes: [view(this.planes[0]), view(this.planes[1])],
      bullets: this.bullets.map((b) => ({ id: b.id, x: round(b.x), y: round(b.y), vx: round(b.vx), vy: round(b.vy), side: b.side })),
      scores: [this.scores[0], this.scores[1]],
      winner: this.winner,
      ready: [this.ready[0], this.ready[1]],
      connected: [true, this.guestOnline],
    }
  }

  broadcast() {
    this.send('host', { t: 'state', s: this.snapshot() })
    this.send('guest', { t: 'state', s: this.snapshot() })
  }

  private emit(e: ServerEvent) {
    this.send('host', { t: 'ev', e })
    this.send('guest', { t: 'ev', e })
  }
}

/** Exposed for tests / client prediction helpers. */
export { clonePlane }
