// A guest and a host joined by a simulated bad network, compared tick by tick.
import { describe, expect, test } from 'bun:test'
import { Predictor } from '../client/predict'
import { Game } from '../server/game'
import { headingOf, wrapDx } from '../shared/physics'
import { NO_INPUT, SIDES, packSnapshot, unpackSnapshot, type ClientMsg, type Input, type PackedSnapshot, type PilotView, type PlaneView, type Snapshot, type World } from '../shared/protocol'

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

interface Link {
  /** One-way delay in ticks, plus up to `jitter` more. */
  delay: number
  jitter: number
  loss: number
}

type Fly = (side: 0 | 1, t: number, me: PlaneView | undefined) => Input

/** Play `ticks` of a duel; `fly` gives each side's stick, from what that phone shows. Returns what the guest saw next to the truth. */
function duel(link: Link, ticks: number, fly: Fly, look: (t: number, host: World, guest: World) => void = () => {}) {
  const rand = rng(7)
  let t = 0
  const hostShots: number[] = []
  const game = new Game((e) => e.t === 'shoot' && e.side === 1 && hostShots.push(t), { countTime: 0.1, scoreToWin: 999 })
  game.connect(1, false)
  game.handle(0, { t: 'start' })
  const shots: number[] = []
  const guest = new Predictor(1, () => shots.push(t))
  const wire: { at: number; run: () => void }[] = []
  const send = (run: () => void) => {
    if (rand() >= link.loss) wire.push({ at: t + link.delay + Math.floor(rand() * (link.jitter + 1)), run })
  }
  const truth = new Map<number, { x: number; y: number }[]>()
  let ownError = 0
  let worstOwn = 0
  let jump = 0
  let lastX = 0
  let lastY = 0
  let n = 0
  const seen: { n: number; x: number; y: number }[] = []
  for (t = 0; t < ticks; t++) {
    for (const m of wire.filter((w) => w.at <= t)) m.run()
    wire.splice(0, wire.length, ...wire.filter((w) => w.at > t))

    game.step(fly(0, t, game.planes[0]))
    truth.set(game.snapshot().acks[1]!, game.planes.map((p) => ({ x: p.x, y: p.y })))
    if (game.tick % 2 === 0) {
      const raw = JSON.stringify(packSnapshot(game.snapshot()))
      send(() => guest.receive(unpackSnapshot(JSON.parse(raw) as PackedSnapshot)))
    }
    const msg = guest.tick(fly(1, t, guest.view(0)?.planes[1])) as Extract<ClientMsg, { t: 'input' }> | null
    if (guest.snap) n++
    if (msg) send(() => game.handle(1, msg))
    const v = guest.view(0)
    if (v && guest.snap!.phase === 'play') {
      look(t, game, v)
      const p = v.planes[1]!
      seen.push({ n, x: p.x, y: p.y })
      if (seen.length > 1) jump = Math.max(jump, Math.hypot(wrapDx(lastX, p.x), p.y - lastY))
      lastX = p.x
      lastY = p.y
    }
  }
  for (const s of seen.slice(30)) {
    const real = truth.get(s.n)
    if (!real) continue
    const e = Math.hypot(wrapDx(real[1]!.x, s.x), real[1]!.y - s.y)
    ownError += e
    worstOwn = Math.max(worstOwn, e)
  }
  return { mean: ownError / seen.length, worst: worstOwn, jump, shots, hostShots, seen: seen.length }
}

/** Weave about in the middle of the sky. */
const weave: Fly = (side, t, me) => {
  const phase = Math.floor((t + side * 17) / 23) % 4
  const level = me ? Math.max(-0.5, Math.min(0.5, (90 - me.y) / 40)) : 0
  return { a: headingOf(phase < 2 ? 1 : -1, level + (phase % 2 ? 0.2 : -0.3)), f: 0, e: 0 }
}

describe('guest prediction', () => {
  test('on a perfect link the guest sees exactly what the host will play', () => {
    const r = duel({ delay: 3, jitter: 0, loss: 0 }, 600, weave)
    expect(r.seen).toBeGreaterThan(500)
    expect(r.worst).toBeLessThan(0.5)
  })

  test('on bad Wi-Fi (100 ms round trip, jitter, 5% loss) our plane stays true and never jumps', () => {
    const r = duel({ delay: 3, jitter: 3, loss: 0.05 }, 1800, weave)
    expect(r.mean).toBeLessThan(1.5)
    expect(r.worst).toBeLessThan(8)
    // 1.4 px is one tick of normal flight
    expect(r.jump).toBeLessThan(4)
  })

  test('stalls and ceilings agree on both phones too', () => {
    // Pull straight up until it gives out, catch it, get some speed back, and again.
    const yoyo: Fly = (side, t, me) => {
      const low = !!me && me.y > 120
      return { a: (t + side * 60) % 200 < 100 ? headingOf(side ? -0.1 : 0.1, -1) : headingOf(1, low ? -0.3 : 0.4), f: 0, e: 0 }
    }
    let stalls = 0
    const r = duel({ delay: 3, jitter: 3, loss: 0.05 }, 1800, (side, t, me) => {
      if (side && me?.stalled) stalls++
      return yoyo(side, t, me)
    })
    expect(stalls).toBeGreaterThan(30)
    expect(r.mean).toBeLessThan(1.5)
    expect(r.worst).toBeLessThan(10)
    expect(r.jump).toBeLessThan(5)
  })

  test('bailing out, the chute and the run home answer on the same tick, and match the host', () => {
    const truth: Pick<PilotView, 'x' | 'y' | 'chute' | 'landed'>[] = []
    const seen: typeof truth = []
    // Up for 1.5 s, out, chute half a second later, then run for the hangar.
    const plan: Fly = (side, t) => ({ a: t < 100 ? headingOf(side ? -1 : 1, -0.6) : headingOf(side ? -1 : 1, 0), f: 0, e: side && ((t >= 100 && t < 104) || (t >= 130 && t < 134)) ? 1 : 0 })
    const first = { eject: 0, chute: 0 }
    const r = duel({ delay: 3, jitter: 3, loss: 0.05 }, 420, plan, (t, host, guest) => {
      if (host.pilots[0]) truth.push({ ...host.pilots[0] })
      const mine = guest.pilots[0]
      if (!mine) return
      seen.push({ ...mine })
      first.eject ||= t
      if (mine.chute) first.chute ||= t
    })
    expect(first).toEqual({ eject: 100, chute: 130 })
    expect(seen.some((p) => p.landed)).toBe(true)
    // Same flight, only earlier: every spot the guest showed is one the host reached too.
    for (const p of seen.slice(0, truth.length)) expect(Math.min(...truth.map((o) => Math.hypot(wrapDx(o.x, p.x), o.y - p.y)))).toBeLessThan(3)
    expect(r.worst).toBeLessThan(10)
  })

  test('pulling the trigger answers on the same tick, once per real shot', () => {
    const r = duel({ delay: 6, jitter: 0, loss: 0 }, 300, (side, t, me) => ({ ...weave(side, t, me), f: side === 1 && t >= 100 && t < 160 ? 1 : 0 }))
    expect(r.shots[0]).toBe(100)
    expect(r.shots.length).toBe(r.hostShots.length)
  })
})

describe('when the host goes quiet', () => {
  const RIGHT: Input = { a: headingOf(1, 0), f: 0, e: 0 }
  const playing = () => {
    const game = new Game(() => {}, { countTime: 0.01 })
    game.connect(1, false)
    game.handle(0, { t: 'start' })
    game.step(NO_INPUT)
    game.step(NO_INPUT)
    expect(game.phase).toBe('play')
    return game
  }
  test('the guest freezes instead of flying off on its own', () => {
    const p = new Predictor(1)
    p.receive(unpackSnapshot(packSnapshot(playing().snapshot())))
    for (let i = 0; i < 60; i++) p.tick(RIGHT)
    const x = p.view(0)!.planes[1]!.x
    for (let i = 0; i < 60; i++) expect(p.tick(RIGHT)).toBeNull()
    expect(p.view(0.01)!.planes[1]!.x).toBe(x)
  })

  test('packets that arrive out of order are ignored', () => {
    const game = playing()
    const p = new Predictor(1)
    const early = unpackSnapshot(packSnapshot(game.snapshot()))
    for (let i = 0; i < 10; i++) game.step(NO_INPUT)
    p.receive(unpackSnapshot(packSnapshot(game.snapshot())))
    p.receive(early)
    expect(p.snap!.tick).toBe(game.tick)
  })
})

test('a snapshot survives the wire and a busy one still fits in a network packet', () => {
  const game = new Game(() => {})
  for (const s of [1, 2, 3] as const) game.connect(s, false)
  game.handle(0, { t: 'start' })
  const s: Snapshot = {
    ...game.snapshot(),
    tick: 36_000,
    planes: SIDES.map(() => ({ x: 12.5, y: 99.25, angle: -1.2345, speed: 84.25, rolling: false, rising: true, stalled: true, empty: false, held: true, hp: 3, alive: true, active: true, respawn: 0, invuln: 1.2, fire: 0.1833 })),
    phase: 'play',
    away: true,
    winner: 2,
    ready: [false, true, false, true],
    inputs: SIDES.map((i) => ({ a: 200 + i, f: 1, e: i === 2 ? 1 : 0 })),
    acks: [0, 36_000, 36_001, 36_002],
    bullets: Array.from({ length: 12 }, (_, i) => ({ id: 400 + i, x: 123.45, y: 98.76, angle: -1.2345, side: (i % 4) as 0, life: 1.23 })),
    pilots: SIDES.map((side) => ({ side, x: 201.5, y: 102.25, vx: -33.25, vy: 4, chute: true, popped: false, landed: false, dead: false, by: 1, age: 10.5 })),
  }
  const raw = JSON.stringify({ t: 'state', s: packSnapshot(s) })
  expect(unpackSnapshot(JSON.parse(raw).s)).toEqual(s)
  expect(raw.length).toBeLessThan(1150)
})
