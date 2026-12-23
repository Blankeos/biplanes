// All sound is synthesized live with square/triangle/noise waves: no audio files, pure 8-bit.
const MUTE_KEY = 'biplanes:mute'
const VOLUME = 0.65

export class Sfx {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicGain: GainNode | null = null
  private noiseBuf: AudioBuffer | null = null
  private musicTimer: ReturnType<typeof setInterval> | null = null
  private nextNote = 0
  private step = 0
  private eighth = 0.15
  private engOsc: OscillatorNode | null = null
  private engGain: GainNode | null = null
  private nextHorn = 0
  muted = false

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1'
    } catch {}
  }

  unlock() {
    if (this.ctx) {
      // iOS also parks audio as 'interrupted' after a call or an app switch.
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {})
      return
    }
    const AC: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    try {
      const ctx = new AC()
      this.ctx = ctx
      this.master = ctx.createGain()
      this.master.gain.value = this.muted ? 0 : VOLUME
      this.master.connect(ctx.destination)
      this.musicGain = ctx.createGain()
      this.musicGain.gain.value = 0.22
      this.musicGain.connect(this.master)

      // propeller drone
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.value = 58
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 240
      const g = ctx.createGain()
      g.gain.value = 0
      osc.connect(lp)
      lp.connect(g)
      g.connect(this.master)
      osc.start()
      this.engOsc = osc
      this.engGain = g
    } catch {}
  }

  toggleMute() {
    this.muted = !this.muted
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0')
    } catch {}
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : VOLUME, this.ctx.currentTime, 0.01)
  }

  // ---- low level ----

  private tone(
    freq: number,
    dur: number,
    o: { type?: OscillatorType; vol?: number; to?: number; delay?: number; dest?: AudioNode } = {},
  ) {
    const ctx = this.ctx
    if (!ctx || !this.master) return
    const t0 = ctx.currentTime + (o.delay ?? 0)
    const osc = ctx.createOscillator()
    osc.type = o.type ?? 'square'
    osc.frequency.setValueAtTime(Math.max(20, freq), t0)
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t0 + dur)
    const g = ctx.createGain()
    const vol = Math.max(0.0002, o.vol ?? 0.12)
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(g)
    g.connect(o.dest ?? this.master)
    osc.start(t0)
    osc.stop(t0 + dur + 0.03)
  }

  private noise(dur: number, vol: number, from: number, to: number, delay = 0, dest: AudioNode | null = this.master) {
    const ctx = this.ctx
    if (!ctx || !dest) return
    if (!this.noiseBuf) {
      const buf = ctx.createBuffer(1, ctx.sampleRate * 0.6, ctx.sampleRate)
      const d = buf.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
      this.noiseBuf = buf
    }
    const t0 = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuf
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(from, t0)
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, to), t0 + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(vol, t0)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    src.connect(filter)
    filter.connect(g)
    g.connect(dest)
    src.start(t0)
    src.stop(t0 + dur + 0.03)
  }

  // ---- game sounds ----

  /** Your own gun is crisp and close; everyone else's sits further back. */
  shoot(own: boolean) {
    this.tone(own ? 820 : 640, 0.085, { type: 'square', vol: own ? 0.06 : 0.03, to: own ? 240 : 190 })
    if (own) this.tone(410, 0.05, { type: 'square', vol: 0.03, to: 180 })
  }

  hit() {
    this.noise(0.07, 0.16, 2600, 900)
    this.tone(190, 0.08, { type: 'square', vol: 0.09, to: 80 })
  }

  boom() {
    this.noise(0.5, 0.32, 1400, 70)
    this.tone(120, 0.42, { type: 'triangle', vol: 0.24, to: 34 })
    this.tone(70, 0.3, { type: 'square', vol: 0.08, to: 28, delay: 0.02 })
  }

  spawn() {
    this.tone(392, 0.08, { vol: 0.06 })
    this.tone(784, 0.12, { vol: 0.06, delay: 0.07 })
  }

  /** A parachute popping: quick flutter + falling whistle. */
  pop() {
    this.noise(0.12, 0.18, 2200, 500)
    this.tone(980, 0.16, { type: 'triangle', vol: 0.12, to: 220 })
    this.tone(660, 0.1, { type: 'square', vol: 0.05, to: 180, delay: 0.03 })
  }

  /** Out of the cockpit: a spring and a whoosh. */
  eject() {
    this.tone(180, 0.14, { type: 'square', vol: 0.08, to: 720 })
    this.noise(0.2, 0.1, 900, 3200)
  }

  /** Silk catching air. */
  chute() {
    this.noise(0.22, 0.2, 700, 180)
    this.tone(260, 0.18, { type: 'triangle', vol: 0.12, to: 420, delay: 0.03 })
  }

  /** A pilot down. */
  splat() {
    this.tone(330, 0.24, { type: 'square', vol: 0.07, to: 70 })
    this.noise(0.09, 0.2, 700, 120, 0.02)
  }

  /** The horn in the cockpit; call it every frame while stalled. */
  stall() {
    const now = this.ctx?.currentTime ?? 0
    if (now < this.nextHorn) return
    this.nextHorn = now + 0.22
    this.tone(494, 0.1, { type: 'square', vol: 0.06 })
  }

  go() {
    ;[523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.09, { vol: 0.09, delay: i * 0.065 }))
  }

  win() {
    const notes: [number, number][] = [
      [523, 0],
      [659, 0.1],
      [784, 0.2],
      [1047, 0.3],
      [1319, 0.45],
      [1047, 0.58],
      [1319, 0.68],
      [1568, 0.82],
    ]
    for (const [f, d] of notes) {
      this.tone(f, 0.16, { vol: 0.1, delay: d })
      this.tone(f / 2, 0.16, { type: 'triangle', vol: 0.1, delay: d })
    }
  }

  lose() {
    ;[392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.22, { type: 'triangle', vol: 0.14, delay: i * 0.16 }))
  }

  ui() {
    this.tone(660, 0.05, { vol: 0.06 })
  }

  join() {
    ;[392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.07, { vol: 0.07, delay: i * 0.055 }))
  }

  /** You hear your speed: it ticks over on the runway, labours in a climb and screams in a dive. */
  engine(on: boolean, speed = 0) {
    const ctx = this.ctx
    if (!ctx || !this.engGain || !this.engOsc) return
    const t = ctx.currentTime
    this.engGain.gain.setTargetAtTime(on ? 0.035 : 0, t, 0.08)
    this.engOsc.frequency.setTargetAtTime(40 + speed * 0.42, t, 0.08)
  }

  // ---- battle theme: a 16-bar march in C, eighth notes ("-" rests) ----

  private static NOTE: Record<string, number> = {
    F2: 87, G2: 98, A2: 110, C3: 131, D3: 147, E3: 165,
    G4: 392, A4: 440, B4: 494, C5: 523, D5: 587, E5: 659, F5: 698, G5: 784, A5: 880, B5: 988, C6: 1047,
  }
  private static LEAD = [
    'G4 - C5 C5 E5 - C5 -  G5 - E5 - C5 - E5 -  F5 - A5 A5 G5 - F5 -  E5 - D5 - G4 - - -',
    'G4 - C5 C5 E5 - C5 -  G5 - E5 - C5 - E5 -  F5 - E5 - D5 - B4 -  C5 - C5 C5 C5 - - -',
    'A5 - - A5 G5 - F5 -  E5 - G5 - C5 - - -  F5 - - F5 E5 - D5 -  D5 - E5 - G5 - - -',
    'A5 - A5 B5 C6 - A5 -  G5 - E5 - C5 - E5 -  D5 D5 F5 - E5 - D5 -  C5 - G4 - C5 - - -',
  ].flatMap((line) => line.split(/\s+/))
  /** One root per bar, bounced between beats. */
  private static BASS = 'C3 C3 F2 G2  C3 A2 G2 C3  F2 C3 D3 G2  F2 C3 G2 C3'.split(/\s+/)

  /** `rush` is for match point. */
  music(on: boolean, rush = false) {
    this.eighth = rush ? 0.125 : 0.15
    if (on === (this.musicTimer !== null) || !this.ctx) return
    if (on) {
      this.nextNote = this.ctx.currentTime + 0.08
      this.musicTimer = setInterval(() => this.schedule(), 40)
    } else {
      clearInterval(this.musicTimer!)
      this.musicTimer = null
    }
  }

  private schedule() {
    const ctx = this.ctx
    if (!ctx || !this.musicGain) return
    // Timers sleep in a background tab: pick up from now instead of rushing through what was missed.
    this.nextNote = Math.max(this.nextNote, ctx.currentTime)
    while (this.nextNote < ctx.currentTime + 0.15) {
      const i = this.step % Sfx.LEAD.length
      // Every second time round the melody sits out: bass and drums carry a long match better.
      const tune = Math.floor(this.step++ / Sfx.LEAD.length) % 2 === 0
      const beat = i % 8
      const delay = this.nextNote - ctx.currentTime
      const lead = Sfx.NOTE[Sfx.LEAD[i]!]
      const root = Sfx.NOTE[Sfx.BASS[i >> 3]!]!
      if (lead && tune) this.tone(lead, 0.13, { type: 'square', vol: 0.05, delay, dest: this.musicGain })
      if (beat % 2 === 0) this.tone(beat % 4 ? root * 1.5 : root, 0.14, { type: 'triangle', vol: 0.16, delay, dest: this.musicGain })
      if (beat % 4 === 2) this.noise(0.05, 0.05, 5000, 2000, delay, this.musicGain)
      this.nextNote += this.eighth
    }
  }
}
