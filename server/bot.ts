// The rivals of the solo game. A bot only gets what a player gets: it sees the planes and moves a stick.
import { CRASH_Y, BULLET_SPEED, SPEED, TURN_RATE, headingOf, normAngle, wrapDx } from '../shared/physics'
import { DT, PLAY, TICK_HZ, type Input, type Side } from '../shared/protocol'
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
}

export const RIVALS: readonly Skill[] = [
  { name: 'ROOKIE', side: 1, react: 0.4, wobble: 0.42, rest: [1.2, 2.4] },
  { name: 'VETERAN', side: 1, react: 0.22, wobble: 0.2, rest: [0.6, 1.4] },
  { name: 'ACE', side: 3, react: 0.15, wobble: 0.13, rest: [0.3, 0.9] },
]

/** Room it takes to pull out of a dive. */
const PULL_OUT = SPEED / TURN_RATE + 12
const RANGE = 120

export function makeBot(skill: Skill, random: () => number = Math.random): Bot {
  const between = (lo: number, hi: number) => lo + random() * (hi - lo)
  let input: Input = { a: -1, f: 0 }
  let look = 0
  let chase = between(2, 4) // seconds left of this attack, then of the rest after it
  let resting = false
  let away = 0
  let error = 0

  return (world) => {
    const me = world.planes[skill.side]!
    if (!me.alive) return (input = { a: -1, f: 0 })

    chase -= DT
    if (chase <= 0) {
      resting = !resting
      chase = resting ? between(...skill.rest) : between(2, 4.5)
      away = between(-0.5, 0.5) + (random() < 0.5 ? 0 : Math.PI)
    }

    // Everyone, even a rookie, sees the ground coming.
    const sink = Math.sin(me.angle)
    if (me.y + PULL_OUT * (0.4 + 0.6 * Math.max(0, sink)) > CRASH_Y) return (input = { a: headingOf(Math.cos(me.angle) < 0 ? -1 : 1, -0.9), f: 0 })

    if (--look > 0) return input
    look = Math.round(skill.react * TICK_HZ * between(0.7, 1.3))
    error = between(-skill.wobble, skill.wobble)

    // Nearest rival that can be hurt.
    let target: { dx: number; dy: number; d: number } | null = null
    for (const p of world.planes) {
      if (p === me || !p.alive || p.invuln > 0) continue
      const d = Math.hypot(wrapDx(me.x, p.x), p.y - me.y)
      if (target && d >= target.d) continue
      const t = Math.min(d, RANGE) / BULLET_SPEED // aim where it will be, not where it is
      const dx = wrapDx(me.x, p.x) + Math.cos(p.angle) * SPEED * t
      const dy = p.y - me.y + Math.sin(p.angle) * SPEED * t
      target = { dx, dy, d }
    }
    if (!target || resting) {
      // Drift back to the middle of the sky.
      const middle = (PLAY.y0 + CRASH_Y) / 2
      return (input = { a: headingOf(Math.cos(away), Math.sin(away) * 0.5 + (middle - me.y) / 60), f: 0 })
    }
    const aim = Math.atan2(target.dy, target.dx) + error
    const off = Math.abs(normAngle(aim - me.angle))
    return (input = { a: headingOf(Math.cos(aim), Math.sin(aim)), f: off < 0.22 && target.d < RANGE ? 1 : 0 })
  }
}
