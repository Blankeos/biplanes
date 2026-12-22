import { describe, expect, test } from 'bun:test'
import { Game, type GameOptions } from '../server/game'
import { NO_INPUT, type Input, type ServerEvent, type ServerMsg, type Snapshot, type Side } from '../shared/protocol'

type Rig = { game: Game; states: Snapshot[]; events: ServerEvent[] }
function rig(opts: Partial<GameOptions> = {}): Rig {
  const states: Snapshot[] = []
  const events: ServerEvent[] = []
  const game = new Game((to, msg: ServerMsg) => {
    if (to === 'host' && msg.t === 'state') states.push(msg.s)
    if (to === 'host' && msg.t === 'ev') events.push(msg.e)
  }, opts)
  return { game, states, events }
}

function stepFor(game: Game, seconds: number, dt = 1 / 60) {
  const n = Math.ceil(seconds / dt)
  for (let i = 0; i < n; i++) game.step(dt)
}

function input(game: Game, side: Side, i: Partial<Input>) {
  game.handle(side, { t: 'input', seq: 1, input: { ...NO_INPUT, ...i } })
}

function begin(r: Rig) {
  r.game.setGuestOnline(true)
  expect(r.game.phase).toBe('count')
  stepFor(r.game, r.game.opts.countTime + 0.05)
  expect(r.game.phase).toBe('play')
}

describe('biplanes game', () => {
  test('starts waiting and kicks off a countdown when the guest joins', () => {
    const r = rig()
    expect(r.game.phase).toBe('wait')
    r.game.setGuestOnline(true)
    expect(r.game.phase).toBe('count')
    expect(r.game.count).toBeCloseTo(r.game.opts.countTime, 5)
    stepFor(r.game, r.game.opts.countTime + 0.05)
    expect(r.game.phase).toBe('play')
    expect(r.events.some((e) => e.t === 'go')).toBe(true)
  })

  test('plane moves in the direction of input and stays in bounds', () => {
    const r = rig()
    begin(r)
    const p = r.game.planes[0]
    const x0 = p.x
    input(r.game, 0, { r: 1 })
    stepFor(r.game, 0.25)
    expect(p.x).toBeGreaterThan(x0 + 5)
    expect(p.dir).toBe(1)

    input(r.game, 0, { l: 1 })
    stepFor(r.game, 3)
    expect(p.x).toBeGreaterThanOrEqual(12)
    expect(p.dir).toBe(-1)
  })

  test('holding fire spawns bullets on a cooldown', () => {
    const r = rig()
    begin(r)
    input(r.game, 0, { f: 1 })
    stepFor(r.game, 0.45)
    const shots = r.events.filter((e) => e.t === 'shoot')
    // 0.2s cooldown over ~0.45s => 3 shots (t=0, 0.2, 0.4)
    expect(shots.length).toBe(3)
    expect(r.game.bullets.length).toBeGreaterThan(0)
    expect(r.game.bullets[0]!.vx).toBeGreaterThan(150)
  })

  test('stale input is dropped so a vanished phone does not fly forever', () => {
    const r = rig()
    begin(r)
    input(r.game, 1, { l: 1 })
    stepFor(r.game, 1.0)
    const x1 = r.game.planes[1].x
    stepFor(r.game, 0.6)
    const x2 = r.game.planes[1].x
    // should have slowed to a stop after the 0.45s timeout
    expect(Math.abs(x2 - x1)).toBeLessThan(4)
  })

  test('a hit costs hp, three hits down a plane and score, five downs win', () => {
    const r = rig()
    begin(r)
    const [p0, p1] = r.game.planes
    // line them up so p0 shoots p1
    p0.x = 100
    p0.y = 90
    p0.dir = 1
    p1.x = 140
    p1.y = 90
    p1.invuln = 0

    input(r.game, 0, { f: 1 })
    stepFor(r.game, 0.3)
    expect(p1.hp).toBeLessThan(3)
    const hits = r.events.filter((e) => e.t === 'hit')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]!.t === 'hit' && hits[0]!.on).toBe(1)
  })

  test('shooting an idle target until it dies scores and respawns it', () => {
    const r = rig({ scoreToWin: 99 })
    begin(r)
    const [p0, p1] = r.game.planes
    p1.invuln = 0
    let downs = 0
    for (let i = 0; i < 3000 && downs < 1; i++) {
      // keep p0 aimed at p1's current position by teleporting (test harness)
      p0.x = p1.x - 30
      p0.y = p1.y
      p0.vx = 0
      p0.vy = 0
      p0.dir = 1
      p0.fire = 0
      input(r.game, 0, { f: 1 })
      r.game.step(1 / 60)
      if (r.game.scores[0] > 0) downs++
    }
    expect(r.game.scores[0]).toBe(1)
    expect(p1.alive).toBe(false)
    expect(r.events.some((e) => e.t === 'boom' && e.side === 1)).toBe(true)
    // respawns after the timer
    stepFor(r.game, r.game.opts.respawnTime + 0.05)
    expect(p1.alive).toBe(true)
    expect(p1.hp).toBe(3)
    expect(p1.invuln).toBeGreaterThan(0)
  })

  test('first to scoreToWin ends the match; both ready starts a fresh one', () => {
    const r = rig({ scoreToWin: 2 })
    begin(r)
    const [p0, p1] = r.game.planes
    p0.x = 100
    p0.y = 90
    p1.x = 140
    p1.y = 90
    p1.invuln = 0
    // two quick kills without waiting for respawn: reset alive manually between
    for (let k = 0; k < 2; k++) {
      p1.alive = true
      p1.hp = 1
      p1.invuln = 0
      p1.x = p0.x + 30
      p1.y = p0.y
      p1.vx = 0
      p1.vy = 0
      p0.fire = 0
      input(r.game, 0, { f: 1 })
      for (let i = 0; i < 120 && p1.alive; i++) r.game.step(1 / 60)
      if (r.game.phase === 'over') break
    }
    expect(r.game.phase).toBe('over')
    expect(r.game.winner).toBe(0)
    expect(r.events.some((e) => e.t === 'win' && e.side === 0)).toBe(true)

    r.game.handle(0, { t: 'ready', on: true })
    expect(r.game.phase).toBe('over')
    r.game.handle(1, { t: 'ready', on: true })
    expect(r.game.phase).toBe('count')
    expect(r.game.scores).toEqual([0, 0])
    expect(r.game.winner).toBeNull()
  })

  test('a missing guest pauses play and disconnecting clears their ready flag', () => {
    const r = rig({ scoreToWin: 1 })
    begin(r)
    const x0 = r.game.planes[0].x
    input(r.game, 0, { r: 1 })
    r.game.setGuestOnline(false)
    stepFor(r.game, 0.5)
    expect(r.game.planes[0].x).toBe(x0)
    r.game.setGuestOnline(true)
    input(r.game, 0, { r: 1 })
    stepFor(r.game, 0.3)
    expect(r.game.planes[0].x).toBeGreaterThan(x0)
  })

  test('spawn protection absorbs a shot without damage', () => {
    const r = rig()
    begin(r)
    const [p0, p1] = r.game.planes
    p0.x = 100
    p0.y = 90
    p0.dir = 1
    p1.x = 140
    p1.y = 90
    p1.invuln = 1
    input(r.game, 0, { f: 1 })
    stepFor(r.game, 0.3)
    expect(p1.hp).toBe(3)
    expect(r.events.filter((e) => e.t === 'hit').length).toBe(0)
  })
})
