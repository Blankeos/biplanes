// Wire contract between the host phone (which runs the game) and up to three other phones.
// Side 0 is the host; sides 1-3 are guests in join order.

export const WORLD = { w: 256, h: 192 } as const
/** The top strip reserved for the HUD. The play field wraps from the bottom edge back to just under it. */
export const HUD_H = 26
export const PLAY = { x0: 0, x1: WORLD.w, y0: HUD_H + 8, y1: WORLD.h } as const
export const GROUND_Y = 166
export const MAX_PLAYERS = 4
export const SCORE_TO_WIN = 5
export const START_HP = 3

export type Side = 0 | 1 | 2 | 3
export type Phase = 'wait' | 'count' | 'play' | 'over'

export interface Input {
  l: number
  r: number
  u: number
  d: number
  f: number
  tl: number // turn counter-clockwise (keyboard A)
  tr: number // turn clockwise (keyboard D)
}

export const NO_INPUT: Input = { l: 0, r: 0, u: 0, d: 0, f: 0, tl: 0, tr: 0 }

export interface PlaneView {
  x: number
  y: number
  vx: number
  vy: number
  angle: number // radians; 0 = right, positive = clockwise on screen
  hp: number
  alive: boolean
  active: boolean // playing in the current match
  respawn: number // seconds until back in the air (while dead)
  invuln: number // seconds of spawn protection left
  fire: number // fire cooldown left
}

export interface BulletView {
  id: number
  x: number
  y: number
  vx: number
  vy: number
  side: Side
  life: number
}

export interface PilotView {
  id: number
  side: Side
  x: number
  y: number
  vx: number
  vy: number
  chute: boolean
  popped: boolean
  landed: boolean
  age: number
}

export interface Snapshot {
  phase: Phase
  count: number // seconds left in the pre-round countdown
  planes: PlaneView[] // always length MAX_PLAYERS
  bullets: BulletView[]
  pilots: PilotView[]
  scores: number[] // length MAX_PLAYERS
  winner: Side | null
  ready: boolean[] // length MAX_PLAYERS
  connected: boolean[] // length MAX_PLAYERS
  active: boolean[] // length MAX_PLAYERS: in the current match
}

// ---- client -> host ----
export type ClientMsg =
  | { t: 'join'; id: string }
  | { t: 'ping' }
  | { t: 'input'; seq: number; input: Input }
  | { t: 'ready'; on: boolean }
  | { t: 'start' }

// ---- host -> clients ----
export type ServerEvent =
  | { t: 'shoot'; side: Side; x: number; y: number; angle: number }
  | { t: 'hit'; side: Side; on: Side; x: number; y: number; hp: number }
  | { t: 'boom'; side: Side; x: number; y: number }
  | { t: 'spawn'; side: Side }
  | { t: 'go' }
  | { t: 'win'; side: Side }

export type ServerMsg =
  | { t: 'state'; s: Snapshot }
  | { t: 'ev'; e: ServerEvent }
  | { t: 'err'; msg: string }
  | { t: 'you'; side: Side }
