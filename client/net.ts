// The peer-to-peer layer, on PeerJS (WebRTC data channels; its free broker only introduces the phones).
//
//   host phone:   runs the Hub in this tab as `new Peer('biplanes-CODE')` and accepts the others.
//   guest phone:  `new Peer()` + `peer.connect('biplanes-CODE')`, sends inputs and gets snapshots.
//
// Each pair of phones shares two channels: PeerJS's own one is ordered and reliable (joining, events),
// and a second one drops late packets instead of resending them, so one lost packet on bad Wi-Fi never
// holds up the ones behind it (snapshots, inputs).
import Peer, { type DataConnection } from 'peerjs'
import { makeBot, type Skill } from '../server/bot'
import { Hub, type Sock } from '../server/hub'
import { unpackSnapshot, type ByeReason, type ClientMsg, type ServerEvent, type ServerMsg, type Side, type Snapshot } from '../shared/protocol'

export interface NetHandlers {
  state(s: Snapshot): void
  event(e: ServerEvent): void
  you(side: Side): void
  /** The host ended our seat for good; no more reconnecting. */
  bye(why: ByeReason): void
  /** Host: other phones can find the room. Guest: the host is answering. */
  online(on: boolean): void
}

const PREFIX = 'biplanes-'
// Direct P2P only: STUN tells each phone its public address; no TURN relay carries game data.
// (PeerJS's built-in config includes a free TURN relay fallback; passing our own config drops it.)
const PEER_OPTS = { config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] } }
/** An offer to a phone that just vanished gets neither an answer nor an error. */
const OPEN_TIMEOUT = 7000
const SILENT_MS = 2500
/** Time for a goodbye to get out before the connection is torn down. */
const LAST_WORDS_MS = 300

/** Open the drop-late-packets channel next to PeerJS's own. Both ends call this with the same id. */
function openFast(conn: DataConnection, onData: (raw: string) => void): (raw: string) => void {
  let fast: RTCDataChannel | null = null
  try {
    fast = conn.peerConnection.createDataChannel('fast', { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 })
    fast.onmessage = (e) => onData(String(e.data))
  } catch {}
  return (raw) => {
    if (fast?.readyState === 'open') {
      if (fast.bufferedAmount < 16_000) fast.send(raw)
    } else if (conn.open) conn.send(raw)
  }
}

export abstract class Net {
  protected peer: Peer | null = null
  protected dead = false
  private isOnline = false
  private lock: WakeLockSentinel | null = null
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private wake = () => this.visibility(document.visibilityState === 'visible')

  constructor(protected h: NetHandlers) {
    for (const [target, type] of this.wakeEvents) target.addEventListener(type, this.wake)
    this.keepAwake()
  }

  private get wakeEvents(): [EventTarget, string][] {
    return [
      [document, 'visibilitychange'],
      [window, 'online'],
      [window, 'pageshow'],
    ]
  }

  abstract send(m: ClientMsg): void
  protected abstract goodbye(): void

  /** Say goodbye, then tear everything down (used when navigating away client-side). */
  destroy() {
    if (this.dead) return
    this.goodbye()
    this.dead = true
    for (const t of this.timers) clearTimeout(t)
    for (const [target, type] of this.wakeEvents) target.removeEventListener(type, this.wake)
    this.lock?.release().catch(() => {})
    const p = this.peer
    setTimeout(() => p?.destroy(), LAST_WORDS_MS)
  }

  protected visibility(visible: boolean) {
    if (visible) this.keepAwake()
  }

  private async keepAwake() {
    try {
      const lock = (await navigator.wakeLock?.request('screen')) ?? null
      if (this.dead) lock?.release().catch(() => {})
      else this.lock = lock
    } catch {}
  }

  protected after(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t)
      if (!this.dead) fn()
    }, ms)
    this.timers.add(t)
    return t
  }

  protected cancel(t: ReturnType<typeof setTimeout> | null) {
    if (t === null) return
    clearTimeout(t)
    this.timers.delete(t)
  }

  protected setOnline(on: boolean) {
    if (this.isOnline === on || this.dead) return
    this.isOnline = on
    this.h.online(on)
  }
}

/** The game runs on this phone. */
export abstract class LocalNet extends Net {
  readonly hub = new Hub((e) => !this.dead && this.h.event(e))

  send(m: ClientMsg) {
    this.hub.game.handle(0, m)
  }

  protected goodbye() {
    this.hub.dispose()
  }

  protected override visibility(visible: boolean) {
    super.visibility(visible)
    this.hub.setAway(!visible)
  }
}

/** One player against a computer pilot. No network at all. */
export class SoloNet extends LocalNet {
  constructor(rival: Skill, h: NetHandlers) {
    super(h)
    this.hub.game.seatBot(rival.side, makeBot(rival))
    this.send({ t: 'start' })
  }
}

export class HostNet extends LocalNet {
  constructor(
    private code: string,
    h: NetHandlers,
  ) {
    super(h)
    this.register()
  }

  protected override visibility(visible: boolean) {
    super.visibility(visible)
    if (visible && this.peer?.disconnected && !this.peer.destroyed) this.peer.reconnect()
  }

  /**
   * Claim the room code at the broker, and keep it claimed. After a reload the old claim can linger
   * for a while, and the broker link can drop at any time: open channels don't care, so just retry.
   */
  private register() {
    const peer = new Peer(PREFIX + this.code, PEER_OPTS)
    this.peer = peer
    let again = false
    const retry = () => {
      this.setOnline(false)
      if (again || this.dead) return
      again = true
      this.after(1500, () => {
        again = false
        if (this.peer !== peer) return
        if (peer.destroyed) this.register()
        else if (peer.disconnected) peer.reconnect()
      })
    }
    peer.on('open', () => this.setOnline(true))
    peer.on('disconnected', retry)
    peer.on('error', (e) => {
      // Guest-side trouble also lands here; only losing the broker or the code matters.
      if (e.type === 'unavailable-id') peer.destroy()
      if (peer.destroyed || peer.disconnected) retry()
    })
    peer.on('connection', (conn) => this.accept(conn))
  }

  private accept(conn: DataConnection) {
    const receive = (raw: string) => !this.dead && this.hub.message(sock, raw)
    let sendFast: (raw: string) => void = () => {}
    const sock: Sock = {
      send: (raw) => conn.open && conn.send(raw),
      sendFast: (raw) => sendFast(raw),
      close: () => conn.close(),
    }
    const gone = () => !this.dead && this.hub.close(sock)
    conn.on('open', () => (sendFast = openFast(conn, receive)))
    conn.on('data', (d) => receive(String(d)))
    conn.on('close', gone)
    conn.on('error', gone)
    conn.on('iceStateChanged', (st) => {
      if (st === 'failed' || st === 'closed') gone()
    })
  }
}

export class GuestNet extends Net {
  private conn: DataConnection | null = null
  private sendFast: ((raw: string) => void) | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private tries = 0
  private lastData = 0

  constructor(
    private code: string,
    h: NetHandlers,
    private id: string,
  ) {
    super(h)
    this.connect()
    this.watch()
  }

  send(m: ClientMsg) {
    const raw = JSON.stringify(m)
    if (m.t === 'input') this.sendFast?.(raw)
    else if (this.conn?.open) this.conn.send(raw)
  }

  protected goodbye() {
    this.send({ t: 'bye' })
  }

  protected override visibility(visible: boolean) {
    super.visibility(visible)
    // Phones sleep: don't sit out the rest of a retry delay after coming back.
    if (visible && this.retry !== null) this.connect()
  }

  /** Twice a second: tell the host we are here, and notice when it has gone quiet. */
  private watch() {
    this.after(500, () => {
      this.send({ t: 'ping' })
      if (this.sendFast && performance.now() - this.lastData > SILENT_MS) this.lost(this.conn!)
      this.watch()
    })
  }

  private connect() {
    this.cancel(this.retry)
    this.retry = null
    // A peer that lost its broker can't call anyone; start over with a fresh one.
    if (!this.peer?.open) {
      this.peer?.destroy()
      const peer = new Peer(PEER_OPTS)
      this.peer = peer
      peer.on('open', () => this.peer === peer && !this.dead && this.call(peer))
      peer.on('error', () => this.peer === peer && !this.conn?.open && this.lost(this.conn))
      this.after(OPEN_TIMEOUT, () => this.peer === peer && !peer.open && !this.conn && this.lost(null))
    } else this.call(this.peer)
  }

  private call(peer: Peer) {
    const c = peer.connect(PREFIX + this.code, { reliable: true })
    this.conn = c
    this.after(OPEN_TIMEOUT, () => !c.open && this.lost(c))
    c.on('open', () => {
      if (this.dead || this.conn !== c) return c.close()
      this.tries = 0
      this.lastData = performance.now()
      this.sendFast = openFast(c, (raw) => this.deliver(c, raw))
      c.send(JSON.stringify({ t: 'join', id: this.id } satisfies ClientMsg))
    })
    c.on('data', (d) => this.deliver(c, String(d)))
    c.on('close', () => this.lost(c))
    c.on('error', () => this.lost(c))
  }

  /** This connection is no good (any more): drop it and try again shortly. */
  private lost(c: DataConnection | null) {
    if (this.dead || this.conn !== c || this.retry !== null) return
    this.conn = null
    this.sendFast = null
    c?.close()
    this.setOnline(false)
    this.retry = this.after(Math.min(4000, 400 * ++this.tries), () => this.connect())
  }

  private deliver(c: DataConnection, raw: string) {
    if (this.dead || this.conn !== c) return
    this.lastData = performance.now()
    let msg: ServerMsg
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (msg.t === 'bye') return this.h.bye(msg.why)
    if (msg.t === 'you') this.h.you(msg.side)
    else if (msg.t === 'ev') this.h.event(msg.e)
    else if (msg.t === 'state') {
      this.setOnline(true)
      this.h.state(unpackSnapshot(msg.s))
    }
  }
}
