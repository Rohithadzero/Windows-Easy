// Liquid droplet physics: a 3-blob metaball chain on springs that stretches
// along the ring while moving, wobbles on arrival and splashes tiny droplets.

export interface Blob {
  angle: number // radians, unwrapped
  vel: number
  k: number // spring stiffness
  c: number // damping
  a: number // tangential half-length (px) at rest
  b: number // radial half-width (px) at rest
}

export interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  r0: number
  age: number
  life: number
}

export interface Ripple {
  x: number
  y: number
  age: number
  strength: number
}

const rand = (a: number, b: number) => a + Math.random() * (b - a)

export class Droplet {
  target = -Math.PI / 2
  blobs: Blob[]
  wobble = 0
  wobbleVel = 0
  particles: Particle[] = []
  ripples: Ripple[] = []
  private moving = false
  private lastDir = 1

  constructor(
    public rMid: number,
    size = 1
  ) {
    const s = size
    this.blobs = [
      { angle: this.target, vel: 0, k: 240, c: 24, a: 46 * s, b: 44 * s },
      { angle: this.target, vel: 0, k: 120, c: 19, a: 31 * s, b: 29 * s },
      { angle: this.target, vel: 0, k: 70, c: 15, a: 20 * s, b: 18 * s }
    ]
  }

  /** Jump without animation (opening the wheel). */
  snap(angle: number) {
    this.target = angle
    for (const b of this.blobs) {
      b.angle = angle
      b.vel = 0
    }
    this.particles = []
    this.ripples = []
  }

  center(i = 0) {
    const a = this.blobs[i].angle
    return { x: Math.cos(a) * this.rMid, y: Math.sin(a) * this.rMid }
  }

  /** Move to a new angle. `fling` throws a few drops off the trailing edge. */
  moveTo(angle: number, fling = true) {
    const dir = Math.sign(angle - this.target) || this.lastDir
    this.lastDir = dir
    this.target = angle
    this.moving = true
    if (!fling) return
    const c = this.center()
    const m = this.blobs[0]
    const tang = { x: -Math.sin(m.angle) * dir, y: Math.cos(m.angle) * dir }
    for (let i = 0; i < 3; i++) {
      const back = { x: c.x - tang.x * m.a * 0.8, y: c.y - tang.y * m.a * 0.8 }
      const rad = { x: Math.cos(m.angle), y: Math.sin(m.angle) }
      const out = rand(-1, 1)
      this.spawn(back.x, back.y, -tang.x * rand(40, 110) + rad.x * out * 90, -tang.y * rand(40, 110) + rad.y * out * 90, rand(2.5, 5), rand(0.35, 0.55))
    }
    this.ripples.push({ x: c.x, y: c.y, age: 0, strength: 0.35 })
  }

  splash(power = 1) {
    const c = this.center()
    const m = this.blobs[0]
    const n = Math.round(7 + power * 3)
    for (let i = 0; i < n; i++) {
      const phi = (i / n) * Math.PI * 2 + rand(-0.3, 0.3)
      const dx = Math.cos(phi)
      const dy = Math.sin(phi)
      const speed = rand(110, 250) * power
      this.spawn(c.x + dx * m.b * 0.75, c.y + dy * m.b * 0.75, dx * speed, dy * speed, rand(3, 7.5), rand(0.45, 0.85))
    }
    this.ripples.push({ x: c.x, y: c.y, age: 0, strength: 1 * power })
    this.wobbleVel += 4.2 * power
  }

  private spawn(x: number, y: number, vx: number, vy: number, r0: number, life: number) {
    this.particles.push({ x, y, vx, vy, r0, age: 0, life })
    if (this.particles.length > 14) this.particles.shift()
  }

  /** Advance the simulation. Returns true while anything is still animating. */
  step(dt: number): boolean {
    dt = Math.min(dt, 1 / 30)
    let active = false
    for (const b of this.blobs) {
      const acc = b.k * (this.target - b.angle) - b.c * b.vel
      b.vel += acc * dt
      b.angle += b.vel * dt
      if (Math.abs(b.vel) > 0.002 || Math.abs(this.target - b.angle) > 0.0005) active = true
    }
    // jelly wobble
    const wAcc = -320 * this.wobble - 10 * this.wobbleVel
    this.wobbleVel += wAcc * dt
    this.wobble += this.wobbleVel * dt
    if (Math.abs(this.wobble) > 0.001 || Math.abs(this.wobbleVel) > 0.01) active = true

    const m = this.blobs[0]
    if (this.moving && Math.abs(this.target - m.angle) < 0.03 && Math.abs(m.vel) < 1.6) {
      this.moving = false
      this.splash(0.9)
    }

    const c = this.center()
    for (const p of this.particles) {
      p.age += dt
      const drag = Math.exp(-3.2 * dt)
      p.vx *= drag
      p.vy *= drag
      if (p.age > p.life * 0.45) {
        // surface tension pulls stragglers back into the droplet
        p.vx += (c.x - p.x) * 14 * dt
        p.vy += (c.y - p.y) * 14 * dt
      }
      p.x += p.vx * dt
      p.y += p.vy * dt
    }
    this.particles = this.particles.filter((p) => {
      if (p.age > p.life) return false
      const d = Math.hypot(p.x - c.x, p.y - c.y)
      return !(p.age > p.life * 0.5 && d < m.b * 0.55)
    })
    for (const r of this.ripples) r.age += dt
    this.ripples = this.ripples.filter((r) => r.age < 1.0)
    if (this.particles.length || this.ripples.length) active = true
    return active || this.moving
  }

  /** Current blob shapes: [angle, tangential, radial] incl. velocity stretch + wobble. */
  shapes(): [number, number, number][] {
    const w = this.wobble
    return this.blobs.map((b, i) => {
      const v = Math.abs(b.vel)
      const stretch = Math.min(v * (i === 0 ? 0.16 : 0.1), 0.85)
      const a = b.a * (1 + stretch) * (1 + w * 0.9)
      const bb = (b.b / (1 + stretch * 0.45)) * (1 - w * 0.7)
      return [b.angle, a, bb]
    })
  }

  liveParticles(): [number, number, number][] {
    return this.particles.map((p) => {
      const t = p.age / p.life
      return [p.x, p.y, p.r0 * Math.sqrt(Math.max(0, 1 - t)) * Math.min(1, p.age * 12)]
    })
  }
}
