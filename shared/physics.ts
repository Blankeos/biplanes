// Plane physics shared by the host simulation and the client's local prediction.
// Pure, deterministic, no timers: the same step runs on both phones.
import { WORLD, type Input, type PlaneView, type Side } from './protocol'

export const BOUNDS = { x0: 12, x1: WORLD.w - 12, y0: 28, y1: 148 } as const
export const HIT_R = 8
export const PLANE_W = 26
export const PLANE_H = 15

const ACCEL_X = 560
const ACCEL_Y = 520
const MAX_SPEED = 86
const DRAG = 3.4

export function spawnPoint(side: Side): { x: number; y: number; dir: 1 | -1 } {
  return side === 0 ? { x: 48, y: 88, dir: 1 } : { x: WORLD.w - 48, y: 88, dir: -1 }
}

export function makePlane(side: Side): PlaneView {
  const p = spawnPoint(side)
  return { x: p.x, y: p.y, vx: 0, vy: 0, dir: p.dir, hp: 3, alive: true, respawn: 0, invuln: 0, fire: 0 }
}

/** Integrate one alive plane for `dt` seconds. Dead planes are handled by the game (respawn timer). */
export function stepPlane(p: PlaneView, input: Input, dt: number) {
  p.fire = Math.max(0, p.fire - dt)
  if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt)
  if (!p.alive) return

  const ix = (input.r ? 1 : 0) - (input.l ? 1 : 0)
  const iy = (input.d ? 1 : 0) - (input.u ? 1 : 0)

  p.vx += ix * ACCEL_X * dt
  p.vy += iy * ACCEL_Y * dt

  const drag = Math.max(0, 1 - DRAG * dt)
  p.vx *= drag
  p.vy *= drag

  const sp = Math.hypot(p.vx, p.vy)
  if (sp > MAX_SPEED) {
    p.vx = (p.vx / sp) * MAX_SPEED
    p.vy = (p.vy / sp) * MAX_SPEED
  }

  p.x += p.vx * dt
  p.y += p.vy * dt

  if (p.x < BOUNDS.x0) {
    p.x = BOUNDS.x0
    if (p.vx < 0) p.vx = 0
  } else if (p.x > BOUNDS.x1) {
    p.x = BOUNDS.x1
    if (p.vx > 0) p.vx = 0
  }
  if (p.y < BOUNDS.y0) {
    p.y = BOUNDS.y0
    if (p.vy < 0) p.vy = 0
  } else if (p.y > BOUNDS.y1) {
    p.y = BOUNDS.y1
    if (p.vy > 0) p.vy = 0
  }

  if (ix !== 0) p.dir = ix > 0 ? 1 : -1
}

export function clonePlane(p: PlaneView): PlaneView {
  return { x: p.x, y: p.y, vx: p.vx, vy: p.vy, dir: p.dir, hp: p.hp, alive: p.alive, respawn: p.respawn, invuln: p.invuln, fire: p.fire }
}
