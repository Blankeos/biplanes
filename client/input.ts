// One thumb on the d-pad, the other on FIRE. Keyboard (arrows/WASD + space) works on a laptop too.
import { NO_INPUT, type Input } from '../shared/protocol'

type Key = 'l' | 'r' | 'u' | 'd' | 'f'
const EMPTY: Record<Key, boolean> = { l: false, r: false, u: false, d: false, f: false }

export class Controls {
  private touch: Record<Key, boolean> = { ...EMPTY }
  private keys: Record<Key, boolean> = { ...EMPTY }
  private padPointer: number | null = null
  private firePointer: number | null = null
  private knob: HTMLElement | null = null
  private pad: HTMLElement | null = null
  private fire: HTMLElement | null = null
  private current: Input = { ...NO_INPUT }
  onChange: (() => void) | null = null

  constructor() {
    this.knob = document.getElementById('knob')
    this.pad = document.getElementById('pad')
    this.fire = document.getElementById('fire')
    this.attachPad()
    this.attachFire()
    this.attachKeys()
    addEventListener('blur', () => this.reset())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') this.reset()
    })
  }

  get(): Input {
    return this.current
  }

  private recompute() {
    const next: Input = {
      l: this.touch.l || this.keys.l ? 1 : 0,
      r: this.touch.r || this.keys.r ? 1 : 0,
      u: this.touch.u || this.keys.u ? 1 : 0,
      d: this.touch.d || this.keys.d ? 1 : 0,
      f: this.touch.f || this.keys.f ? 1 : 0,
    }
    const c = this.current
    if (next.l === c.l && next.r === c.r && next.u === c.u && next.d === c.d && next.f === c.f) return
    this.current = next
    this.onChange?.()
  }

  reset() {
    this.touch = { ...EMPTY }
    this.keys = { ...EMPTY }
    this.padPointer = null
    this.firePointer = null
    if (this.knob) this.knob.style.transform = 'translate(0px, 0px)'
    this.fire?.classList.remove('active')
    this.recompute()
  }

  private attachPad() {
    const pad = this.pad
    if (!pad) return
    const move = (e: PointerEvent) => {
      if (this.padPointer !== e.pointerId) return
      const r = pad.getBoundingClientRect()
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      const max = r.width * 0.3
      let dx = e.clientX - cx
      let dy = e.clientY - cy
      const len = Math.hypot(dx, dy)
      if (len > max) {
        dx = (dx / len) * max
        dy = (dy / len) * max
      }
      if (this.knob) this.knob.style.transform = `translate(${Math.round(dx)}px, ${Math.round(dy)}px)`
      const dead = 0.22
      const nx = dx / max
      const ny = dy / max
      this.touch.l = nx < -dead
      this.touch.r = nx > dead
      this.touch.u = ny < -dead
      this.touch.d = ny > dead
      this.recompute()
    }
    const up = (e: PointerEvent) => {
      if (this.padPointer !== e.pointerId) return
      this.padPointer = null
      this.touch.l = this.touch.r = this.touch.u = this.touch.d = false
      if (this.knob) this.knob.style.transform = 'translate(0px, 0px)'
      this.recompute()
    }
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      this.padPointer = e.pointerId
      try {
        pad.setPointerCapture(e.pointerId)
      } catch {}
      pad.classList.add('active')
      move(e)
    })
    pad.addEventListener('pointermove', move)
    pad.addEventListener('pointerup', (e) => {
      up(e)
      pad.classList.remove('active')
    })
    pad.addEventListener('pointercancel', (e) => {
      up(e)
      pad.classList.remove('active')
    })
    pad.addEventListener('lostpointercapture', (e) => {
      up(e)
      pad.classList.remove('active')
    })
  }

  private attachFire() {
    const fire = this.fire
    if (!fire) return
    const down = (e: PointerEvent) => {
      e.preventDefault()
      this.firePointer = e.pointerId
      try {
        fire.setPointerCapture(e.pointerId)
      } catch {}
      fire.classList.add('active')
      this.touch.f = true
      this.recompute()
    }
    const up = (e: PointerEvent) => {
      if (this.firePointer !== null && this.firePointer !== e.pointerId) return
      this.firePointer = null
      fire.classList.remove('active')
      this.touch.f = false
      this.recompute()
    }
    fire.addEventListener('pointerdown', down)
    fire.addEventListener('pointerup', up)
    fire.addEventListener('pointercancel', up)
    fire.addEventListener('lostpointercapture', up)
  }

  private attachKeys() {
    const map = (code: string): Key | null => {
      switch (code) {
        case 'ArrowLeft':
        case 'KeyA':
          return 'l'
        case 'ArrowRight':
        case 'KeyD':
          return 'r'
        case 'ArrowUp':
        case 'KeyW':
          return 'u'
        case 'ArrowDown':
        case 'KeyS':
          return 'd'
        case 'Space':
        case 'KeyJ':
        case 'KeyK':
        case 'KeyF':
          return 'f'
        default:
          return null
      }
    }
    const typing = (e: Event) => {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return true
      const a = document.activeElement as HTMLElement | null
      return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)
    }
    addEventListener('keydown', (e: KeyboardEvent) => {
      if (typing(e)) return
      const k = map(e.code)
      if (!k) return
      e.preventDefault()
      if (!this.keys[k]) {
        this.keys[k] = true
        this.recompute()
      }
    })
    addEventListener('keyup', (e: KeyboardEvent) => {
      if (typing(e)) {
        this.keys = { ...EMPTY }
        this.recompute()
        return
      }
      const k = map(e.code)
      if (!k) return
      e.preventDefault()
      if (this.keys[k]) {
        this.keys[k] = false
        this.recompute()
      }
    })
    document.addEventListener('focusin', (e) => {
      if (typing(e)) {
        this.keys = { ...EMPTY }
        this.recompute()
      }
    })
  }
}
