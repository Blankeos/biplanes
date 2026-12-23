// Wire contract between the host phone (which runs the game) and up to three other phones.
// Side 0 is the host; sides 1-3 are guests in join order.

export const WORLD = { w: 256, h: 192 } as const
/** The top strip reserved for the HUD. */
export const HUD_H = 26
export const PLAY = { x0: 0, x1: WORLD.w, y0: HUD_H + 8, y1: WORLD.h } as const
export const GROUND_Y = 166
export const MAX_PLAYERS = 4
export const SCORE_TO_WIN = 10
export const START_HP = 3

/** The whole game runs in fixed steps, so every phone computes the same flight from the same inputs. */
export const TICK_HZ = 60
export const DT = 1 / TICK_HZ
/** A snapshot goes out every this many ticks (30 Hz). */
export const SNAPSHOT_EVERY = 2

export type Side = 0 | 1 | 2 | 3
export const SIDES: readonly Side[] = [0, 1, 2, 3]
export type Phase = 'wait' | 'count' | 'play' | 'over'

/** Headings on the wire are whole steps around the circle: 0 = right, a quarter turn = down. */
export const HEADINGS = 256
export interface Input {
  /** Wanted heading, 0..HEADINGS-1, or -1 to fly straight on. */
  a: number
  /** Trigger held. */
  f: 0 | 1
  /** Eject button held. */
  e: 0 | 1
}
export const NO_INPUT: Input = { a: -1, f: 0, e: 0 }
/** On the wire both buttons share one number. */
export const buttonsOf = (i: Input) => i.f | (i.e << 1)
export const toInput = (a: number, buttons: number): Input => ({ a, f: buttons & 1 ? 1 : 0, e: buttons & 2 ? 1 : 0 })

export interface PlaneView {
  x: number
  y: number
  angle: number // radians; 0 = right, positive = clockwise on screen
  speed: number // px per second along the nose
  rolling: boolean // on its wheels
  rising: boolean // just off the runway, still under takeoff power
  stalled: boolean // too slow to fly: the nose falls and the stick does nothing
  empty: boolean // the pilot bailed out; it falls by itself
  held: boolean // this side's eject button was down on the last tick, so only a new press counts
  hp: number
  alive: boolean
  active: boolean // playing in the current match
  respawn: number // seconds until back in the air (while dead)
  invuln: number // seconds of spawn protection left
  fire: number // fire cooldown left
}

export interface BulletView {
  id: number
  x: number
  y: number
  angle: number
  side: Side
  life: number
}

/** Out of the plane. At most one per side. */
export interface PilotView {
  side: Side
  x: number
  y: number
  vx: number
  vy: number
  chute: boolean
  popped: boolean
  landed: boolean
  dead: boolean // hit the ground too fast; the host clears it away
  by: Side | null // who shot the chute away, and gets the point if the fall kills
  age: number
}

/** Everything that moves. */
export interface World {
  planes: PlaneView[] // always length MAX_PLAYERS
  bullets: BulletView[]
  pilots: PilotView[]
}

export interface Snapshot extends World {
  tick: number
  phase: Phase
  /** The match is frozen: too few pilots, or the host phone is asleep. */
  paused: boolean
  /** The host switched away from the game. */
  away: boolean
  count: number // seconds left in the pre-round countdown
  scores: number[] // length MAX_PLAYERS
  winner: Side | null
  ready: boolean[] // length MAX_PLAYERS
  connected: boolean[] // length MAX_PLAYERS
  /** Input each side is flying with right now. */
  inputs: Input[]
  /** Newest input tick of each side that this world already includes. */
  acks: number[]
}

// ---- client -> host ----
export type ClientMsg =
  | { t: 'join'; id: string }
  | { t: 'ping' }
  /** One input per client tick, ending at tick `n`; recent ones repeat so a lost packet costs nothing. */
  | { t: 'input'; n: number; q: [a: number, buttons: number][] }
  | { t: 'ready' }
  | { t: 'start' }
  | { t: 'lobby' }
  | { t: 'bye' }

// ---- host -> clients ----
export type ServerEvent =
  | { t: 'shoot'; side: Side; x: number; y: number; angle: number }
  | { t: 'hit'; side: Side; on: Side; x: number; y: number; hp: number }
  /** `by` is the shooter, or null for flying into the ground / dropping out. */
  | { t: 'boom'; side: Side; by: Side | null; x: number; y: number; points: number }
  | { t: 'pop'; side: Side; on: Side; x: number; y: number }
  /** A pilot died outside the plane. `by` as in a boom. */
  | { t: 'splat'; side: Side; by: Side | null; x: number; y: number; points: number }
  | { t: 'eject'; side: Side; x: number; y: number }
  | { t: 'chute'; side: Side; x: number; y: number }
  | { t: 'spawn'; side: Side; x: number; y: number }
  | { t: 'go' }
  | { t: 'win'; side: Side }

/** Why the host closed a guest's seat for good. */
export type ByeReason = 'full' | 'moved' | 'closed'

export type ServerMsg =
  | { t: 'state'; s: PackedSnapshot }
  | { t: 'ev'; e: ServerEvent }
  | { t: 'you'; side: Side }
  | { t: 'bye'; why: ByeReason }

// ---- packing: a snapshot should fit in one network packet, so it travels as bare numbers ----

export type PackedSnapshot = [
  tick: number,
  phase: number,
  flags: number,
  count: number,
  winner: number,
  scores: number[],
  ready: number,
  connected: number,
  inputs: number[],
  acks: number[],
  planes: number[][],
  bullets: number[][],
  pilots: number[][],
]

const PHASES: Phase[] = ['wait', 'count', 'play', 'over']
const bits = (flags: boolean[]) => flags.reduce((n, on, i) => n | (on ? 1 << i : 0), 0)
const bit = (n: number, i: number) => (n & (1 << i)) !== 0
const r2 = (n: number) => Math.round(n * 100) / 100
const r4 = (n: number) => Math.round(n * 10000) / 10000

export function packSnapshot(s: Snapshot): PackedSnapshot {
  return [
    s.tick,
    PHASES.indexOf(s.phase),
    bits([s.paused, s.away]),
    r2(s.count),
    s.winner ?? -1,
    s.scores,
    bits(s.ready),
    bits(s.connected),
    s.inputs.flatMap((i) => [i.a, buttonsOf(i)]),
    s.acks,
    s.planes.map((p) => [r2(p.x), r2(p.y), r4(p.angle), r2(p.speed), p.hp, bits([p.alive, p.active, p.stalled, p.rolling, p.rising, p.empty, p.held]), r2(p.respawn), r2(p.invuln), r4(p.fire)]),
    s.bullets.map((b) => [b.id, r2(b.x), r2(b.y), r4(b.angle), b.side, r2(b.life)]),
    s.pilots.map((p) => [p.side, r2(p.x), r2(p.y), r2(p.vx), r2(p.vy), bits([p.chute, p.popped, p.landed, p.dead]), p.by ?? -1, r2(p.age)]),
  ]
}

export function unpackSnapshot(p: PackedSnapshot): Snapshot {
  const [tick, phase, flags, count, winner, scores, ready, connected, inputs, acks, planes, bullets, pilots] = p
  const four = (n: number) => SIDES.map((i) => bit(n, i))
  return {
    tick,
    phase: PHASES[phase]!,
    paused: bit(flags, 0),
    away: bit(flags, 1),
    count,
    winner: winner < 0 ? null : (winner as Side),
    scores,
    ready: four(ready),
    connected: four(connected),
    inputs: SIDES.map((i) => toInput(inputs[i * 2]!, inputs[i * 2 + 1]!)),
    acks,
    planes: planes.map(([x, y, angle, speed, hp, f, respawn, invuln, fire]) => ({
      x: x!,
      y: y!,
      angle: angle!,
      speed: speed!,
      hp: hp!,
      alive: bit(f!, 0),
      active: bit(f!, 1),
      stalled: bit(f!, 2),
      rolling: bit(f!, 3),
      rising: bit(f!, 4),
      empty: bit(f!, 5),
      held: bit(f!, 6),
      respawn: respawn!,
      invuln: invuln!,
      fire: fire!,
    })),
    bullets: bullets.map(([id, x, y, angle, side, life]) => ({ id: id!, x: x!, y: y!, angle: angle!, side: side as Side, life: life! })),
    pilots: pilots.map(([side, x, y, vx, vy, f, by, age]) => ({
      side: side as Side,
      x: x!,
      y: y!,
      vx: vx!,
      vy: vy!,
      chute: bit(f!, 0),
      popped: bit(f!, 1),
      landed: bit(f!, 2),
      dead: bit(f!, 3),
      by: by! < 0 ? null : (by as Side),
      age: age!,
    })),
  }
}
