// Pixel particles and screen shake. Purely visual; triggered by host events on both phones.
interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  color: string
  size: number
  gravity: number
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a)

export class Fx {
  private parts: Particle[] = []
  shake = 0

  private add(p: Particle) {
    if (this.parts.length < 260) this.parts.push(p)
  }

  boom(x: number, y: number) {
    this.shake = Math.max(this.shake, 4)
    const fire = ['#fcd000', '#fcfcfc', '#f88800', '#d82800', '#f83800']
    for (let i = 0; i < 26; i++) {
      const a = rnd(0, Math.PI * 2)
      const sp = rnd(24, 120)
      const max = rnd(0.32, 0.72)
      this.add({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 10,
        life: max,
        max,
        color: fire[Math.floor(Math.random() * fire.length)]!,
        size: Math.random() < 0.35 ? 3 : 2,
        gravity: 55,
      })
    }
    for (let i = 0; i < 8; i++) {
      const a = rnd(0, Math.PI * 2)
      const sp = rnd(8, 34)
      const max = rnd(0.5, 0.9)
      this.add({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 14,
        life: max,
        max,
        color: Math.random() < 0.5 ? '#5a5a6a' : '#8a8a9a',
        size: 3,
        gravity: -8,
      })
    }
  }

  hit(x: number, y: number) {
    this.shake = Math.max(this.shake, 2)
    for (let i = 0; i < 9; i++) {
      const a = rnd(0, Math.PI * 2)
      const sp = rnd(24, 80)
      const max = rnd(0.12, 0.26)
      this.add({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: max,
        max,
        color: i % 2 ? '#fcd000' : '#fcfcfc',
        size: 2,
        gravity: 20,
      })
    }
  }

  muzzle(x: number, y: number, dir: 1 | -1, color: string) {
    for (let i = 0; i < 4; i++) {
      const max = rnd(0.05, 0.11)
      this.add({
        x,
        y: y + rnd(-1, 1),
        vx: dir * rnd(30, 80),
        vy: rnd(-12, 12),
        life: max,
        max,
        color: i === 0 ? '#fcfcfc' : '#fcd000',
        size: 2,
        gravity: 0,
      })
    }
    // tiny accent from the shooter's palette so you can tell whose gun it is
    const max = 0.09
    this.add({ x, y, vx: dir * 20, vy: 0, life: max, max, color, size: 2, gravity: 0 })
  }

  spawn(x: number, y: number) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2
      const max = 0.28
      this.add({
        x,
        y,
        vx: Math.cos(a) * 34,
        vy: Math.sin(a) * 34,
        life: max,
        max,
        color: i % 2 ? '#fcfcfc' : '#fcd000',
        size: 2,
        gravity: 0,
      })
    }
  }

  update(dt: number) {
    this.shake = Math.max(0, this.shake - dt * 18)
    const next: Particle[] = []
    for (const p of this.parts) {
      p.life -= dt
      if (p.life <= 0) continue
      p.vy += p.gravity * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      next.push(p)
    }
    this.parts = next
  }

  draw(ctx: CanvasRenderingContext2D) {
    for (const p of this.parts) {
      ctx.fillStyle = p.color
      const s = p.life / p.max < 0.35 ? Math.max(1, p.size - 1) : p.size
      ctx.fillRect(Math.round(p.x), Math.round(p.y), s, s)
    }
  }
}
