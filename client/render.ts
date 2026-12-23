// Draws the 256x192 screen. Everything lands on whole pixels in solid colours; CSS scales it up.
import { GROUND_Y, SIDES, WORLD, type PilotView, type PlaneView, type Side, type Snapshot, type World } from '../shared/protocol'
import { HANGAR, PARKED_Y, SPAWNS, wrapDx, wrapX } from '../shared/physics'
import { PAL, SIDE_COLORS, art, drawPilot, drawPlane } from './art'
import { drawText } from './font'
import type { Fx } from './fx'

const W = WORLD.w
const TAU = Math.PI * 2
/** The score bar. Planes stay below y 18: the top of the arena is at 34 and they are 32 tall. */
const HUD_H = 18
const GOLD = [PAL.white, PAL.yellow, PAL.yellow, PAL.amber]
const OUTLINE = { align: 'center', outline: PAL.ink } as const

/** The rules part comes from the newest snapshot, the moving part from wherever we are between snapshots. */
export type MatchView = Omit<Snapshot, keyof World> & World

export type Scene =
  | { is: 'title' }
  /** Before a match: whoever is here has their plane on the runway. */
  | { is: 'runway'; here: boolean[]; you: Side | null }
  | { is: 'match'; view: MatchView; you: Side; /** Names the rival in a solo game. */ rival?: string; help?: string; /** The soil is taken by a key: put the help in the sky. */ helpUp?: boolean }
  | { is: 'win'; view: MatchView; you: Side; rival?: string }

// Clouds cut from their sheet; each drifts at its own speed and wraps around.
const CLOUDS = [
  { sx: 21, sy: 35, w: 46, h: 18, speed: 5 },
  { sx: 112, sy: 43, w: 31, h: 12, speed: 2.4 },
  { sx: 62, sy: 83, w: 42, h: 16, speed: 4.2 },
  { sx: 115, sy: 114, w: 40, h: 15, speed: 3.2 },
]
const BIRD = [
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2],
]

const mod = (a: number, n: number) => ((a % n) + n) % n
const blink = (time: number, hz: number) => Math.floor(time * hz * 2) % 2 === 0

export class Renderer {
  private ctx: CanvasRenderingContext2D
  /** A few farmhouses up in the hills, different every visit. */
  private houses = [
    { x: 72, y: 158 },
    { x: 150, y: 157 },
    { x: 204, y: 159 },
  ].map(({ x, y }) => ({ x: x + Math.floor(Math.random() * 6), y, look: Math.floor(Math.random() * 4) }))
  /** Planes roll upright a little after they turn around, so flying straight up never flickers. */
  private flipped = [false, true, false, true]
  private banner = { text: '', until: 0 }

  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!
    this.ctx.imageSmoothingEnabled = false
  }

  announce(text: string, now: number) {
    this.banner = { text, until: now + 1.4 }
  }

  draw(scene: Scene, time: number, fx: Fx) {
    this.drawLand(time)
    if (scene.is === 'title') this.drawTitle(time)
    else if (scene.is === 'runway') this.drawRunway(scene.here, scene.you, time)
    else if (scene.is === 'match') this.drawMatch(scene, time, fx)
    else this.drawWin(scene, time, fx)
  }

  // ---- scenery ----

  private drawLand(time: number) {
    const { ctx } = this
    ctx.drawImage(art.background, 0, 0)
    for (const c of CLOUDS) {
      const x = mod(c.sx + c.w + time * c.speed, W + c.w) - c.w
      ctx.drawImage(art.clouds, c.sx, c.sy, c.w, c.h, Math.round(x), c.sy, c.w, c.h)
    }
    this.drawBirds(time)
    // The windsock's pole is part of the background.
    for (let k = 0; k < 9; k++) {
      ctx.fillStyle = k < 3 || k >= 6 ? '#f87838' : PAL.white
      ctx.fillRect(180 + k, 155 + Math.round(Math.sin(time * 7 - k * 0.9)), 1, 2)
    }
    for (const { x, y, look } of this.houses) {
      const house = art.houses[look]!
      const top = y - house.height
      ctx.drawImage(house, x, top)
      if (look % 2) continue // no chimney
      ctx.fillStyle = '#78b088'
      for (let k = 0; k < 2; k++) {
        const age = (time * 0.25 + k / 2) % 1
        const size = age < 0.6 ? 2 : 1
        ctx.fillRect(Math.round(x + house.width - 6 + Math.sin(age * 6) * 2 + age * 3), Math.round(top - 2 - age * 11), size, size)
      }
    }
    ctx.drawImage(art.hangar, HANGAR.x - HANGAR.half, HANGAR.top)
  }

  /** A flock crosses every half minute or so. */
  private drawBirds(time: number) {
    const lap = Math.floor(time / 28)
    const x = mod(time, 28) * 26 - 30
    this.ctx.fillStyle = PAL.ink
    for (let i = 0; i < 3; i++) {
      const bx = Math.round((lap % 2 ? x : W - x) + (lap % 2 ? -1 : 1) * i * 8)
      const by = Math.round(48 + ((lap * 37) % 60) + (i % 2 ? 5 : 0) + Math.sin(time * 2 + i) * 2)
      BIRD[blink(time + i * 0.1, 3) ? 1 : 0]!.forEach((dy, dx) => this.ctx.fillRect(bx + dx, by + dy, 1, 1))
    }
  }

  // ---- outside a match ----

  private plane(side: Side, x: number, y: number, angle: number, time: number, struck = false, flipped = Math.cos(angle) < 0) {
    drawPlane(this.ctx, side, angle, x, y, flipped, struck ? 2 : blink(time, 9) ? 1 : 0)
  }

  /** Red has Blue on its tail, all the way across and back. */
  private drawTitle(time: number) {
    const t = mod(time * 58, 760)
    const fly = (side: Side, at: number) => {
      const right = at < 380
      const x = right ? at - 40 : W + 40 - (at - 380)
      this.plane(side, x, (right ? 92 : 128) + Math.sin(at / 24) * 8, right ? Math.cos(at / 24) * 0.3 : Math.PI - Math.cos(at / 24) * 0.3, time)
    }
    fly(1, mod(t - 52, 760))
    fly(0, t)
    drawText(this.ctx, 'BIPLANES', W / 2, 26, { ...OUTLINE, scale: 3, color: [PAL.white, PAL.white, PAL.yellow, PAL.amber, PAL.red], drop: 2 })
  }

  private drawRunway(here: boolean[], you: Side | null, time: number) {
    SIDES.forEach((side) => {
      const { x, angle } = SPAWNS[side]
      const y = PARKED_Y
      if (!here[side]) return drawText(this.ctx, '?', x + 1, y - 6, { ...OUTLINE, color: '#a8c8a0' })
      this.plane(side, x, y, angle, time)
      if (side === you) this.drawYou(x, y, time)
      // Neighbours stand close: the ones in front have their names on the soil below.
      else drawText(this.ctx, SIDE_COLORS[side].name, Math.max(26, Math.min(W - 26, x + 1)), side < 2 ? y - 24 : GROUND_Y + 11, { ...OUTLINE, color: SIDE_COLORS[side].light })
    })
  }

  // ---- the match ----

  private drawMatch({ view, you, rival, help, helpUp }: Extract<Scene, { is: 'match' }>, time: number, fx: Fx) {
    const { ctx } = this
    fx.drawSmoke(ctx)
    ctx.save()
    ctx.translate(...fx.jolt)
    view.planes.forEach((p, i) => p.active && p.alive && this.drawFlying(p, i as Side, view, you, time, fx))
    this.drawBullets(view)
    for (const p of view.pilots) for (const x of wrapped(p.x)) drawPilot(ctx, { ...p, x }, time)
    fx.drawFire(ctx)
    ctx.restore()
    this.drawScores(view, you)
    if (view.paused) return

    const me = view.planes[you]!
    if (view.phase === 'count') {
      if (rival) drawText(ctx, `VS ${rival}`, W / 2, 30, { ...OUTLINE })
      drawText(ctx, view.count > 0.55 ? 'READY' : 'FIGHT!', W / 2, 43, { ...OUTLINE, scale: 3, color: GOLD, drop: 1 })
    } else if (time < this.banner.until) {
      drawText(ctx, this.banner.text, W / 2, 28, { ...OUTLINE, color: PAL.yellow })
    }
    if (help) drawText(ctx, help, W / 2, helpUp ? 76 : 178, { ...OUTLINE })
    const out = view.pilots.find((p) => p.side === you)
    if (!me.active) drawText(ctx, 'NEXT MATCH IS YOURS', W / 2, 28, { ...OUTLINE })
    else if (view.phase !== 'play') return
    else if (out) this.drawWayHome(out, time)
    else if (!me.alive || me.empty) {
      drawText(ctx, String(Math.max(1, Math.ceil(me.respawn * 2))), SPAWNS[you].x, PARKED_Y - 12, { ...OUTLINE, scale: 2, color: GOLD })
    }
  }

  private drawFlying(p: PlaneView, side: Side, view: MatchView, you: Side, time: number, fx: Fx) {
    if (p.invuln > 0 && view.phase !== 'count' && blink(time, 6)) return
    const facing = Math.cos(p.angle)
    if (Math.abs(facing) > 0.15) this.flipped[side] = facing < 0
    for (const x of wrapped(p.x)) this.plane(side, x, p.y, p.angle, time, fx.isStruck(side), this.flipped[side])
    if (side !== you || p.empty) return
    if (p.stalled && view.phase === 'play') this.drawCue('STALL', p.x, p.y - 26, time)
    if (view.phase === 'count' || p.invuln > 0) this.drawYou(p.x, p.y, time)
    if (p.rolling) this.drawTakeoff(p, time)
  }

  /** Chevrons running up the way out: pull up here. */
  private drawTakeoff(p: PlaneView, time: number) {
    const way = Math.cos(p.angle) < 0 ? -1 : 1
    for (let k = 0; k < 3; k++) {
      const x = Math.round(p.x) + way * (26 + k * 9)
      const y = Math.round(p.y) - 6 - k * 8
      const lit = Math.floor(time * 6) % 4 === k
      for (const [color, grow] of [[PAL.ink, 1], [lit ? PAL.white : PAL.yellow, 0]] as const) {
        this.ctx.fillStyle = color
        // A corner pointing up and along: two arms of a square.
        this.ctx.fillRect(x - (way > 0 ? 4 : 0) - grow, y - grow, 5 + grow * 2, 2 + grow * 2)
        this.ctx.fillRect(x - (way > 0 ? 1 : 0) - grow, y - grow, 2 + grow * 2, 6 + grow * 2)
      }
    }
  }

  private drawBullets(view: MatchView) {
    const { ctx } = this
    for (const b of view.bullets) {
      for (const x of wrapped(b.x)) {
        for (let k = 3; k >= 1; k--) {
          ctx.fillStyle = k > 1 ? SIDE_COLORS[b.side].main : PAL.yellow
          ctx.fillRect(Math.round(x - Math.cos(b.angle) * k * 1.6) - 1, Math.round(b.y - Math.sin(b.angle) * k * 1.6) - 1, 2, 2)
        }
        ctx.fillStyle = PAL.white
        ctx.fillRect(Math.round(x) - 1, Math.round(b.y) - 1, 2, 2)
      }
    }
  }

  /** A bobbing marker over your own plane while you look for it. */
  private drawYou(x: number, y: number, time: number) {
    const top = Math.round(y - 28 + Math.sin(time * 5))
    drawText(this.ctx, 'YOU', x + 1, top, { ...OUTLINE, color: PAL.yellow })
    this.ctx.fillStyle = PAL.yellow
    for (let k = 0; k < 3; k++) this.ctx.fillRect(Math.round(x) - 2 + k, top + 9 + k, 5 - k * 2, 1)
  }

  /** A word that wants something done now. */
  private drawCue(text: string, x: number, y: number, time: number) {
    const half = text.length * 4 + 2
    drawText(this.ctx, text, Math.max(half, Math.min(W - half, x + 1)), Math.max(HUD_H + 3, y), { ...OUTLINE, color: blink(time, 4) ? PAL.white : PAL.yellow })
  }

  /** Bailed out: first the chute, then the hangar. */
  private drawWayHome(p: PilotView, time: number) {
    if (p.dead) return
    if (!p.landed && !p.chute && !p.popped) return this.drawCue('CHUTE!', p.x, p.y - 36, time)
    if (p.landed) this.drawYou(p.x, p.y + 3, time)
    // The hangar waves you in, and arrows run the short way there.
    const { ctx } = this
    const top = Math.round(HANGAR.top - 13 + Math.sin(time * 6) * 2)
    for (const [color, grow] of [[PAL.ink, 1], [PAL.yellow, 0]] as const) {
      ctx.fillStyle = color
      ctx.fillRect(HANGAR.x - 1 - grow, top - grow, 3 + grow * 2, 4 + grow * 2)
      for (let k = 0; k < 4; k++) ctx.fillRect(HANGAR.x - 3 + k - grow, top + 4 + k, 7 - k * 2 + grow * 2, 1 + grow)
    }
    if (!p.landed) return
    const to = wrapDx(p.x, HANGAR.x)
    const way = Math.sign(to)
    for (let at = 14; at < Math.abs(to) - HANGAR.half - 4; at += 10) {
      if (Math.floor(at / 10 - time * 6) % 3) continue
      ctx.fillStyle = PAL.white
      const x = Math.round(wrapX(p.x + way * at))
      for (let k = 0; k < 3; k++) ctx.fillRect(x + way * k, GROUND_Y - 6 + k, 1, 5 - k * 2)
    }
  }

  private drawScores(view: MatchView, you: Side) {
    const { ctx } = this
    ctx.fillStyle = '#343458'
    ctx.fillRect(0, 0, W, HUD_H)
    ctx.fillStyle = PAL.ink
    ctx.fillRect(0, HUD_H - 1, W, 1)
    const flying = SIDES.filter((s) => view.planes[s]!.active)
    const slot = W / flying.length
    flying.forEach((side, i) => {
      const x = Math.round(i * slot + (slot - 60) / 2)
      ctx.drawImage(art.icons[side]!, x, 4)
      for (let k = 0; k < 3; k++) ctx.drawImage(k < view.planes[side]!.hp ? art.heart : art.noHeart, x + 21 + k * 7, 5)
      const score = String(view.scores[side])
      const small = score.length > 1 && slot < 80 // four pilots, and one just won
      drawText(ctx, score, x + (small ? 44 : 46), small ? 5 : 1, { scale: small ? 1 : 2, outline: PAL.ink })
      if (side !== you) return
      ctx.fillStyle = PAL.yellow
      ctx.fillRect(x, HUD_H - 2, 60, 2)
    })
  }

  // ---- after it ----

  /** The winner takes a lap of honour. */
  private drawWin({ view, you, rival }: Extract<Scene, { is: 'win' }>, time: number, fx: Fx) {
    const side = view.winner!
    fx.drawSmoke(this.ctx)
    for (const p of view.pilots) drawPilot(this.ctx, p, time)
    const a = time * 2.6
    this.plane(side, W / 2 + Math.cos(a) * 24, 94 + Math.sin(a) * 20, a + TAU / 4, time, false, false)
    fx.drawFire(this.ctx)
    this.drawScores(view, you)
    const text = side === you ? 'YOU WIN!' : `${rival ?? SIDE_COLORS[side].name} WINS!`
    drawText(this.ctx, text, W / 2, 32, { ...OUTLINE, scale: text.length > 10 ? 2 : 3, color: side === you ? GOLD : [PAL.white, SIDE_COLORS[side].light], drop: 1 })
  }
}

/** Where to draw something at `x`: twice when it sticks out of one side and into the other. */
function wrapped(x: number): number[] {
  return x < 18 ? [x, x + W] : x > W - 18 ? [x, x - W] : [x]
}
