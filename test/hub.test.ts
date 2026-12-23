import { afterEach, describe, expect, test } from 'bun:test'
import { Hub, type Sock } from '../server/hub'
import type { ClientMsg, ServerMsg } from '../shared/protocol'

let hub: Hub
let now = 0
afterEach(() => hub.dispose())

function room() {
  now = 0
  hub = new Hub(undefined, {}, () => now)
}

function phone(id: string) {
  const got: ServerMsg[] = []
  const p = {
    got,
    closed: false,
    say: (m: ClientMsg) => hub.message(sock, JSON.stringify(m)),
    side: () => got.findLast((m) => m.t === 'you')?.side,
    bye: () => got.findLast((m) => m.t === 'bye')?.why,
    hangUp: () => hub.close(sock),
  }
  const sock: Sock = {
    send: (d) => got.push(JSON.parse(d)),
    sendFast: (d) => got.push(JSON.parse(d)),
    close: () => (p.closed = true),
  }
  p.say({ t: 'join', id })
  return p
}

function wait(ms: number, talking: ReturnType<typeof phone>[] = []) {
  for (let t = 0; t < ms; t += 20) {
    now += 20
    for (const p of talking) p.say({ t: 'ping' })
    hub.advance()
  }
}

describe('seats', () => {
  test('three guests fit; the next one hears the room is full', () => {
    room()
    expect(['d-aaaaaa', 'd-bbbbbb', 'd-cccccc'].map((id) => phone(id).side())).toEqual([1, 2, 3])
    const late = phone('d-dddddd')
    expect(late.side()).toBeUndefined()
    expect(late.bye()).toBe('full')
  })

  test('a phone that dropped gets its own seat back, not a newcomer', () => {
    room()
    const a = phone('d-aaaaaa')
    a.hangUp()
    expect(hub.game.connected[1]).toBe(false)
    expect(phone('d-bbbbbb').side()).toBe(2)
    expect(phone('d-aaaaaa').side()).toBe(1)
  })

  test('an abandoned seat is given away only when nothing else is free', () => {
    room()
    const a = phone('d-aaaaaa')
    phone('d-bbbbbb')
    phone('d-cccccc')
    a.hangUp()
    expect(phone('d-dddddd').side()).toBe(1)
    expect(phone('d-aaaaaa').bye()).toBe('full')
  })

  test('opening the game in a second tab retires the first instead of fighting over the seat', () => {
    room()
    const a = phone('d-aaaaaa')
    const b = phone('d-aaaaaa')
    expect(b.side()).toBe(1)
    expect(a.bye()).toBe('moved')
    a.hangUp()
    expect(hub.game.connected[1]).toBe(true)
  })

  test('leaving on purpose frees the seat', () => {
    room()
    phone('d-aaaaaa').say({ t: 'bye' })
    expect(phone('d-bbbbbb').side()).toBe(1)
  })
})

describe('time', () => {
  test('30 snapshots a second, however uneven the timer', () => {
    room()
    const a = phone('d-aaaaaa')
    for (let i = 0; i < 100; i++) {
      now += i % 2 ? 3 : 17
      hub.advance()
    }
    const n = a.got.filter((m) => m.t === 'state').length
    expect(n).toBeGreaterThanOrEqual(29)
    expect(n).toBeLessThanOrEqual(31)
  })

  test('a silent guest is dropped, a pinging one is not', () => {
    room()
    phone('d-aaaaaa')
    const b = phone('d-bbbbbb')
    wait(3000, [b])
    expect(hub.game.connected).toEqual([true, false, true, false])
  })

  test('waking up after a sleep does not throw everyone out', () => {
    room()
    phone('d-aaaaaa')
    now += 60_000
    hub.advance()
    expect(hub.game.connected[1]).toBe(true)
    expect(hub.game.tick).toBe(0)
  })

  test('guests hear at once that the host went away, and that it left', () => {
    room()
    const a = phone('d-aaaaaa')
    hub.setAway(true)
    const s = a.got.findLast((m) => m.t === 'state')!.s
    expect(s[2] & 2).toBe(2)
    hub.dispose()
    expect(a.bye()).toBe('closed')
  })
})
