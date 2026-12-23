import { describe, expect, test } from 'bun:test'
import { Game, type GameOptions } from '../server/game'
import { DT, GROUND_Y, NO_INPUT, PLAY, SIDES, WORLD, buttonsOf, type Input, type PlaneView, type ServerEvent, type Side } from '../shared/protocol'
import { CRASH_Y, HANGAR, MAX_SPEED, PARKED_Y, SPAWNS, SPEED, STALL, crashed, headingOf, hitsPlane, makePlane, stepPlane, wrapDx, wrapX } from '../shared/physics'

const UP = headingOf(0, -1)
const RIGHT = headingOf(1, 0)

/** A game where every pilot holds whatever `input` last set, as if their phones were on the same desk. */
function rig(opts: Partial<GameOptions> = {}) {
  const events: ServerEvent[] = []
  const game = new Game((e) => events.push(e), opts)
  const held: Input[] = SIDES.map(() => NO_INPUT)
  const n = [0, 0, 0, 0]
  const step = () => {
    for (const s of [1, 2, 3] as Side[]) if (game.connected[s]) game.handle(s, { t: 'input', n: ++n[s]!, q: [[held[s]!.a, buttonsOf(held[s]!)]] })
    game.step(held[0]!)
  }
  return { game, events, held, step }
}
type Rig = ReturnType<typeof rig>

function stepFor(r: Rig, seconds: number) {
  for (let i = 0; i < Math.ceil(seconds / DT); i++) r.step()
}

function input(r: Rig, side: Side, i: Partial<Input>) {
  r.held[side] = { ...NO_INPUT, ...i }
}

function begin(r: Rig, players: Side[] = [0, 1]) {
  for (const side of players) if (side !== 0) r.game.connect(side, false)
  r.game.handle(0, { t: 'start' })
  expect(r.game.phase).toBe('count')
  stepFor(r, r.game.opts.countTime + 0.05)
  expect(r.game.phase).toBe('play')
}

const AIRBORNE = { rolling: false, rising: false, speed: SPEED }

/** Put a plane somewhere in the air, unshielded and ready to fire. */
function place(r: Rig, side: Side, x: number, y: number, angle = 0) {
  return Object.assign(r.game.planes[side]!, { x, y, angle, invuln: 0, fire: 0, ...AIRBORNE })
}

/** Side `a` shoots side `b` down from close by. */
function shootDown(r: Rig, a: Side, b: Side) {
  const p = place(r, b, 140, 100, 0)
  p.hp = 1
  place(r, a, 100, 100, 0)
  input(r, a, { f: 1 })
  for (let i = 0; i < 120 && p.alive; i++) r.step()
  input(r, a, {})
  expect(p.alive).toBe(false)
}

describe('match flow', () => {
  test('needs 2 pilots, and only the host can start', () => {
    const r = rig()
    r.game.handle(0, { t: 'start' })
    expect(r.game.phase).toBe('wait')
    r.game.connect(1, false)
    r.game.handle(1, { t: 'start' })
    expect(r.game.phase).toBe('wait')
    r.game.handle(0, { t: 'start' })
    stepFor(r, r.game.opts.countTime + 0.05)
    expect(r.game.phase).toBe('play')
    expect(r.events.some((e) => e.t === 'go')).toBe(true)
    // and nobody can restart a match that is under way
    r.game.handle(0, { t: 'start' })
    r.game.handle(0, { t: 'lobby' })
    expect(r.game.phase).toBe('play')
  })

  test('first to the target wins; a rematch starts clean', () => {
    const r = rig({ scoreToWin: 1 })
    begin(r)
    shootDown(r, 0, 1)
    expect(r.game.phase).toBe('over')
    expect(r.game.winner).toBe(0)
    r.game.handle(1, { t: 'ready' })
    expect(r.game.ready[1]).toBe(true)
    r.game.handle(0, { t: 'start' })
    expect(r.game.phase).toBe('count')
    expect(r.game.scores).toEqual([0, 0, 0, 0])
    expect(r.game.winner).toBeNull()
    expect(r.game.ready).toEqual([false, false, false, false])
  })

  test('a duel freezes when the guest drops and resumes with a countdown', () => {
    const r = rig()
    begin(r)
    place(r, 0, 60, 60)
    const x = r.game.planes[0]!.x
    r.game.disconnect(1)
    stepFor(r, 1)
    expect(r.game.paused).toBe(true)
    expect(r.game.planes[0]!.x).toBe(x)
    r.game.connect(1, true)
    r.step()
    expect(r.game.phase as string).toBe('count')
    expect(r.game.planes[0]!.x).toBe(x)
    stepFor(r, r.game.opts.resumeTime + 0.1)
    expect(r.game.phase).toBe('play')
    expect(r.game.planes[0]!.x).not.toBe(x)
  })

  test('the host can take a frozen match back to the lobby', () => {
    const r = rig()
    begin(r)
    r.game.disconnect(1)
    stepFor(r, 0.2)
    r.game.handle(0, { t: 'lobby' })
    stepFor(r, 0.2)
    expect(r.game.phase as string).toBe('wait')
  })

  test('the match freezes while the host phone is away', () => {
    const r = rig()
    begin(r)
    r.game.away = true
    const { x } = place(r, 1, 60, 60)
    stepFor(r, 0.5)
    expect(r.game.planes[1]!.x).toBe(x)
    r.game.away = false
    r.step()
    expect(r.game.phase as string).toBe('count')
  })

  test('with 3 pilots the dogfight goes on, and the one who dropped flies back in with their score', () => {
    const r = rig()
    begin(r, [0, 1, 2])
    r.game.scores[2] = 3
    r.game.disconnect(2)
    expect(r.game.paused).toBe(false)
    expect(r.game.planes[2]!.active).toBe(false)
    r.game.connect(2, true)
    stepFor(r, r.game.opts.respawnTime + 0.1)
    expect(r.game.planes[2]!.alive).toBe(true)
    expect(r.game.scores[2]).toBe(3)
  })

  test('when two of three drop and one returns, the missing one is not left as a target', () => {
    const r = rig()
    begin(r, [0, 1, 2])
    r.game.disconnect(1)
    r.game.disconnect(2)
    r.step()
    expect(r.game.paused).toBe(true)
    r.game.connect(1, true)
    r.step()
    expect(r.game.paused).toBe(false)
    expect(r.game.planes.map((p) => p.active)).toEqual([true, true, false, false])
  })

  test('dropping out while under a parachute: a duel waits for you, a bigger fight goes on without you', () => {
    const r = rig()
    begin(r)
    place(r, 1, 60, 60)
    eject(r, 1)
    eject(r, 1)
    const { y } = r.game.pilots[0]!
    r.game.disconnect(1)
    stepFor(r, 1)
    expect(r.game.pilots[0]!.y).toBe(y)
    r.game.connect(1, true)
    stepFor(r, r.game.opts.resumeTime + 0.5)
    expect(r.game.pilots[0]!.y).toBeGreaterThan(y)

    const four = rig()
    begin(four, [0, 1, 2])
    place(four, 1, 60, 60)
    eject(four, 1)
    four.game.disconnect(1)
    four.step()
    expect(four.game.pilots).toEqual([])
    expect(four.game.planes[1]!.active).toBe(false)
    expect(four.game.paused).toBe(false)
  })

  test('a newcomer watches until the next match, even in an abandoned seat', () => {
    const r = rig()
    begin(r)
    r.game.connect(2, false)
    expect(r.game.planes[2]!.active).toBe(false)
    r.game.disconnect(1)
    r.game.connect(1, false)
    expect(r.game.planes[1]!.active).toBe(false)
    // The duel can't go on, so the host may start over with whoever is here.
    expect(r.game.paused).toBe(true)
    r.game.handle(0, { t: 'start' })
    expect(r.game.planes.map((p) => p.active)).toEqual([true, true, true, false])
  })
})

describe('takeoff', () => {
  test('planes wait on the ground until someone touches the controls', () => {
    const r = rig()
    begin(r)
    const p = r.game.planes[0]!
    stepFor(r, 1)
    expect(p).toMatchObject({ x: SPAWNS[0].x, y: PARKED_Y, rolling: true, speed: 0 })
    input(r, 0, { f: 1 })
    stepFor(r, 0.3)
    expect(p.speed).toBeGreaterThan(20)
    expect(p.y).toBe(PARKED_Y)
    expect(r.events.some((e) => e.t === 'shoot')).toBe(false) // no shooting from the ground
  })

  test('whatever the stick says, every runway clears the hangar', () => {
    for (const a of [UP, RIGHT, headingOf(-1, 0), headingOf(0, 1)]) {
      const r = rig()
      begin(r, [0, 1, 2, 3])
      for (const side of SIDES) input(r, side, { a })
      for (let t = 0; t < 2 && r.game.planes.some((p) => p.rolling || p.rising); t += DT) r.step()
      for (const p of r.game.planes) {
        expect(p).toMatchObject({ alive: true, rolling: false, rising: false })
        expect(p.y).toBeLessThan(HANGAR.top)
        expect(p.speed).toBeGreaterThan(STALL + 15)
      }
    }
  })
})

describe('flight', () => {
  test('flies forward, turns to the wanted heading, wraps sideways', () => {
    const r = rig()
    begin(r)
    const p = place(r, 0, 60, 100)
    stepFor(r, 0.1)
    expect(p.x).toBeGreaterThan(60)
    expect(p.y).toBe(100)
    input(r, 0, { a: headingOf(3, -1) }) // the stick is analog, not 8-way
    stepFor(r, 0.4)
    expect(p.angle).toBeCloseTo(Math.atan2(-1, 3), 1)
    input(r, 0, {})
    place(r, 0, WORLD.w - 1, 90, -Math.PI / 4)
    stepFor(r, 0.05)
    expect(p.x).toBeLessThan(10)
  })

  test('climbing costs speed, steeper costs more; diving earns it, and level flight evens it out', () => {
    const after = (angle: number, seconds: number, speed = SPEED) => {
      const p = { ...makePlane(0, true), ...AIRBORNE, y: 100, angle, speed }
      for (let t = 0; t < seconds; t += DT) stepPlane(p, NO_INPUT, DT)
      return p.speed
    }
    expect(after(0, 1)).toBe(SPEED)
    const shallow = after(-0.4, 0.5)
    const steep = after(-Math.PI / 2, 0.5)
    expect(shallow).toBeLessThan(SPEED - 5)
    expect(steep).toBeLessThan(shallow - 5)
    const dive = after(Math.PI / 2, 0.7)
    expect(dive).toBeGreaterThan(SPEED + 20)
    expect(after(Math.PI / 2, 5)).toBeLessThanOrEqual(MAX_SPEED)
    expect(after(0, 1, dive)).toBeLessThan(dive - 5)
    expect(after(0, 8, dive)).toBeCloseTo(SPEED, 0)
  })

  test('climbing too steeply for too long stalls: the nose drops, the stick is dead, and diving saves you', () => {
    for (const angle of [-Math.PI / 2, -1.2, -1.9]) {
      const p = { ...makePlane(0, true), ...AIRBORNE, y: 150, angle }
      const pull = { a: headingOf(Math.cos(angle), Math.sin(angle)), f: 0, e: 0 } as const
      let t = 0
      for (; !p.stalled && t < 3; t += DT) stepPlane(p, pull, DT)
      expect(p.stalled).toBe(true)
      expect(t).toBeGreaterThan(0.8)
      const top = p.y
      for (t = 0; p.stalled && t < 3; t += DT) stepPlane(p, pull, DT)
      expect(p.stalled).toBe(false)
      expect(Math.sin(p.angle)).toBeGreaterThan(0.5)
      expect(p.y - top).toBeGreaterThan(8)
      expect(p.y - top).toBeLessThan(60)
    }
  })

  test('a gentle climb can go on for ever', () => {
    const p = { ...makePlane(0, true), ...AIRBORNE, y: 150, angle: -0.35 }
    for (let t = 0; t < 5; t += DT) stepPlane(p, NO_INPUT, DT)
    expect(p.stalled).toBe(false)
  })

  test('a slow plane sinks', () => {
    const p = { ...makePlane(0, true), ...AIRBORNE, y: 100, angle: 0, speed: 48 }
    stepPlane(p, NO_INPUT, DT)
    expect(p.y).toBeGreaterThan(100)
  })

  test('the top edge is a ceiling: no bounce, no wrap, no help with the steering', () => {
    for (const angle of [-Math.PI / 2, -Math.PI / 4, (-3 * Math.PI) / 4]) {
      const r = rig()
      begin(r)
      const p = place(r, 0, 128, PLAY.y0 + 1, angle)
      input(r, 0, {})
      stepFor(r, 0.3)
      expect(p.y).toBe(PLAY.y0)
      expect(p.angle).toBeCloseTo(angle, 5)
    }
  })

  test('nobody can sit on the ceiling: even a gentle climb against it ends in a stall', () => {
    const p = { ...makePlane(0, true), ...AIRBORNE, y: PLAY.y0, angle: -0.35 }
    let t = 0
    for (; !p.stalled && t < 5; t += DT) stepPlane(p, NO_INPUT, DT)
    expect(p.stalled).toBe(true)
    expect(t).toBeGreaterThan(0.5)
    for (t = 0; t < 1; t += DT) stepPlane(p, NO_INPUT, DT)
    expect(p.y).toBeGreaterThan(PLAY.y0 + 10)
  })

  test('reversing always climbs, whichever way the plane was going', () => {
    for (const [angle, a] of [
      [0, headingOf(-1, 0)],
      [Math.PI, RIGHT],
      [-Math.PI + 0.0001, RIGHT],
    ] as const) {
      const r = rig()
      begin(r)
      const p = place(r, 0, 128, 100, angle)
      input(r, 0, { a })
      stepFor(r, 0.6)
      expect(p.y).toBeLessThan(100)
    }
  })

  test('flying into the ground costs a point, never below zero, and takes the pilot with it', () => {
    const r = rig()
    begin(r)
    r.game.scores[0] = 1
    for (const lost of [-1, 0]) {
      const p = place(r, 0, 100, CRASH_Y - 2, Math.PI / 2)
      stepFor(r, 0.1)
      expect(p.alive).toBe(false)
      expect(r.game.scores[0]).toBe(0)
      expect(r.game.pilots).toEqual([])
      const boom = r.events.findLast((e) => e.t === 'boom')!
      expect(boom.by).toBeNull()
      expect(boom.points + 0).toBe(lost)
      stepFor(r, r.game.opts.respawnTime + 0.05)
      expect(r.game.planes[0]!.alive).toBe(true)
    }
  })
})

describe('the hangar', () => {
  test('flying into it is a crash, from either side or from above', () => {
    for (const [x, y, angle] of [
      [HANGAR.x - 40, HANGAR.top + 5, 0],
      [HANGAR.x + 40, HANGAR.top + 5, Math.PI],
      [HANGAR.x, HANGAR.top - 25, Math.PI / 2],
    ] as const) {
      const r = rig()
      begin(r)
      r.game.scores[0] = 1
      const p = place(r, 0, x, y, angle)
      stepFor(r, 0.6)
      expect(p.alive).toBe(false)
      expect(p.y).toBeLessThan(CRASH_Y)
      expect(r.game.scores[0]).toBe(0)
    }
  })

  test('there is room to pass over it', () => {
    const p = { ...makePlane(0, true), ...AIRBORNE, y: HANGAR.top - 8, angle: 0 }
    for (p.x = HANGAR.x - 40; p.x < HANGAR.x + 40; p.x++) expect(crashed(p)).toBe(false)
  })

  test('it stops bullets', () => {
    const r = rig()
    begin(r)
    place(r, 0, HANGAR.x - 45, HANGAR.top + 6, 0)
    input(r, 0, { f: 1 })
    r.step()
    input(r, 0, { a: UP })
    stepFor(r, 0.3)
    expect(r.game.bullets.length).toBe(0)
  })
})

/** Press and let go of the eject button. */
function eject(r: Rig, side: Side) {
  const before = r.held[side]!
  input(r, side, { ...before, e: 1 })
  r.step()
  r.step()
  input(r, side, { ...before, e: 0 })
  r.step()
}

describe('bailing out', () => {
  test('one press gets you out, a second opens the chute, and holding the button does neither twice', () => {
    const r = rig()
    begin(r)
    const p = place(r, 0, 60, 80)
    input(r, 0, { e: 1 })
    stepFor(r, 0.3)
    const pilot = r.game.pilots[0]!
    expect(pilot).toMatchObject({ side: 0, chute: false })
    expect(p).toMatchObject({ empty: true, alive: true })
    input(r, 0, {})
    r.step()
    eject(r, 0)
    expect(pilot.chute).toBe(true)
    stepFor(r, 0.5)
    expect(pilot.vy).toBeGreaterThan(0)
    expect(pilot.vy).toBeLessThan(35)
    expect(r.events.filter((e) => e.t === 'eject' || e.t === 'chute').map((e) => e.t)).toEqual(['eject', 'chute'])
  })

  test('the stick steers a drifting pilot either way', () => {
    for (const way of [-1, 1]) {
      const r = rig()
      begin(r)
      place(r, 0, 60, 60, Math.PI / 2)
      eject(r, 0)
      eject(r, 0)
      const pilot = r.game.pilots[0]!
      input(r, 0, { a: headingOf(way, 0) })
      stepFor(r, 1.5)
      expect(wrapDx(60, pilot.x) * way).toBeGreaterThan(25)
    }
  })

  test('back on the ground you run to the hangar for a new plane, faster than waiting out a death', () => {
    const r = rig()
    begin(r)
    place(r, 0, 60, 110)
    eject(r, 0)
    eject(r, 0)
    const pilot = r.game.pilots[0]!
    for (let t = 0; t < 4 && !pilot.landed; t += DT) r.step()
    const { x } = pilot
    stepFor(r, 5)
    expect(pilot.x).toBe(x) // nobody does the walking for you
    expect(r.game.planes[0]!.alive).toBe(false)
    input(r, 0, { a: RIGHT })
    let ran = 0
    for (; ran < 5 && r.game.pilots.length; ran += DT) r.step()
    expect(ran).toBeLessThan(2)
    expect(r.game.planes[0]).toMatchObject({ alive: true, empty: false, rolling: true })
    expect(r.game.scores[0]).toBe(0)
  })

  test('drifting down onto the roof of the hangar counts too', () => {
    const r = rig()
    begin(r)
    place(r, 0, HANGAR.x - 10, 90)
    eject(r, 0)
    eject(r, 0)
    for (let t = 0; t < 4 && r.game.pilots.length; t += DT) r.step()
    expect(r.game.planes[0]!.rolling).toBe(true)
  })

  test('without the chute a long fall kills and costs a point; a short drop does not', () => {
    for (const [y, survives] of [
      [80, false],
      [148, true],
    ] as const) {
      const r = rig()
      begin(r)
      r.game.scores[0] = 1
      place(r, 0, 60, y)
      eject(r, 0)
      stepFor(r, 1.6)
      expect(r.game.pilots.length).toBe(survives ? 1 : 0)
      expect(r.game.scores[0]).toBe(survives ? 1 : 0)
      expect(r.events.some((e) => e.t === 'splat')).toBe(!survives)
      stepFor(r, r.game.opts.respawnTime + 0.1)
      expect(r.game.planes[0]!.alive).toBe(!survives)
    }
  })

  test('there is nothing to bail out of on the runway', () => {
    const r = rig()
    begin(r)
    eject(r, 0)
    expect(r.game.pilots).toEqual([])
  })

  test('the empty plane noses down and falls, and costs nobody a point', () => {
    const r = rig()
    begin(r)
    r.game.scores[0] = 2
    const p = place(r, 0, 60, 80)
    eject(r, 0)
    eject(r, 0)
    input(r, 0, { a: UP, f: 1 })
    stepFor(r, 0.4)
    expect(Math.sin(p.angle)).toBeGreaterThan(0.8) // whatever the stick says
    stepFor(r, 2)
    expect(p.alive).toBe(false)
    expect(r.game.scores).toEqual([2, 0, 0, 0])
    expect(r.events.some((e) => e.t === 'shoot')).toBe(false)
  })

  test('bailing out of a doomed plane denies the rival the point', () => {
    const r = rig()
    begin(r)
    const p = place(r, 1, 140, 100)
    p.hp = 1
    eject(r, 1)
    place(r, 0, p.x - 40, p.y + 2, 0)
    input(r, 0, { f: 1 })
    for (let i = 0; i < 60 && p.alive; i++) r.step()
    expect(p.alive).toBe(false)
    expect(r.game.scores).toEqual([0, 0, 0, 0])
  })
})

describe('guns', () => {
  test('holding fire shoots on a cooldown; a phone gone silent lets go of the trigger', () => {
    const r = rig()
    begin(r)
    place(r, 1, 128, 60, UP)
    input(r, 1, { f: 1 })
    stepFor(r, 1.4)
    const shots = () => r.events.filter((e) => e.t === 'shoot' && e.side === 1).length
    expect(shots()).toBe(3)
    for (let i = 0; i < 60; i++) r.game.step(NO_INPUT)
    const after = shots()
    expect(after).toBeLessThanOrEqual(4)
    for (let i = 0; i < 60; i++) r.game.step(NO_INPUT)
    expect(shots()).toBe(after)
  })

  test('the hit area follows the fuselage and reaches across the sides', () => {
    const p = { ...makePlane(0, true), ...AIRBORNE, x: 2, y: 100, angle: 0 }
    expect(hitsPlane(14, 100, p)).toBe(true) // nose
    expect(hitsPlane(WORLD.w - 10, 100, p)).toBe(true) // tail, across the seam
    expect(hitsPlane(2, 109, p)).toBe(false) // just under the wheels
    p.angle = Math.PI / 2
    expect(hitsPlane(2, 112, p)).toBe(true)
    expect(hitsPlane(14, 100, p)).toBe(false)
  })

  test('three hits down a plane and score', () => {
    const r = rig()
    begin(r)
    place(r, 0, 230, 100, 0) // shooting across the seam
    const p1 = place(r, 1, 10, 100, 0)
    input(r, 0, { f: 1 })
    for (let i = 0; i < 240 && p1.alive; i++) r.step()
    input(r, 0, {})
    expect(r.events.filter((e) => e.t === 'hit').length).toBe(3)
    expect(r.game.scores).toEqual([1, 0, 0, 0])
    stepFor(r, r.game.opts.respawnTime + 0.1)
    expect(r.game.planes[1]!.alive).toBe(true)
  })

  /** Side 1 hangs under a chute with side 0 about to shoot from the left, at `dy` from the pilot's boots. */
  const hanging = (dy: number) => {
    const r = rig()
    begin(r)
    place(r, 1, 140, 60)
    eject(r, 1)
    eject(r, 1)
    stepFor(r, 0.6)
    const pilot = r.game.pilots[0]!
    place(r, 0, pilot.x - 35, pilot.y + dy, 0)
    input(r, 0, { f: 1 })
    r.step()
    input(r, 0, { a: UP })
    return { r, pilot }
  }

  test('a shot chute lets the pilot fall, and the fall is the shooter’s point', () => {
    const { r, pilot } = hanging(-20)
    stepFor(r, 0.2)
    expect(pilot).toMatchObject({ popped: true, chute: false, by: 0 })
    expect(r.game.scores[0]).toBe(0)
    eject(r, 1)
    expect(pilot.chute).toBe(false) // there is no second one
    stepFor(r, 1.5)
    expect(r.game.pilots).toEqual([])
    expect(r.game.scores).toEqual([1, 0, 0, 0])
  })

  test('a shot pilot is a point at once, under the chute or on foot', () => {
    const { r, pilot } = hanging(-4)
    stepFor(r, 0.2)
    expect(r.game.pilots).toEqual([])
    expect(r.game.scores).toEqual([1, 0, 0, 0])
    r.game.pilots.push(Object.assign(pilot, { x: 200, y: GROUND_Y, landed: true, chute: false, by: null }))
    place(r, 0, 170, GROUND_Y - 10, 0)
    input(r, 0, { f: 1 })
    r.step()
    input(r, 0, { a: UP })
    stepFor(r, 0.2)
    expect(r.game.scores).toEqual([2, 0, 0, 0])
  })

  test('the spawn shield soaks up bullets', () => {
    const r = rig()
    begin(r)
    place(r, 0, 100, 100, 0)
    const p1 = place(r, 1, 140, 100, 0)
    p1.invuln = 1
    input(r, 0, { f: 1 })
    stepFor(r, 0.4)
    expect(p1.hp).toBe(3)
  })

  test('everyone takes off shielded, but shooting ends it', () => {
    const r = rig()
    begin(r)
    const [p0, p1] = r.game.planes as [PlaneView, PlaneView]
    expect(p0.invuln).toBeGreaterThan(2)
    Object.assign(p0, { y: 100, ...AIRBORNE })
    input(r, 0, { f: 1 })
    r.step()
    expect(p0.invuln).toBe(0)
    expect(p1.invuln).toBeGreaterThan(2)
  })

  test('in a four-way fight any rival counts', () => {
    const r = rig()
    begin(r, [0, 1, 2, 3])
    shootDown(r, 2, 3)
    expect(r.game.scores).toEqual([0, 0, 1, 0])
  })

  test('bullets stop at the ground', () => {
    const r = rig()
    begin(r)
    place(r, 0, 100, 100, Math.PI / 2)
    input(r, 0, { f: 1 })
    stepFor(r, 0.02)
    input(r, 0, { a: UP })
    stepFor(r, 0.4)
    expect(r.game.bullets.every((b) => b.y < GROUND_Y)).toBe(true)
    expect(r.game.bullets.length).toBe(0)
  })
})

test('sideways wrapping', () => {
  expect(wrapX(-1)).toBe(WORLD.w - 1)
  expect(wrapDx(2, WORLD.w - 2)).toBe(-4)
  expect(wrapDx(WORLD.w - 2, 2)).toBe(4)
})
