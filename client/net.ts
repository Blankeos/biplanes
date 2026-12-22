// The peer-to-peer layer, on PeerJS (WebRTC data channels; its free broker only introduces the phones).
//
//   host phone:   runs the Game in this tab as `new Peer('biplanes-CODE')` and accepts the other phone.
//   guest phone:  `new Peer()` + `peer.connect('biplanes-CODE')`, sends inputs and renders snapshots.
//
// Once a channel is open every game message flows phone to phone. The host's own UI talks to the Game
// through a loopback socket, no network at all. Instances can be destroyed when leaving a room (SPA).
import Peer, { type DataConnection } from 'peerjs'
import { Hub, type Sock } from '../server/hub'
import type { ClientMsg, ServerEvent, ServerMsg, Side, Snapshot } from '../shared/protocol'

export interface NetHandlers {
  state(s: Snapshot): void
  event(e: ServerEvent): void
  err(msg: string): void
  status(online: boolean): void
  you(side: Side): void
}

const PREFIX = 'biplanes-'
// Direct P2P only: STUN tells each phone its public address; no TURN relay carries game data.
// (PeerJS's built-in config includes a free TURN relay fallback; passing our own config drops it.)
const PEER_OPTS = { config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] } }

export class Net {
  private joinMsg: { id: string } | null = null
  private hub: Hub | null = null
  private loop: Sock | null = null
  private peer: Peer | null = null
  private conn: DataConnection | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private registerTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private aliveTimer: ReturnType<typeof setInterval> | null = null
  private tries = 0
  private lock: WakeLockSentinel | null = null
  private lastData = 0
  private destroyed = false
  online = false
  private wake: () => void

  constructor(
    private code: string,
    private host: boolean,
    private h: NetHandlers,
  ) {
    if (this.host) this.startHost()
    else this.connect()

    // Phones sleep: when we come back, reconnect if the link died (and keep the screen on).
    this.wake = () => {
      if (this.destroyed || document.visibilityState !== 'visible') return
      if (this.host) {
        this.keepAwake()
        if (this.peer?.disconnected && !this.peer.destroyed) this.peer.reconnect()
      } else if (!this.conn?.open) {
        this.tries = 0
        this.connect()
      }
      this.keepAwake()
    }
    document.addEventListener('visibilitychange', this.wake)
    addEventListener('online', this.wake)
    addEventListener('pageshow', this.wake)

    // Guest liveness: ping the host twice a second and notice when snapshots stop arriving.
    this.pingTimer = setInterval(() => {
      if (!this.host && this.conn?.open) this.conn.send(JSON.stringify({ t: 'ping' }))
    }, 500)
    this.aliveTimer = setInterval(() => {
      if (this.host || !this.conn?.open || !this.online) return
      if (performance.now() - this.lastData > 2500) {
        const c = this.conn
        this.conn = null
        try {
          c.close()
        } catch {}
        this.setOnline(false)
        this.fail()
      }
    }, 1000)
  }

  /** Tear down timers, peer registration and data channels (used when navigating away client-side). */
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    if (this.retry) clearTimeout(this.retry)
    if (this.registerTimer) clearTimeout(this.registerTimer)
    if (this.pingTimer) clearInterval(this.pingTimer)
    if (this.aliveTimer) clearInterval(this.aliveTimer)
    this.retry = null
    this.registerTimer = null
    this.pingTimer = null
    this.aliveTimer = null
    document.removeEventListener('visibilitychange', this.wake)
    removeEventListener('online', this.wake)
    removeEventListener('pageshow', this.wake)
    this.hub?.dispose()
    this.hub = null
    this.loop = null
    this.conn = null
    const p = this.peer
    this.peer = null
    try {
      p?.destroy()
    } catch {}
    try {
      this.lock?.release()
    } catch {}
    this.lock = null
    this.online = false
  }

  join(id: string) {
    if (this.host || this.destroyed) return
    this.joinMsg = { id }
    this.sendJoin()
  }

  send(m: ClientMsg) {
    if (this.destroyed) return
    const raw = JSON.stringify(m)
    if (this.host) this.hub?.message(this.loop!, raw)
    else if (this.conn?.open) this.conn.send(raw)
  }

  // ---- host ----

  private startHost() {
    const hub = new Hub()
    this.hub = hub
    // The host's own phone: a socket whose far end is this very tab.
    this.loop = { send: (d) => this.deliver(d), close() {} }
    hub.addHost(this.loop)
    this.setOnline(true)
    this.keepAwake()
    this.register(0)
  }

  /** Claim the room code at the broker. After a reload the old registration can linger a few seconds: retry. */
  private register(tries: number) {
    if (this.destroyed) return
    const peer = new Peer(PREFIX + this.code, PEER_OPTS)
    this.peer = peer
    peer.on('connection', (conn) => {
      if (this.destroyed) return
      const sock: Sock = { send: (d) => conn.open && conn.send(d), close: () => conn.close() }
      conn.on('data', (d) => !this.destroyed && this.hub?.message(sock, String(d)))
      const gone = () => !this.destroyed && this.hub?.close(sock)
      conn.on('close', gone)
      conn.on('error', gone)
      conn.on('iceStateChanged', (st) => {
        if (st === 'failed' || st === 'closed') gone()
      })
    })
    // The broker link can drop while open data channels stay fine. Just re-register.
    peer.on('disconnected', () => !this.destroyed && !peer.destroyed && peer.reconnect())
    peer.on('error', (e: { type?: string }) => {
      if (this.destroyed) return
      if (e.type === 'unavailable-id' && tries < 8) {
        peer.destroy()
        this.registerTimer = setTimeout(() => this.register(tries + 1), 1500)
      }
    })
  }

  async keepAwake() {
    if (this.destroyed) return
    try {
      if (document.visibilityState === 'visible') this.lock = (await navigator.wakeLock?.request('screen')) ?? this.lock
    } catch {}
  }

  // ---- guest ----

  private connect() {
    if (this.destroyed) return
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    if (this.conn?.open) return
    if (!this.peer || this.peer.destroyed) {
      const peer = new Peer(PEER_OPTS)
      this.peer = peer
      peer.on('error', () => this.fail())
    }
    const p = this.peer
    const go = () => {
      if (this.destroyed) return
      const c = p.connect(PREFIX + this.code, { reliable: true })
      this.conn = c
      // A host that just vanished can stay registered at the broker for a while: the offer then gets
      // neither an answer nor an error. Treat a channel that never opens like a missing host.
      const stuck = setTimeout(() => {
        if (this.destroyed || this.conn !== c || c.open) return
        c.close()
        this.fail()
      }, 7000)
      c.on('open', () => {
        clearTimeout(stuck)
        if (this.destroyed) return
        this.tries = 0
        this.lastData = performance.now()
        this.keepAwake()
        this.sendJoin()
      })
      c.on('data', (d) => !this.destroyed && this.deliver(String(d)))
      const lost = () => {
        clearTimeout(stuck)
        if (this.destroyed || this.conn !== c) return
        this.setOnline(false)
        this.fail()
      }
      c.on('close', lost)
      c.on('error', lost)
    }
    if (p.open) go()
    else p.once('open', go)
  }

  private fail() {
    if (this.destroyed || this.retry) return
    this.conn = null
    this.setOnline(false)
    this.tries++
    this.retry = setTimeout(() => this.connect(), Math.min(4000, 400 * this.tries))
  }

  private sendJoin() {
    if (!this.destroyed && this.joinMsg && this.conn?.open) this.conn.send(JSON.stringify({ t: 'join', id: this.joinMsg.id }))
  }

  private setOnline(on: boolean) {
    if (this.online === on) return
    this.online = on
    this.h.status(on)
  }

  // ---- inbound from the game (host loopback or the host's reply) ----

  private deliver(raw: string) {
    if (this.destroyed) return
    this.lastData = performance.now()
    let msg: ServerMsg
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (msg.t === 'state') {
      this.setOnline(true)
      this.h.state(msg.s)
    } else if (msg.t === 'ev') this.h.event(msg.e)
    else if (msg.t === 'err') this.h.err(msg.msg)
    else if (msg.t === 'you') this.h.you(msg.side)
  }
}
