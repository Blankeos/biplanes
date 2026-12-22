// One duel: a Game plus the two channels (the host's own loopback and the guest's data channel).
// Transport-agnostic; runs in the host phone's browser.
import type { ClientMsg, ServerMsg, Side } from '../shared/protocol'
import { Game, type GameOptions } from './game'

/** The minimum a transport must give us: a data channel to the other phone, or the host's own loopback. */
export interface Sock {
  send(data: string): void
  close(): void
}

type Who = 'host' | 'guest'

export class Hub {
  readonly game: Game
  private socks = new Map<Who, Sock>()
  private roles = new WeakMap<Sock, Who>()
  private guestId: string | null = null
  private guestSeen = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private last = performance.now()
  private netAcc = 0

  constructor(opts: Partial<GameOptions> = {}) {
    this.game = new Game((to, msg) => this.socks.get(to)?.send(JSON.stringify(msg)), opts)
    this.timer = setInterval(() => this.tick(), 16)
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
    // The guest pings twice a second; a silent channel means the phone vanished.
    if (this.socks.has('guest') && now - this.guestSeen > 2500) this.dropGuest()
  }

  private dropGuest() {
    const sock = this.socks.get('guest')
    if (!sock) return
    this.socks.delete('guest')
    this.roles.delete(sock)
    this.guestId = null
    this.game.setGuestOnline(false)
    try {
      sock.close()
    } catch {}
  }

  /** The host's own phone: a socket whose far end is this very tab. */
  addHost(sock: Sock) {
    this.roles.set(sock, 'host')
    this.socks.set('host', sock)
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
      const current = this.socks.get('guest')
      if (current && this.guestId !== id && this.game.guestOnline) {
        sock.send(JSON.stringify({ t: 'err', msg: 'ROOM FULL' } satisfies ServerMsg))
        sock.close()
        return
      }
      if (this.guestId !== id) {
        // A different phone takes the open seat (only possible while the old guest is gone).
        this.guestId = id
        this.game.setGuestOnline(false)
      }
      const old = this.socks.get('guest')
      if (old && old !== sock) {
        this.roles.delete(old)
        old.close()
      }
      this.roles.set(sock, 'guest')
      this.socks.set('guest', sock)
      this.guestSeen = performance.now()
      this.game.setGuestOnline(true)
      return
    }
    const who = this.roles.get(sock)
    if (!who) return
    if (who === 'guest') this.guestSeen = performance.now()
    if (msg.t === 'ping') return
    const side: Side = who === 'host' ? 0 : 1
    this.game.handle(side, msg)
  }

  close(sock: Sock) {
    const who = this.roles.get(sock)
    if (!who || this.socks.get(who) !== sock) return
    if (who === 'guest') {
      this.dropGuest()
      return
    }
    this.socks.delete(who)
  }

  dispose() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
