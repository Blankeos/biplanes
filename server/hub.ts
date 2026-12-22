// One room: a Game plus the host's loopback and up to three guest data channels.
// Transport-agnostic; runs in the host phone's browser.
import type { ClientMsg, ServerMsg, Side } from '../shared/protocol'
import { Game, type GameOptions } from './game'

/** The minimum a transport must give us: a data channel to a phone, or the host's own loopback. */
export interface Sock {
  send(data: string): void
  close(): void
}

const GUEST_SIDES: Side[] = [1, 2, 3]

export class Hub {
  readonly game: Game
  private host: Sock | null = null
  private guests: (Sock | null)[] = [null, null, null, null]
  private guestIds = new Map<Side, string>()
  private seen = new Map<Side, number>()
  private roles = new WeakMap<Sock, Side>()
  private timer: ReturnType<typeof setInterval> | null = null
  private last = performance.now()
  private netAcc = 0

  constructor(opts: Partial<GameOptions> = {}) {
    this.game = new Game((to, msg) => this.sendTo(to, msg), opts)
    this.timer = setInterval(() => this.tick(), 16)
  }

  private sockOf(side: Side): Sock | null {
    return side === 0 ? this.host : this.guests[side]!
  }

  private sendTo(side: Side, msg: ServerMsg) {
    const s = this.sockOf(side)
    if (s) s.send(JSON.stringify(msg))
  }

  private tick() {
    const now = performance.now()
    const dt = (now - this.last) / 1000
    this.last = now
    this.game.step(dt)
    this.netAcc += dt
    if (this.netAcc >= 1 / 30) {
      this.netAcc = 0
      this.game.broadcast()
    }
    // Guests ping twice a second; a silent channel means the phone vanished.
    for (const side of GUEST_SIDES) {
      if (this.guests[side] && now - (this.seen.get(side) ?? 0) > 2500) this.drop(side)
    }
  }

  /** The host's own phone: a socket whose far end is this very tab. */
  addHost(sock: Sock) {
    this.host = sock
    this.roles.set(sock, 0)
    this.game.broadcast()
  }

  message(sock: Sock, raw: string) {
    let msg: ClientMsg
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (msg.t === 'join') {
      const id = typeof msg.id === 'string' && /^[\w-]{6,40}$/.test(msg.id) ? msg.id : ''
      if (!id) return
      // Same phone reconnecting gets its old side back; a new phone takes the first open seat.
      let side: Side | undefined = GUEST_SIDES.find((s) => this.guestIds.get(s) === id)
      if (side === undefined) {
        side = GUEST_SIDES.find((s) => !this.guests[s])
        if (side === undefined) {
          sock.send(JSON.stringify({ t: 'err', msg: 'ROOM FULL' } satisfies ServerMsg))
          sock.close()
          return
        }
        this.guestIds.set(side, id)
      }
      const old = this.guests[side]
      if (old && old !== sock) {
        this.roles.delete(old)
        try {
          old.close()
        } catch {}
      }
      this.guests[side] = sock
      this.roles.set(sock, side)
      this.seen.set(side, performance.now())
      sock.send(JSON.stringify({ t: 'you', side } satisfies ServerMsg))
      this.game.setConnected(side, true)
      return
    }
    const side = this.roles.get(sock)
    if (side === undefined) return
    if (side !== 0) this.seen.set(side, performance.now())
    if (msg.t === 'ping') return
    this.game.handle(side, msg)
  }

  close(sock: Sock) {
    const side = this.roles.get(sock)
    if (side === undefined) return
    if (side === 0) {
      if (this.host === sock) this.host = null
      return
    }
    if (this.guests[side] !== sock) return
    this.drop(side)
  }

  private drop(side: Side) {
    const sock = this.guests[side]
    if (!sock) return
    this.guests[side] = null
    this.roles.delete(sock)
    this.seen.delete(side)
    this.guestIds.delete(side)
    this.game.setConnected(side, false)
    try {
      sock.close()
    } catch {}
  }

  dispose() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

