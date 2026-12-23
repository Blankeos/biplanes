// The rivals of the solo game. A bot only gets what a player gets: it sees the planes and moves a stick.
import { CRASH_Y, BULLET_SPEED, HANGAR, TURN_RATE, headingOf, normAngle, wrapDx } from '../shared/physics'
import { DT, PLAY, TICK_HZ, type Input, type PilotView, type PlaneView, type Side } from '../shared/protocol'
import type { Bot } from './game'

export interface Skill {
  name: string
  /** One that starts on the right, across from the player. */
  side: Side
  /** Seconds between looks at the sky. */
  react: number
  /** How far off its aim can be, in radians. */
  wobble: number
  /** Seconds of level flight between attacks. */
  rest: [min: number, max: number]
  /** How likely it is to jump from a burning plane with a rival on its tail, each time it looks. */
  nerve: number
}

export const RIVALS: readonly Skill[] = [
  { name: 'ROOKIE', side: 1, react: 0.4, wobble: 0.42, rest: [1.2, 2.4], nerve: 0.03 },
  { name: 'VETERAN', side: 1, react: 0.22, wobble: 0.2, rest: [0.6, 1.4], nerve: 0.05 },
  { name: 'ACE', side: 3, react: 0.15, wobble: 0.13, rest: [0.3, 0.9], nerve: 0.06 },
]

const RANGE = 120
/** Below this speed a rival stops climbing and lets the nose down to win some back. */
const SLOW = 58
/** Keep this far below the ceiling. */
const HEADROOM = 14

/** How low the plane can go where it is heading. */
function floorAhead(me: PlaneView): number {
  const ahead = Math.cos(me.angle)
  const past = wrapDx(HANGAR.x, me.x) * Math.sign(ahead) // negative while it is still ahead
  // In a steep dive it could come out on either side.
  const behind = Math.abs(ahead) < 0.6 ? 40 : 16
  return past > -HANGAR.half - 50 && past < HANGAR.half + behind ? HANGAR.top - 8 : CRASH_Y
}

/** Is somebody lined up to shoot this plane? */
const hunted = (me: PlaneView, planes: readonly PlaneView[]) =>
  planes.some((p) => {
    if (p === me || !p.alive || p.empty) return false
    const dx = wrapDx(p.x, me.x)
    const dy = me.y - p.y
    return Math.hypot(dx, dy) < 90 && Math.abs(normAngle(Math.atan2(dy, dx) - p.angle)) < 0.3
  })

/** Out of the plane: fall fast, open the chute in time, and make for the hangar. */
function goHome(o: PilotView, wasPressing: boolean): Input {
  const open = !o.chute && !o.popped && !o.landed && o.vy > 0 && o.y > HANGAR.top - 45
  return { a: headingOf(Math.sign(wrapDx(o.x, HANGAR.x)), 0), f: 0, e: open && !wasPressing ? 1 : 0 }
}

/** A stick position, unless holding it would stall the plane or press it into the ceiling. */
function flyTo(me: PlaneView, dx: number, dy: number): number {
  const cramped = me.y < PLAY.y0 + HEADROOM || me.speed < SLOW
  return headingOf(dx, cramped && dy < 0.15 ? Math.max(0.15, Math.abs(dx) * 0.2) : dy)
}

export function makeBot(skill: Skill, random: () => number = Math.random): Bot {
  const between = (lo: number, hi: number) => lo + random() * (hi - lo)
  let input: Input = { a: -1, f: 0, e: 0 }
  let look = 0
  let chase = between(2, 4) // seconds left of this attack, then of the rest after it
  let resting = false
  let away = 0
  let error = 0

  return (world) => {
    const me = world.planes[skill.side]!
    const out = world.pilots.find((o) => o.side === skill.side)
    if (out) return (input = goHome(out, input.e === 1))
    if (!me.alive || me.empty) return (input = { a: -1, f: 0, e: 0 })

    if (me.rolling || me.rising) return (input = { a: headingOf(Math.cos(me.angle), -1), f: 0, e: 0 })

    chase -= DT
    if (chase <= 0) {
      resting = !resting
      chase = resting ? between(...skill.rest) : between(2, 4.5)
      away = between(-0.5, 0.5) + (random() < 0.5 ? 0 : Math.PI)
    }

    // Everyone, even a rookie, sees the ground coming, and the hangar on it.
    const sink = Math.sin(me.angle)
    const pullOut = me.speed / TURN_RATE + 12
    if (me.y + pullOut * (0.4 + 0.6 * Math.max(0, sink)) > floorAhead(me)) return (input = { a: headingOf(Math.cos(me.angle) < 0 ? -1 : 1, -0.9), f: 0, e: 0 })

    if (--look > 0) return input
    look = Math.round(skill.react * TICK_HZ * between(0.7, 1.3))
    if (me.hp === 1 && random() < skill.nerve && hunted(me, world.planes)) return (input = { a: -1, f: 0, e: 1 })
    error = between(-skill.wobble, skill.wobble)

    // Nearest rival that can be hurt.
    let target: { dx: number; dy: number; d: number } | null = null
    for (const p of world.planes) {
      if (p === me || !p.alive || p.empty || p.invuln > 0) continue
      const d = Math.hypot(wrapDx(me.x, p.x), p.y - me.y)
      if (target && d >= target.d) continue
      const t = Math.min(d, RANGE) / BULLET_SPEED // aim where it will be, not where it is
      const dx = wrapDx(me.x, p.x) + Math.cos(p.angle) * p.speed * t
      const dy = p.y - me.y + Math.sin(p.angle) * p.speed * t
      target = { dx, dy, d }
    }
    // Someone hanging from a parachute is an easy point, but only the better ones go for it.
    if (skill.wobble < 0.3) {
      for (const o of world.pilots) {
        const dx = wrapDx(me.x, o.x)
        const dy = o.y - 8 - me.y
        const d = Math.hypot(dx, dy)
        if (o.side !== skill.side && !o.landed && (!target || d < target.d)) target = { dx, dy, d }
      }
    }
    if (!target || resting) {
      // Drift back to the middle of the sky.
      const middle = (PLAY.y0 + CRASH_Y) / 2
      return (input = { a: flyTo(me, Math.cos(away), Math.sin(away) * 0.5 + (middle - me.y) / 60), f: 0, e: 0 })
    }
    const aim = Math.atan2(target.dy, target.dx) + error
    const off = Math.abs(normAngle(aim - me.angle))
    return (input = { a: flyTo(me, Math.cos(aim), Math.sin(aim)), f: off < 0.22 && target.d < RANGE ? 1 : 0, e: 0 })
  }
}
