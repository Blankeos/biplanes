import { describe, expect, test } from 'bun:test'
import { RIVALS, makeBot, type Skill } from '../server/bot'
import { Game, type Bot } from '../server/game'
import { SPAWNS } from '../shared/physics'
import { NO_INPUT, type ServerEvent } from '../shared/protocol'

/** Repeatable dice. */
function dice(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

/** Play short matches against `rival`; `me` flies the player's plane, or nobody does. */
function matches(rival: Skill, me: Skill | null, count = 20) {
  const tally = { won: 0, crashes: 0, unfinished: 0 }
  for (let i = 0; i < count; i++) {
    const count = (e: ServerEvent) => {
      if (e.t === 'boom' && e.side === rival.side && e.by === null) tally.crashes++
    }
    const game = new Game(count, { scoreToWin: 5 })
    game.seatBot(rival.side, makeBot(rival, dice(i + 1)))
    const player: Bot | null = me && makeBot({ ...me, side: 0 }, dice(i + 1000))
    game.handle(0, { t: 'start' })
    for (let t = 0; t < 60 * 480 && game.phase !== 'over'; t++) game.step(player?.(game) ?? NO_INPUT)
    if (game.phase !== 'over') tally.unfinished++
    else if (game.winner === 0) tally.won++
  }
  return tally
}

describe('solo rivals', () => {
  test('every rival starts across from the player', () => {
    for (const r of RIVALS) expect(SPAWNS[r.side].x).toBeGreaterThan(SPAWNS[0].x)
  })

  test('they beat someone who does nothing, and stay out of the ground', () => {
    for (const r of RIVALS) expect(matches(r, null)).toEqual({ won: 0, crashes: 0, unfinished: 0 })
  })

  test('they mind their speed: hardly ever stalled', () => {
    for (const r of RIVALS) {
      const game = new Game(() => {}, { scoreToWin: 999 })
      game.seatBot(r.side, makeBot(r, dice(3)))
      const player = makeBot({ ...r, side: 0 }, dice(4))
      game.handle(0, { t: 'start' })
      let stalled = 0
      for (let t = 0; t < 60 * 120; t++) {
        game.step(player(game))
        if (game.planes[r.side]!.stalled) stalled++
      }
      expect(stalled / (60 * 120)).toBeLessThan(0.05)
    }
  })

  test('they bail out of burning planes, always open the chute, and run home', () => {
    for (const r of RIVALS) {
      const seen: string[] = []
      const game = new Game((e) => 'side' in e && e.side === r.side && seen.push(e.t === 'splat' && e.by === null ? 'fell' : e.t), { scoreToWin: 999 })
      game.seatBot(r.side, makeBot({ ...r, nerve: 1 }, dice(5)))
      const player = makeBot({ ...RIVALS[1]!, side: 0 }, dice(6))
      game.handle(0, { t: 'start' })
      for (let t = 0; t < 60 * 300; t++) game.step(player(game))
      expect(seen.filter((t) => t === 'eject').length).toBeGreaterThan(5)
      expect(seen).not.toContain('fell')
      // Hardly anyone is still out when time is up, so the rest made it back.
      expect(seen.filter((t) => t === 'spawn').length).toBeGreaterThan(5)
    }
  })

  test('each one is harder than the one before', () => {
    const [rookie, veteran, ace] = RIVALS as [Skill, Skill, Skill]
    expect(matches(rookie, veteran).won).toBeGreaterThan(15)
    expect(matches(ace, veteran).won).toBeLessThan(10)
  })

  test('a solo match pauses and carries on', () => {
    const game = new Game(() => {})
    game.seatBot(1, makeBot(RIVALS[0]!, dice(1)))
    game.handle(0, { t: 'start' })
    for (let i = 0; i < 200; i++) game.step(NO_INPUT)
    expect(game.phase).toBe('play')
    game.away = true
    const x = game.planes[1]!.x
    for (let i = 0; i < 60; i++) game.step(NO_INPUT)
    expect(game.planes[1]!.x).toBe(x)
    game.away = false
    game.step(NO_INPUT)
    expect(game.phase).toBe('count')
  })
})
