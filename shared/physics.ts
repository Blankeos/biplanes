// Top-down flight physics in a sideways-view arena: steer toward the pad direction and the
// plane always flies forward. Left/right wrap; the top edge bounces; the ground is solid.
// Shared by the host simulation and the client's local prediction, so keep both in sync.
import { GROUND_Y, PLAY, WORLD, type Input, type PlaneView, type Side } from './protocol'

export const HIT_R = 9
export const PLANE_W = 26
export const PLANE_H = 15
export const SPEED = 84
export const TURN_RATE = 4.8 // radians per second
export const BULLET_SPEED = 230
export const BULLET_LIFE = 1.7

export const PLAY_W = PLAY.x1 - PLAY.x0
/** The plane's body touches the ground here: flying into it is a crash. */
export const CRASH_Y = GROUND_Y - 6

export const SPAWNS: Record<Side, { x: number; y: number; angle: number }> = {
  0: { x: 42, y: 100, angle: 0 },
  1: { x: 214, y: 100, angle: Math.PI },
  2: { x: 128, y: 54, angle: Math.PI / 2 },
  3: { x: 128, y: 142, angle: -Math.PI / 2 },
}

const TAU = Math.PI * 2

export function wrapX(x: number): number {
  const r = x % WORLD.w
  return r < 0 ? r + WORLD.w : r
}

export function wrapPoint(p: { x: number; y: number }) {
  p.x = wrapX(p.x)
}

/** Bullet/plane hit distance: wraps horizontally only (bullets die at the top and ground). */
export function hitDist(ax: number, ay: number, bx: number, by: number): number {
  let dx = bx - ax
  if (dx > PLAY_W / 2) dx -= PLAY_W
  else if (dx < -PLAY_W / 2) dx += PLAY_W
  return Math.hypot(dx, by - ay)
}

/** Shortest vector from a to b: wraps horizontally only (vertical bounds are walls). */
export function torusDelta(ax: number, ay: number, bx: number, by: number): { dx: number; dy: number } {
  let dx = bx - ax
  if (dx > PLAY_W / 2) dx -= PLAY_W
  else if (dx < -PLAY_W / 2) dx += PLAY_W
  return { dx, dy: by - ay }
}

export function torusDist(ax: number, ay: number, bx: number, by: number): number {
  const d = torusDelta(ax, ay, bx, by)
  return Math.hypot(d.dx, d.dy)
}

/** Normalize an angle to (-PI, PI]. */
export function normAngle(a: number): number {
  a = a % TAU
  if (a > Math.PI) a -= TAU
  else if (a <= -Math.PI) a += TAU
  return a
}

export function makePlane(side: Side): PlaneView {
  const sp = SPAWNS[side]
  return { x: sp.x, y: sp.y, vx: 0, vy: 0, angle: sp.angle, hp: 3, alive: true, active: true, respawn: 0, invuln: 0, fire: 0 }
}

export function respawnPlane(p: PlaneView, side: Side, invuln: number) {
  const sp = SPAWNS[side]
  p.x = sp.x
  p.y = sp.y
  p.vx = 0
  p.vy = 0
  p.angle = sp.angle
  p.hp = 3
  p.alive = true
  p.active = true
  p.respawn = 0
  p.invuln = invuln
  p.fire = 0
}

/** Integrate one alive plane for `dt` seconds. Dead planes are handled by the game (respawn timer). */
export function stepPlane(p: PlaneView, input: Input, dt: number) {
  p.fire = Math.max(0, p.fire - dt)
  if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt)
  if (!p.alive) {
    p.vx = 0
    p.vy = 0
    return
  }

  // Keyboard A/D: rotate directly (counter-clockwise / clockwise).
  const turn = (input.tr ? 1 : 0) - (input.tl ? 1 : 0)
  if (turn !== 0) {
    p.angle = normAngle(p.angle + turn * TURN_RATE * dt)
  } else {
    // Touch joystick: steer toward the direction being held.
    const ix = (input.r ? 1 : 0) - (input.l ? 1 : 0)
    const iy = (input.d ? 1 : 0) - (input.u ? 1 : 0)
    if (ix !== 0 || iy !== 0) {
      const want = Math.atan2(iy, ix)
      const diff = normAngle(want - p.angle)
      const max = TURN_RATE * dt
      p.angle = normAngle(p.angle + Math.max(-max, Math.min(max, diff)))
    }
  }

  // Always flying forward: turning draws an arc and a loop leaves a smoke ring.
  p.vx = Math.cos(p.angle) * SPEED
  p.vy = Math.sin(p.angle) * SPEED
  p.x += p.vx * dt
  p.y += p.vy * dt
  // Wrap left/right; the top edge bounces the plane back down; the ground crashes it (Game).
  p.x = wrapX(p.x)
  if (p.y < PLAY.y0) {
    p.y = PLAY.y0
    if (p.vy < 0) {
      p.angle = normAngle(-p.angle)
      p.vx = Math.cos(p.angle) * SPEED
      p.vy = Math.sin(p.angle) * SPEED
    }
  }
}

export function clonePlane(p: PlaneView): PlaneView {
  return {
    x: p.x,
    y: p.y,
    vx: p.vx,
    vy: p.vy,
    angle: p.angle,
    hp: p.hp,
    alive: p.alive,
    active: p.active,
    respawn: p.respawn,
    invuln: p.invuln,
    fire: p.fire,
  }
}
