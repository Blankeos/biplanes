// Wire contract between the host phone (which runs the game) and the other phone.
// Only two players: side 0 is the host (red), side 1 is the guest (blue).

export const WORLD = { w: 256, h: 192 } as const
export const SCORE_TO_WIN = 5
export const START_HP = 3

export type Side = 0 | 1
export type Phase = 'wait' | 'count' | 'play' | 'over'

export interface Input {
  l: number
  r: number
  u: number
  d: number
  f: number
}

export const NO_INPUT: Input = { l: 0, r: 0, u: 0, d: 0, f: 0 }

export interface PlaneView {
  x: number
  y: number
  vx: number
  vy: number
  dir: 1 | -1
  hp: number
  alive: boolean
  respawn: number // seconds until back in the air (while dead)
  invuln: number // seconds of spawn protection left
  fire: number // fire cooldown left (host-side detail, harmless to send)
}

export interface BulletView {
  id: number
  x: number
  y: number
  vx: number
  vy: number
  side: Side
}

export interface Snapshot {
  phase: Phase
  count: number // seconds left in the pre-round countdown
  planes: [PlaneView, PlaneView]
  bullets: BulletView[]
  scores: [number, number]
  winner: Side | null
  ready: [boolean, boolean]
  connected: [boolean, boolean]
}

// ---- client -> host ----
export type ClientMsg =
  | { t: 'join'; id: string }
  | { t: 'ping' }
  | { t: 'input'; seq: number; input: Input }
  | { t: 'ready'; on: boolean }

// ---- host -> clients ----
export type ServerEvent =
  | { t: 'shoot'; side: Side; x: number; y: number }
  | { t: 'hit'; side: Side; on: Side; x: number; y: number; hp: number }
  | { t: 'boom'; side: Side; x: number; y: number }
  | { t: 'spawn'; side: Side }
  | { t: 'go' }
  | { t: 'win'; side: Side }

export type ServerMsg =
  | { t: 'state'; s: Snapshot }
  | { t: 'ev'; e: ServerEvent }
  | { t: 'err'; msg: string }
