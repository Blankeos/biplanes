import { describe, expect, test } from 'bun:test'
import { Hub, type Sock } from '../server/hub'
import type { ServerMsg, Snapshot } from '../shared/protocol'

function fakeSock() {
  const sent: string[] = []
  let closed = false
  const sock: Sock = {
    send: (d) => sent.push(d),
    close: () => {
      closed = true
    },
  }
  return { sock, sent, isClosed: () => closed }
}

function msgs(sent: string[]): ServerMsg[] {
  return sent.map((s) => JSON.parse(s) as ServerMsg)
}

function lastState(sent: string[]): Snapshot | undefined {
  const states = msgs(sent).filter((m): m is { t: 'state'; s: Snapshot } => m.t === 'state')
  return states[states.length - 1]?.s
}

describe('hub', () => {
  test('assigns guest sides 1-3, rejects a 4th guest, and lets a phone reconnect to its old side', () => {
    const hub = new Hub()
    try {
      const host = fakeSock()
      hub.addHost(host.sock)
      expect(lastState(host.sent)?.phase).toBe('wait')

      const g1 = fakeSock()
      hub.message(g1.sock, JSON.stringify({ t: 'join', id: 'd-aaaaaa' }))
      expect(msgs(g1.sent).find((m) => m.t === 'you')).toEqual({ t: 'you', side: 1 })
      expect(lastState(host.sent)?.connected).toEqual([true, true, false, false])

      const g2 = fakeSock()
      hub.message(g2.sock, JSON.stringify({ t: 'join', id: 'd-bbbbbb' }))
      expect(msgs(g2.sent).find((m) => m.t === 'you')).toEqual({ t: 'you', side: 2 })
      const g3 = fakeSock()
      hub.message(g3.sock, JSON.stringify({ t: 'join', id: 'd-cccccc' }))
      expect(msgs(g3.sent).find((m) => m.t === 'you')).toEqual({ t: 'you', side: 3 })
      expect(lastState(host.sent)?.connected).toEqual([true, true, true, true])

      const g4 = fakeSock()
      hub.message(g4.sock, JSON.stringify({ t: 'join', id: 'd-dddddd' }))
      expect(msgs(g4.sent).some((m) => m.t === 'err' && m.msg === 'ROOM FULL')).toBe(true)
      expect(g4.isClosed()).toBe(true)

      // Same phone reconnects: takes its old side and the old socket is closed.
      const g1b = fakeSock()
      hub.message(g1b.sock, JSON.stringify({ t: 'join', id: 'd-aaaaaa' }))
      expect(msgs(g1b.sent).find((m) => m.t === 'you')).toEqual({ t: 'you', side: 1 })
      expect(g1.isClosed()).toBe(true)
      expect(lastState(host.sent)?.connected).toEqual([true, true, true, true])

      // Only the host can start a match.
      hub.message(g2.sock, JSON.stringify({ t: 'start' }))
      expect(lastState(host.sent)?.phase).toBe('wait')
      hub.message(host.sock, JSON.stringify({ t: 'start' }))
      expect(lastState(host.sent)?.phase).toBe('count')
      expect(lastState(host.sent)?.active).toEqual([true, true, true, true])
    } finally {
      hub.dispose()
    }
  })

  test('a guest drop frees the seat and marks them disconnected; a new phone can take it', () => {
    const hub = new Hub()
    try {
      const host = fakeSock()
      hub.addHost(host.sock)
      const g1 = fakeSock()
      hub.message(g1.sock, JSON.stringify({ t: 'join', id: 'd-aaaaaa' }))
      const g2 = fakeSock()
      hub.message(g2.sock, JSON.stringify({ t: 'join', id: 'd-bbbbbb' }))
      hub.message(host.sock, JSON.stringify({ t: 'start' }))
      expect(lastState(host.sent)?.phase).toBe('count')

      hub.close(g2.sock)
      expect(lastState(host.sent)?.connected[2]).toBe(false)
      expect(lastState(host.sent)?.planes[2]?.active).toBe(false)

      const g2b = fakeSock()
      hub.message(g2b.sock, JSON.stringify({ t: 'join', id: 'd-eeeeee' }))
      expect(msgs(g2b.sent).find((m) => m.t === 'you')).toEqual({ t: 'you', side: 2 })
      expect(lastState(host.sent)?.connected[2]).toBe(true)
      // joined mid-match: spectator until next round
      expect(lastState(host.sent)?.planes[2]?.active).toBe(false)
    } finally {
      hub.dispose()
    }
  })
})
