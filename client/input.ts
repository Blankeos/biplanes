// One thumb steers, the other fires. The left half of the control area is the stick and the right
// half is the trigger, so nobody has to look down to find them. EJECT is out of the way on purpose. Keyboard (arrows/WASD, space, E) too.
import { NO_INPUT, type Input } from '../shared/protocol'
import { headingOf } from '../shared/physics'

const STEER: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
}
const FIRE = new Set(['Space', 'KeyJ', 'KeyK', 'KeyF'])
const EJECT = 'KeyE'
/** Ignore the stick this close to its centre (share of its travel). */
const DEAD = 0.22

const typing = () => document.activeElement instanceof HTMLInputElement

export class Controls {
  /** Has steered and fired at least once, so needs no more telling how. */
  get learned() {
    return this.steered && this.fired
  }
  private steered = false
  private fired = false
  private stick = -1
  private trigger = false
  private eject = false
  private keys = new Set<string>()
  private lift: (() => void)[] = []

  constructor() {
    const $ = (id: string) => document.getElementById(id)!
    this.attachStick($('zone-fly'), $('pad'), $('knob'))
    this.attachButton($('zone-fire'), $('fire'), (down) => (this.trigger = down))
    this.attachButton($('eject'), $('eject'), (down) => (this.eject = down))
    addEventListener('keydown', (e: KeyboardEvent) => {
      if (!(e.code in STEER || FIRE.has(e.code) || e.code === EJECT) || typing() || e.metaKey || e.ctrlKey || e.altKey) return
      // Space must still press a focused button while a panel is up.
      if (e.target instanceof HTMLButtonElement && !document.body.classList.contains('playing')) return
      e.preventDefault()
      this.keys.add(e.code)
    })
    addEventListener('keyup', (e: KeyboardEvent) => this.keys.delete(e.code))
    addEventListener('blur', () => this.reset())
    document.addEventListener('visibilitychange', () => this.reset())
  }

  get(): Input {
    let dx = 0
    let dy = 0
    let fire = this.trigger
    for (const k of this.keys) {
      if (FIRE.has(k)) fire = true
      else if (k !== EJECT) {
        dx += STEER[k]![0]
        dy += STEER[k]![1]
      }
    }
    const a = this.stick >= 0 ? this.stick : dx || dy ? headingOf(dx, dy) : NO_INPUT.a
    this.steered ||= a >= 0
    this.fired ||= fire
    return { a, f: fire ? 1 : 0, e: this.eject || this.keys.has(EJECT) ? 1 : 0 }
  }

  /** Let go of everything. */
  reset() {
    this.keys.clear()
    for (const lift of this.lift) lift()
  }

  /** Follow one finger on `zone` from touch to lift. */
  private track(zone: HTMLElement, on: { down(e: PointerEvent): void; move?(e: PointerEvent): void; up(): void }) {
    let finger: number | null = null
    const lift = () => {
      finger = null
      on.up()
    }
    const end = (e: PointerEvent) => e.pointerId === finger && lift()
    zone.addEventListener('pointerdown', (e) => {
      if (finger !== null) return
      e.preventDefault()
      finger = e.pointerId
      try {
        zone.setPointerCapture(finger)
      } catch {}
      on.down(e)
    })
    zone.addEventListener('pointermove', (e) => e.pointerId === finger && on.move?.(e))
    zone.addEventListener('pointerup', end)
    zone.addEventListener('pointercancel', end)
    zone.addEventListener('lostpointercapture', end)
    this.lift.push(lift)
  }

  private attachStick(zone: HTMLElement, pad: HTMLElement, knob: HTMLElement) {
    let cx = 0
    let cy = 0
    let travel = 1
    const steer = (e: PointerEvent) => {
      let dx = e.clientX - cx
      let dy = e.clientY - cy
      const len = Math.hypot(dx, dy)
      this.stick = len > travel * DEAD ? headingOf(dx, dy) : -1
      if (len > travel) {
        dx *= travel / len
        dy *= travel / len
      }
      knob.style.transform = `translate(${Math.round(dx)}px, ${Math.round(dy)}px)`
    }
    this.track(zone, {
      down: (e) => {
        const r = pad.getBoundingClientRect()
        const z = zone.getBoundingClientRect()
        const half = r.width / 2
        travel = r.width * 0.3
        cx = r.left + half
        cy = r.top + half
        // A thumb that lands off the pad brings the pad to it.
        if (Math.hypot(e.clientX - cx, e.clientY - cy) > half) {
          const within = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v))
          const x = within(e.clientX, z.left + half, z.right - half)
          const y = within(e.clientY, z.top + half, z.bottom - half)
          pad.style.transform = `translate(${Math.round(x - cx)}px, ${Math.round(y - cy)}px)`
          cx = x
          cy = y
        }
        pad.classList.add('active')
        steer(e)
      },
      move: steer,
      up: () => {
        this.stick = -1
        pad.classList.remove('active')
        pad.style.transform = ''
        knob.style.transform = ''
      },
    })
  }

  private attachButton(zone: HTMLElement, face: HTMLElement, set: (down: boolean) => void) {
    const press = (down: boolean) => {
      set(down)
      face.classList.toggle('active', down)
    }
    this.track(zone, { down: () => press(true), up: () => press(false) })
  }
}
