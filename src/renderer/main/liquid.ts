// iOS 26-style "liquid" selection indicator: the pill's leading edge springs
// ahead, the trailing edge follows more slowly, so it stretches toward the
// new item like a drop of liquid and then settles with a tiny wobble.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

interface Edge {
  pos: number
  vel: number
}

const reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduced'

export function useLiquidIndicator(container: RefObject<HTMLElement | null>, active: number, axis: 'x' | 'y', selector: string) {
  const pill = useRef<HTMLDivElement>(null)
  const sim = useRef({ a: { pos: 0, vel: 0 } as Edge, b: { pos: 0, vel: 0 } as Edge, cross: 0, crossSize: 0, ready: false, raf: 0, target: { a: 0, b: 0 } })
  const activeRef = useRef(active)
  activeRef.current = active

  const measure = () => {
    const c = container.current
    const el = c?.querySelectorAll<HTMLElement>(selector)[activeRef.current]
    if (!c || !el) return null
    return axis === 'y'
      ? { a: el.offsetTop, b: el.offsetTop + el.offsetHeight, cross: el.offsetLeft, crossSize: el.offsetWidth }
      : { a: el.offsetLeft, b: el.offsetLeft + el.offsetWidth, cross: el.offsetTop, crossSize: el.offsetHeight }
  }

  const paint = () => {
    const s = sim.current
    const p = pill.current
    if (!p) return
    const len = Math.max(4, s.b.pos - s.a.pos)
    const rest = s.target.b - s.target.a || 1
    const stretch = Math.max(0, len / rest - 1)
    // thinner while stretched: volume is (roughly) preserved
    const thin = 1 - Math.min(0.16, stretch * 0.22)
    const crossSize = s.crossSize * thin
    const crossOff = s.cross + (s.crossSize - crossSize) / 2
    if (axis === 'y') {
      p.style.transform = `translate(${crossOff}px, ${s.a.pos}px)`
      p.style.width = `${crossSize}px`
      p.style.height = `${len}px`
    } else {
      p.style.transform = `translate(${s.a.pos}px, ${crossOff}px)`
      p.style.width = `${len}px`
      p.style.height = `${crossSize}px`
    }
  }

  const animate = () => {
    const s = sim.current
    cancelAnimationFrame(s.raf)
    let last = performance.now()
    const dir = Math.sign(s.target.a - s.a.pos) || 1
    // leading edge stiff, trailing edge soft → liquid stretch
    const lead = dir > 0 ? s.b : s.a
    const trail = dir > 0 ? s.a : s.b
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000)
      last = now
      const springs: [Edge, number, number][] = [
        [lead, dir > 0 ? s.target.b : s.target.a, 380],
        [trail, dir > 0 ? s.target.a : s.target.b, 140]
      ]
      let moving = false
      for (const [e, t, k] of springs) {
        const c = 2 * Math.sqrt(k) * 0.68 // slightly under-damped: a little wobble
        e.vel += (k * (t - e.pos) - c * e.vel) * dt
        e.pos += e.vel * dt
        if (Math.abs(t - e.pos) > 0.15 || Math.abs(e.vel) > 0.5) moving = true
      }
      // edges can't cross
      if (s.b.pos < s.a.pos + 4) s.b.pos = s.a.pos + 4
      paint()
      if (moving) s.raf = requestAnimationFrame(step)
      else {
        s.a.pos = s.target.a
        s.b.pos = s.target.b
        paint()
      }
    }
    s.raf = requestAnimationFrame(step)
  }

  useLayoutEffect(() => {
    const m = measure()
    if (!m) return
    const s = sim.current
    s.target = { a: m.a, b: m.b }
    s.cross = m.cross
    s.crossSize = m.crossSize
    if (!s.ready || reduce()) {
      s.ready = true
      s.a.pos = m.a
      s.b.pos = m.b
      paint()
      return
    }
    animate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  // re-snap when the layout really changes (window resize, fonts) — set up once,
  // so switching items never cancels the running spring
  useEffect(() => {
    const c = container.current
    if (!c) return
    let size = ''
    const ro = new ResizeObserver(() => {
      const now = `${c.clientWidth}x${c.clientHeight}`
      if (now === size) return
      const first = size === ''
      size = now
      if (first) return
      const m = measure()
      if (!m) return
      const s = sim.current
      cancelAnimationFrame(s.raf)
      s.target = { a: m.a, b: m.b }
      s.a.pos = m.a
      s.b.pos = m.b
      s.cross = m.cross
      s.crossSize = m.crossSize
      paint()
    })
    ro.observe(c)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(sim.current.raf)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return pill
}
