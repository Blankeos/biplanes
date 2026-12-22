import { describe, expect, test } from 'bun:test'
import { Game, type GameOptions } from '../server/game'
import { GROUND_Y, NO_INPUT, PLAY, WORLD, type Input, type ServerEvent, type ServerMsg, type Side, type Snapshot } from '../shared/protocol'
import { CRASH_Y, HIT_R, SPAWNS, torusDist, wrapX } from '../shared/physics'

type Rig = { game: Game; states: Snapshot[]; events: ServerEvent[]; sent: { to: Side; msg: ServerMsg }[] }

function rig(opts: Partial<GameOptions> = {}): Rig {
  const states: Snapshot[] = []
  const events: ServerEvent[] = []
  const sent: { to: Side; msg: ServerMsg }[] = []
  const game = new Game((to, msg: ServerMsg) => {
    sent.push({ to, msg })
    if (to === 0 && msg.t === 'state') states.push(msg.s)
    if (to === 0 && msg.t === 'ev') events.push(msg.e)
  }, opts)
  return { game, states, events, sent }
}

function stepFor(game: Game, seconds: number, dt = 1 / 60) {
  const n = Math.ceil(seconds / dt)
  for (let i = 0; i < n; i++) game.step(dt)
}

function input(game: Game, side: Side, i: Partial<Input>) {
  game.handle(side, { t: 'input', seq: 1, input: { ...NO_INPUT, ...i } })
}

function begin(r: Rig, players: Side[] = [0, 1]) {
  for (const side of players) {
    if (side !== 0) r.game.setConnected(side, true)
  }
  r.game.handle(0, { t: 'start' })
  expect(r.game.phase).toBe('count')
  stepFor(r.game, r.game.opts.countTime + 0.05)
  expect(r.game.phase).toBe('play')
}

/** Park a plane at a spot with a heading and no velocity. */
function place(game: Game, side: Side, x: number, y: number, angle = 0) {
  const p = game.planes[side]!
  p.x = x
  p.y = y
  p.angle = angle
  p.vx = 0
  p.vy = 0
  p.invuln = 0
  p.fire = 0
  return p
}

describe('biplanes game', () => {
  test('waits in lobby, needs 2 pilots to start, and only the host can start', () => {
    const r = rig()
    expect(r.game.phase).toBe('wait')
    r.game.handle(0, { t: 'start' })
    expect(r.game.phase).toBe('wait')
    r.game.setConnected(1, true)
    r.game.handle(1, { t: 'start' })
    expect(r.game.phase).toBe('wait')
    r.game.handle(0, { t: 'start' })
    expect(r.game.phase).toBe('count')
    stepFor(r.game, r.game.opts.countTime + 0.05)
    expect(r.game.phase).toBe('play')
    expect(r.events.some((e) => e.t === 'go')).toBe(true)
  })

  test('plane always flies forward, steers toward the pad direction, and wraps around edges', () => {
    const r = rig()
    begin(r)
    const p = r.game.planes[0]!
    const x0 = p.x
    stepFor(r.game, 0.3)
    expect(p.x).toBeGreaterThan(x0 + 10)
    expect(Math.abs(p.y - SPAWNS[0].y)).toBeLessThan(1)

    // steer up: angle turns toward -PI/2 and plane climbs
    input(r.game, 0, { u: 1 })
    stepFor(r.game, 0.4)
    input(r.game, 0, {})
    expect(p.angle).toBeCloseTo(-Math.PI / 2, 1)
    p.y = 120
    const y0 = p.y
    stepFor(r.game, 0.2)
    expect(p.y).toBeLessThan(y0)

    // wrapping: left/right; the top edge bounces back down instead of teleporting
    p.x = WORLD.w - 1
    p.y = PLAY.y0 + 1
    p.angle = -Math.PI / 4
    stepFor(r.game, 0.05)
    expect(p.x).toBeLessThan(10)
    expect(p.y).toBeGreaterThanOrEqual(PLAY.y0)
    expect(p.vy).toBeGreaterThan(0)
    expect(p.angle).toBeGreaterThan(0)
  })

  test('holding fire shoots along the heading on a cooldown; stale input stops firing', () => {
    const r = rig()
    begin(r)
    const p = r.game.planes[0]!
    p.angle = -Math.PI / 2
    input(r.game, 0, { f: 1 })
    stepFor(r.game, 0.45)
    const shots = r.events.filter((e) => e.t === 'shoot')
    expect(shots.length).toBe(3)
    expect(r.game.bullets.length).toBeGreaterThan(0)
    expect(r.game.bullets[0]!.vy).toBeLessThan(-150)
    // stop sending input: after the timeout the trigger is released
    const before = r.events.filter((e) => e.t === 'shoot').length
    stepFor(r.game, 1.0)
    expect(r.events.filter((e) => e.t === 'shoot').length).toBeLessThanOrEqual(before + 1)
  })

  test('bullets wrap and hits work across the seam (torus distance)', () => {
    const r = rig()
    begin(r)
    const p0 = place(r.game, 0, 230, 100, 0)
    const p1 = place(r.game, 1, 2, 100, 0)
    expect(torusDist(p0.x, p0.y, p1.x, p1.y)).toBeLessThan(40)
    input(r.game, 0, { f: 1 })
    stepFor(r.game, 0.2)
    expect(p1.hp).toBeLessThan(3)
    expect(r.events.some((e) => e.t === 'hit' && e.on === 1)).toBe(true)
  })

  test('three hits down a plane, score a point, and bail out a parachuting pilot', () => {
    const r = rig({ scoreToWin: 99 })
    begin(r)
    const p0 = place(r.game, 0, 100, 100, 0)
    const p1 = place(r.game, 1, 130, 100, Math.PI)
    let downs = 0
    for (let i = 0; i < 3000 && downs < 1; i++) {
      p0.x = p1.x - 30
      p0.y = p1.y
      p0.angle = 0
      p0.fire = 0
      input(r.game, 0, { f: 1 })
      r.game.step(1 / 60)
      if (r.game.scores[0]! > 0) downs++
    }
    expect(r.game.scores[0]).toBe(1)
    expect(p1.alive).toBe(false)
    expect(r.events.some((e) => e.t === 'boom' && e.side === 1)).toBe(true)
    expect(r.game.pilots.length).toBe(1)
    const pilot = r.game.pilots[0]!
    expect(pilot.side).toBe(1)
    // chute opens, pilot drifts down to the ground, then disappears
    stepFor(r.game, 0.5)
    expect(pilot.chute).toBe(true)
    stepFor(r.game, 4.5)
    expect(r.game.pilots.length).toBe(0)
    expect(r.game.planes[1]!.alive).toBe(true)
  })

  test('shooting a parachuting pilot pops the chute for a bonus point', () => {
    const r = rig({ scoreToWin: 99 })
    begin(r)
    const p0 = place(r.game, 0, 100, 100, 0)
    const p1 = place(r.game, 1, 130, 100, Math.PI)
    p1.hp = 1
    input(r.game, 0, { f: 1 })
    for (let i = 0; i < 120 && p1.alive; i++) r.game.step(1 / 60)
    expect(r.game.scores[0]).toBe(1)
    expect(r.game.pilots.length).toBe(1)
    // let the chute open
    input(r.game, 0, {})
    stepFor(r.game, 0.45)
    const pilot = r.game.pilots[0]!
    expect(pilot.chute).toBe(true)
    // line up under the pilot and shoot up
    p0.x = pilot.x
    p0.y = pilot.y + 22
    p0.angle = -Math.PI / 2
    p0.fire = 0
    p0.vx = 0
    p0.vy = 0
    input(r.game, 0, { f: 1 })
    for (let i = 0; i < 60 && !pilot.popped; i++) {
      p0.x = pilot.x
      p0.y = pilot.y + 22
      p0.angle = -Math.PI / 2
      p0.vx = 0
      p0.vy = 0
      r.game.step(1 / 60)
    }
    expect(pilot.popped).toBe(true)
    expect(pilot.chute).toBe(false)
    expect(r.game.scores[0]).toBe(2)
    expect(r.events.some((e) => e.t === 'pop' && e.on === 1)).toBe(true)
  })

  test('spawn shield absorbs a bullet without damage', () => {
    const r = rig()
    begin(r)
    place(r.game, 0, 100, 100, 0)
    const p1 = place(r.game, 1, 130, 100, Math.PI)
    p1.invuln = 1
    input(r.game, 0, { f: 1 })
    stepFor(r.game, 0.25)
    expect(p1.hp).toBe(3)
    expect(r.events.filter((e) => e.t === 'hit').length).toBe(0)
  })

  test('four-player free-for-all: everyone spawns, shooting any rival scores', () => {
    const r = rig({ scoreToWin: 3 })
    begin(r, [0, 1, 2, 3])
    expect(r.game.connected).toEqual([true, true, true, true])
    expect(r.game.activeSides()).toEqual([0, 1, 2, 3])
    expect(r.game.planes.every((p) => p.alive)).toBe(true)
    // side 2 shoots side 3
    const p2 = place(r.game, 2, 100, 100, 0)
    const p3 = place(r.game, 3, 130, 100, Math.PI)
    p3.hp = 1
    input(r.game, 2, { f: 1 })
    stepFor(r.game, 0.2)
    expect(r.game.scores[2]).toBe(1)
    expect(r.game.scores[0]).toBe(0)
    expect(r.events.some((e) => e.t === 'boom' && e.side === 3)).toBe(true)
  })

  test('first to scoreToWin ends the match; host rematch restarts; guest ready is tracked', () => {
    const r = rig({ scoreToWin: 2 })
    begin(r)
    const p0 = place(r.game, 0, 100, 100, 0)
    const p1 = place(r.game, 1, 130, 100, Math.PI)
    for (let k = 0; k < 2; k++) {
      p1.alive = true
      p1.hp = 1
      p1.invuln = 0
      p1.x = p0.x + 30
      p1.y = p0.y
      p1.vx = 0
      p1.vy = 0
      p0.fire = 0
      p0.x = p1.x - 30
      p0.y = p1.y
      p0.angle = 0
      input(r.game, 0, { f: 1 })
      for (let i = 0; i < 120 && p1.alive; i++) r.game.step(1 / 60)
      if (r.game.phase === 'over') break
    }
    expect(r.game.phase).toBe('over')
    expect(r.game.winner).toBe(0)
    expect(r.events.some((e) => e.t === 'win' && e.side === 0)).toBe(true)

    r.game.handle(1, { t: 'ready', on: true })
    expect(r.game.ready[1]).toBe(true)
    expect(r.game.phase).toBe('over')
    r.game.handle(0, { t: 'start' })
    expect(r.game.phase).toBe('count')
    expect(r.game.scores).toEqual([0, 0, 0, 0])
    expect(r.game.winner).toBeNull()
    expect(r.game.ready).toEqual([false, false, false, false])
  })

  test('two-player game pauses when the guest drops; three-player game keeps going without them', () => {
    const r2 = rig()
    begin(r2)
    const p = r2.game.planes[0]!
    input(r2.game, 0, { u: 1 })
    r2.game.setConnected(1, false)
    const a0 = p.angle
    stepFor(r2.game, 0.5)
    expect(p.angle).toBe(a0) // paused
    r2.game.setConnected(1, true)
    input(r2.game, 0, { u: 1 })
    stepFor(r2.game, 0.3)
    expect(p.angle).not.toBe(a0)

    const r3 = rig()
    begin(r3, [0, 1, 2])
    r3.game.setConnected(2, false)
    expect(r3.game.planes[2]!.active).toBe(false)
    expect(r3.game.planes[2]!.alive).toBe(false)
    expect(r3.game.activeSides()).toEqual([0, 1])
    const before = r3.game.planes[0]!.x
    stepFor(r3.game, 0.2)
    expect(r3.game.planes[0]!.x).not.toBe(before)
  })

  test('joining mid-match puts a phone on the sideline until the next round', () => {
    const r = rig()
    begin(r)
    r.game.setConnected(2, true)
    expect(r.game.connected[2]).toBe(true)
    expect(r.game.planes[2]!.active).toBe(false)
    expect(r.game.activeSides()).toEqual([0, 1])
    // next round includes them
    r.game.phase = 'over'
    r.game.handle(0, { t: 'start' })
    expect(r.game.phase as string).toBe('count')
    expect(r.game.activeSides()).toEqual([0, 1, 2])
  })

  test('flying down into the ground crashes: explosion, pilot, point lost, respawn', () => {
    const r = rig({ scoreToWin: 99 })
    begin(r)
    r.game.scores[0] = 2
    const p = place(r.game, 0, 100, CRASH_Y - 4, Math.PI / 2)
    stepFor(r.game, 0.2)
    expect(p.alive).toBe(false)
    expect(r.events.some((e) => e.t === 'boom' && e.side === 0)).toBe(true)
    expect(r.game.scores[0]).toBe(1)
    expect(r.game.scores[1]).toBe(0)
    expect(r.game.pilots.length).toBe(1)
    expect(r.game.pilots[0]!.side).toBe(0)
    expect(r.game.pilots[0]!.chute).toBe(true)
    // crashing at zero never goes negative
    stepFor(r.game, r.game.opts.respawnTime + 0.1)
    expect(p.alive).toBe(true)
    r.game.scores[0] = 0
    p.y = CRASH_Y - 2
    p.angle = Math.PI / 2
    stepFor(r.game, 0.15)
    expect(r.game.scores[0]).toBe(0)
  })

  test('bullets stop at the ground and at the top instead of wrapping vertically', () => {
    const r = rig()
    begin(r)
    place(r.game, 0, 100, 100, Math.PI / 2)
    input(r.game, 0, { f: 1 })
    stepFor(r.game, 0.5)
    // a bullet fired straight down reaches the ground and is removed
    expect(r.game.bullets.every((b) => b.y < GROUND_Y - 1)).toBe(true)
  })

  test('wrap helpers keep values inside the play field', () => {
    expect(wrapX(-1)).toBe(WORLD.w - 1)
    expect(wrapX(WORLD.w + 5)).toBe(5)
    expect(torusDist(2, 100, WORLD.w - 2, 100)).toBe(4)
    expect(torusDist(100, 30, 100, 150)).toBe(120)
    expect(HIT_R).toBeGreaterThan(0)
    expect(GROUND_Y).toBeGreaterThan(150)
  })
})
