// How everything moves: planes, bullets and bailed-out pilots, in a sideways-view arena.
// Planes roll, lift off, and then always fly forward toward the heading you steer, faster downhill
// than up. Left/right wrap; the top edge is a ceiling; the ground and the hangar are solid. The host
// simulation and every guest's prediction run this same code, so it must stay free of randomness
// and clocks.
import { GROUND_Y, HEADINGS, NO_INPUT, PLAY, START_HP, WORLD, type BulletView, type Input, type PilotView, type PlaneView, type Side, type World } from './protocol'

/** What the engine settles at in level flight. */
export const SPEED = 84
export const MAX_SPEED = 130
/** How quickly speed drifts back to SPEED, per second. */
const THRUST = 0.5
/** What a vertical climb costs and a vertical dive gains, px/s per second. */
const GRAVITY = 42
/** Slower than this the wings carry less and less, and the plane sinks. */
const LIFT = 60
/** Too slow to fly at all: the nose drops until diving has won back enough speed. */
export const STALL = 45
export const RECOVERED = 62
/** How fast a stalled nose falls, radians per second. */
const DROOP = 3.2
/** Pushing up against the top edge burns this much more speed, px/s per second. */
const THIN_AIR = 40
export const TURN_RATE = 4.8 // radians per second

export const BULLET_SPEED = 230
export const BULLET_LIFE = 1.7
export const FIRE_COOLDOWN = 0.65
/** The plane's body touches the ground here: flying into it is a crash. */
export const CRASH_Y = GROUND_Y - 6
/** The hangar in the middle of the field. It stops planes and bullets alike. */
export const HANGAR = { x: WORLD.w / 2, half: 14, top: GROUND_Y - 20 } as const

/** A plane is a capsule along its fuselage, matching the sprite: 26 px nose to tail, 14 px wing to wheels. */
export const HULL_HALF = 6
export const HULL_R = 7

/** A pilot on foot, px per second. */
const RUN = 46
/** Hitting the ground faster than this is the end. A short drop is fine. */
const HARD_LANDING = 110

/** Parked at the ends of the field, facing the hangar. */
export const PARKED_Y = CRASH_Y - 1
export const SPAWNS: Record<Side, { x: number; angle: number }> = {
  0: { x: 18, angle: 0 },
  1: { x: WORLD.w - 18, angle: Math.PI },
  2: { x: 44, angle: 0 },
  3: { x: WORLD.w - 44, angle: Math.PI },
}
/** Speeding up along the runway, px/s per second, until the wheels come off. */
const ROLL = 90
const LIFTOFF = 62
/** Takeoff power lasts until the plane is well over the hangar. No stick can point it lower than this angle before. */
const CLIMB_OUT = 0.6
const AIRBORNE_Y = HANGAR.top - 22

const TAU = Math.PI * 2

export function wrapX(x: number): number {
  const r = x % WORLD.w
  return r < 0 ? r + WORLD.w : r
}

/** Shortest horizontal way from a to b across the wrapping sides. */
export function wrapDx(ax: number, bx: number): number {
  const d = wrapX(bx - ax)
  return d > WORLD.w / 2 ? d - WORLD.w : d
}

/** Normalize an angle to (-PI, PI]. */
export function normAngle(a: number): number {
  a = a % TAU
  if (a > Math.PI) a -= TAU
  else if (a <= -Math.PI) a += TAU
  return a
}

/** Turn a direction (screen dx, dy) into a wire heading. */
export function headingOf(dx: number, dy: number): number {
  const h = Math.round((Math.atan2(dy, dx) / TAU) * HEADINGS)
  return (h + HEADINGS) % HEADINGS
}

export function makePlane(side: Side, active: boolean): PlaneView {
  const sp = SPAWNS[side]
  return { x: sp.x, y: PARKED_Y, angle: sp.angle, speed: 0, rolling: true, rising: false, stalled: false, empty: false, held: true, hp: active ? START_HP : 0, alive: active, active, respawn: 0, invuln: 0, fire: 0 }
}

export function stepPlane(p: PlaneView, input: Input, dt: number) {
  p.fire = Math.max(0, p.fire - dt)
  p.invuln = Math.max(0, p.invuln - dt)

  if (p.rolling) {
    // The throttle is automatic: touch anything and off it goes.
    if (input.a >= 0 || input.f || p.speed > 0) p.speed += ROLL * dt
    p.x = wrapX(p.x + Math.cos(p.angle) * p.speed * dt)
    if (p.speed < LIFTOFF) return
    p.rolling = false
    p.rising = true
  }
  let wanted = input.a >= 0 ? (input.a / HEADINGS) * TAU : null
  if (p.rising && (wanted === null || Math.sin(wanted) > -Math.sin(CLIMB_OUT))) wanted = Math.cos(p.angle) > -0.01 ? -CLIMB_OUT : Math.PI + CLIMB_OUT

  if (p.stalled || p.empty) {
    // Nobody is steering. Straight up falls over to the right; the margin keeps rounding from deciding.
    const down = Math.cos(p.angle) > -0.01 ? 1 : -1
    const left = Math.abs(normAngle(Math.PI / 2 - p.angle))
    p.angle = normAngle(p.angle + down * Math.min(DROOP * dt, left))
  } else if (wanted !== null) {
    const diff = normAngle(wanted - p.angle)
    const max = TURN_RATE * dt
    // A full reversal is a coin flip between two turns; always take the one that climbs, away
    // from the ground. Without a rule, tiny rounding makes phones disagree about the direction.
    const dir = Math.abs(diff) > Math.PI - 0.05 ? (Math.cos(p.angle) > 0.01 ? -1 : 1) : Math.sign(diff)
    p.angle = normAngle(p.angle + dir * Math.min(max, Math.abs(diff)))
  }

  // Height is speed: climbing spends it, diving earns it, and the engine evens it out.
  const engine = p.empty ? 0 : THRUST * (SPEED - p.speed)
  const pull = p.rising ? ROLL / 2 : engine + GRAVITY * Math.sin(p.angle)
  p.speed = Math.max(0, Math.min(MAX_SPEED, p.speed + pull * dt))
  p.stalled = p.speed < (p.stalled ? RECOVERED : STALL)

  p.x = wrapX(p.x + Math.cos(p.angle) * p.speed * dt)
  p.y += (Math.sin(p.angle) * p.speed + Math.max(0, LIFT - p.speed) * 0.5) * dt
  if (p.y < AIRBORNE_Y) p.rising = false
  // A hard ceiling: you stay pressed against it, still pointing wherever you were pointing, until
  // the air up there is too thin to hold you.
  if (p.y < PLAY.y0) {
    p.y = PLAY.y0
    p.speed = Math.max(0, p.speed - THIN_AIR * dt)
  }
}

/** Has the plane flown into the ground or the hangar? Only the host may call it a crash. */
export function crashed(p: PlaneView): boolean {
  if (p.y >= CRASH_Y) return true
  if (p.y < HANGAR.top - HULL_HALF - HULL_R) return false
  // Nose, middle and tail, a bit slimmer than for bullets: a near miss should feel like one.
  return [-HULL_HALF, 0, HULL_HALF].some((along) => {
    const dx = Math.abs(wrapDx(HANGAR.x, p.x + Math.cos(p.angle) * along)) - HANGAR.half
    const dy = HANGAR.top - (p.y + Math.sin(p.angle) * along)
    return Math.hypot(Math.max(0, dx), Math.max(0, dy)) < HULL_R - 2
  })
}

const inHangar = (x: number, y: number) => y > HANGAR.top && Math.abs(wrapDx(HANGAR.x, x)) < HANGAR.half

/** Move a bullet; false once it is spent (too old, past the top, or into the ground or the hangar). */
export function stepBullet(b: BulletView, dt: number): boolean {
  b.x = wrapX(b.x + Math.cos(b.angle) * BULLET_SPEED * dt)
  b.y += Math.sin(b.angle) * BULLET_SPEED * dt
  b.life -= dt
  return b.life > 0 && b.y >= PLAY.y0 - 4 && b.y < GROUND_Y - 1 && !inHangar(b.x, b.y)
}

/** Out of the cockpit: a hop up and over, keeping some of the plane's speed. */
function bailOut(side: Side, p: PlaneView): PilotView {
  p.empty = true
  p.rising = false
  const vx = Math.cos(p.angle) * p.speed * 0.4
  const vy = Math.sin(p.angle) * p.speed * 0.35 - 70
  return { side, x: p.x, y: p.y, vx, vy, chute: false, popped: false, landed: false, dead: false, by: null, age: 0 }
}

/** How far left or right the stick leans, -1..1. */
const lean = (input: Input) => (input.a < 0 ? 0 : Math.cos((input.a / HEADINGS) * TAU))

const overHangar = (p: PilotView) => Math.abs(wrapDx(HANGAR.x, p.x)) < HANGAR.half + 3
/** At the hangar, or on its roof: a new plane is waiting. */
export const isHome = (p: PilotView) => !p.dead && p.y >= HANGAR.top && overHangar(p)

/** Fall, or drift under the chute, or run, wherever the stick leans. */
export function stepPilot(p: PilotView, input: Input, dt: number) {
  if (p.dead || isHome(p)) return // the host takes it from here
  p.age += dt
  if (p.landed) {
    const way = lean(input)
    p.vx = Math.abs(way) > 0.3 ? Math.sign(way) * RUN : 0
    p.x = wrapX(p.x + p.vx * dt)
    return
  }
  if (p.chute) {
    p.vy += (28 - p.vy) * Math.min(1, 6 * dt)
    p.vx += (lean(input) * 36 - p.vx) * Math.min(1, 4 * dt)
  } else {
    p.vy += 170 * dt
    p.vx += lean(input) * 60 * dt
  }
  p.x = wrapX(p.x + p.vx * dt)
  p.y += p.vy * dt
  const floor = overHangar(p) ? HANGAR.top : GROUND_Y
  if (p.y >= floor) {
    p.y = floor
    p.dead = p.vy > HARD_LANDING
    p.vx = 0
    p.vy = 0
    p.chute = false
    p.landed = true
    p.age = 0
  }
}

/** What pilots did during a step. */
export type Deed = { did: 'shoot'; bullet: Omit<BulletView, 'id'> } | { did: 'eject' | 'chute'; pilot: PilotView }

/** Fly every plane, follow every button, and move bullets and pilots by one step. */
export function stepWorld(w: World, inputs: readonly Input[], dt: number, tell: (side: Side, deed: Deed) => void) {
  w.planes.forEach((p, i) => {
    if (!p.active) return
    const side = i as Side
    const input = inputs[side]!
    const eject = input.e === 1 && !p.held
    p.held = input.e === 1
    const pilot = w.pilots.find((o) => o.side === side)
    if (pilot && eject && !pilot.chute && !pilot.popped && !pilot.landed) {
      pilot.chute = true
      tell(side, { did: 'chute', pilot })
    }
    if (!p.alive) return
    stepPlane(p, p.empty ? NO_INPUT : input, dt)
    if (p.empty) return
    if (eject && !p.rolling && !crashed(p)) {
      const out = bailOut(side, p)
      w.pilots.push(out)
      return tell(side, { did: 'eject', pilot: out })
    }
    if (!input.f || p.fire > 1e-6 || p.rolling || crashed(p)) return
    p.fire = FIRE_COOLDOWN
    p.invuln = 0 // whoever shoots can be shot
    tell(side, { did: 'shoot', bullet: { x: wrapX(p.x + Math.cos(p.angle) * 15), y: p.y + Math.sin(p.angle) * 15, angle: p.angle, side, life: BULLET_LIFE } })
  })
  w.bullets = w.bullets.filter((b) => stepBullet(b, dt))
  for (const p of w.pilots) stepPilot(p, inputs[p.side]!, dt)
}

/** Is this point inside the plane's fuselage? Works across the wrapping sides. */
export function hitsPlane(x: number, y: number, p: PlaneView): boolean {
  const dx = wrapDx(p.x, x)
  const dy = y - p.y
  const ux = Math.cos(p.angle)
  const uy = Math.sin(p.angle)
  const along = Math.max(-HULL_HALF, Math.min(HULL_HALF, dx * ux + dy * uy))
  return Math.hypot(dx - ux * along, dy - uy * along) <= HULL_R
}

/** What a bullet hits of someone outside a plane: the canopy is an easy target, the pilot a small one. */
export function hitsPilot(x: number, y: number, p: PilotView): 'chute' | 'pilot' | null {
  const dx = wrapDx(p.x, x)
  if (Math.hypot(dx, y - (p.y - 5)) <= 6) return 'pilot'
  return p.chute && Math.hypot(dx, y - (p.y - 20)) <= 11 ? 'chute' : null
}
