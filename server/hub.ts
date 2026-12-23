// One room: a Game plus up to three guest data channels. Transport-agnostic; runs in the host
// phone's browser, next to the host's own screen.
import {
  DT,
  NO_INPUT,
  SNAPSHOT_EVERY,
  packSnapshot,
  type ByeReason,
  type ClientMsg,
  type Input,
  type ServerEvent,
  type ServerMsg,
  type Side,
} from '../shared/protocol'
import { Game, type GameOptions } from './game'

/** The minimum a transport must give us. */
export interface Sock {
  /** Ordered and reliable: who you are, events. */
  send(data: string): void
  /** Latest-wins: snapshots, which are stale the moment the next one exists. */
  sendFast(data: string): void
  close(): void
}

const GUEST_SIDES: Side[] = [1, 2, 3]
/** Guests ping twice a second; this long without a word means the phone vanished. */
const SILENT_MS = 2500
/** After a gap this long our own phone was asleep: don't try to catch up, and don't blame the guests. */
const ASLEEP_MS = 1000

interface Seat {
  id: string
  sock: Sock | null
  seen: number
}

export class Hub {
  readonly game: Game
  /** The host's own stick, read once per tick. */
  input: () => Input = () => NO_INPUT
  /** Seats remember their phone, so someone who drops out gets the same plane back. */
  private seats = new Map<Side, Seat>()
  private timer: ReturnType<typeof setInterval>
  private last: number
  private acc = 0

  constructor(
    private onEvent: (e: ServerEvent) => void = () => {},
    opts: Partial<GameOptions> = {},
    private now: () => number = () => performance.now(),
  ) {
    this.last = now()
    this.game = new Game((e) => {
      this.onEvent(e)
      const raw = JSON.stringify({ t: 'ev', e } satisfies ServerMsg)
      for (const s of this.seats.values()) s.sock?.send(raw)
    }, opts)
    // The host's screen also calls advance() every frame; this keeps guests flying if frames stall.
    this.timer = setInterval(() => this.advance(), 16)
  }

  /** Run every tick that is due. Returns the seconds left over, for drawing between ticks. */
  advance(): number {
    const now = this.now()
    const gap = now - this.last
    this.last = now
    if (gap > ASLEEP_MS) {
      for (const s of this.seats.values()) s.seen = now
      this.acc = 0
    } else this.acc += gap / 1000
    while (this.acc >= DT) {
      this.acc -= DT
      this.game.step(this.input())
      if (this.game.tick % SNAPSHOT_EVERY === 0) this.broadcast()
    }
    for (const [side, s] of this.seats) if (s.sock && now - s.seen > SILENT_MS) this.drop(side)
    return this.acc
  }

  private broadcast() {
    if (![...this.seats.values()].some((s) => s.sock)) return
    const raw = JSON.stringify({ t: 'state', s: packSnapshot(this.game.snapshot()) } satisfies ServerMsg)
    for (const s of this.seats.values()) s.sock?.sendFast(raw)
  }

  /** Our phone went to the background (or came back): freeze the match and say so while we still can. */
  setAway(away: boolean) {
    if (this.game.away === away) return
    this.game.away = away
    this.broadcast()
  }

  message(sock: Sock, raw: string) {
    let msg: ClientMsg
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    if (msg.t === 'join') return this.join(sock, msg.id)
    const side = this.sideOf(sock)
    if (side === undefined) return
    this.seats.get(side)!.seen = this.now()
    if (msg.t === 'bye') {
      this.drop(side)
      this.seats.delete(side)
    } else if (msg.t !== 'ping') this.game.handle(side, msg)
  }

  private join(sock: Sock, id: unknown) {
    if (typeof id !== 'string' || !/^[\w-]{6,40}$/.test(id)) return
    // The same phone gets its old seat; a new one takes a free seat, or failing that an abandoned one.
    const side =
      GUEST_SIDES.find((s) => this.seats.get(s)?.id === id) ??
      GUEST_SIDES.find((s) => !this.seats.has(s)) ??
      GUEST_SIDES.find((s) => !this.seats.get(s)!.sock)
    if (side === undefined) return this.bye(sock, 'full')
    const old = this.seats.get(side)
    const same = old?.id === id
    this.seats.set(side, { id, sock, seen: this.now() })
    if (old?.sock && old.sock !== sock) this.bye(old.sock, 'moved')
    this.game.connect(side, same)
    sock.send(JSON.stringify({ t: 'you', side } satisfies ServerMsg))
  }

  private bye(sock: Sock, why: ByeReason) {
    sock.send(JSON.stringify({ t: 'bye', why } satisfies ServerMsg))
  }

  private sideOf(sock: Sock): Side | undefined {
    return GUEST_SIDES.find((s) => this.seats.get(s)?.sock === sock)
  }

  close(sock: Sock) {
    const side = this.sideOf(sock)
    if (side !== undefined) this.drop(side)
  }

  private drop(side: Side) {
    const seat = this.seats.get(side)
    if (!seat?.sock) return
    const sock = seat.sock
    seat.sock = null
    this.game.disconnect(side)
    sock.close()
  }

  /** The host is leaving for good: tell everyone, so nobody sits there reconnecting. */
  dispose() {
    clearInterval(this.timer)
    for (const s of this.seats.values()) if (s.sock) this.bye(s.sock, 'closed')
  }
}
