// Two-level liquid wheel.
//   Inner ring: 8 groups at fixed compass points (Convert is always north, Share
//   always east, …). Push the mouse toward one to choose it.
//   Outer ring: pours out of the inner ring with that group's options. Scroll to
//   move the droplet around it; drop the file (or click) to run the option.
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { GROUPS, paginate, type Group, type Groups, type WheelOption } from '@shared/catalog'
import { GlassRenderer, geometry } from './glass'
import { Droplet } from './physics'
import { iconPath } from '../shared/icons'
import './wheel.css'

export interface WheelHandle {
  step(delta: number): void
  /** cursor position in client coordinates: drives the compass gesture */
  pointer(x: number, y: number): void
  selected(): WheelOption | null
  group(): Group | null
}

interface Props {
  ref?: Ref<WheelHandle>
  size?: number
  /** null while we're still learning what's being dragged */
  groups: Groups | null
  /** e.g. "PNG image" */
  what?: string
  interaction: 'drag' | 'click'
  backdrop?: string | null
  closing?: boolean
  reduced?: boolean
  /** bumps when the wheel is (re)opened: replay the intro */
  openKey?: number
  onCommit?(o: WheelOption): void
  onCancel?(): void
}

const TAU = Math.PI * 2
const dirAngle = (dir: number) => -Math.PI / 2 + (dir * Math.PI) / 4
const GROUP_BY_DIR = new Map(GROUPS.map((g) => [g.dir, g]))
const GROUP_INFO = new Map(GROUPS.map((g) => [g.id, g]))
const nearestTo = (target: number, current: number) => {
  let t = target
  while (t - current > Math.PI) t -= TAU
  while (current - t > Math.PI) t += TAU
  return t
}
const angleDiff = (a: number, b: number) => Math.abs(((a - b + Math.PI * 3) % TAU) - Math.PI)
const sectorOf = (ang: number) => (((Math.round((ang + Math.PI / 2) / (Math.PI / 4)) % 8) + 8) % 8)
const prefersDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true

interface Placed {
  o: WheelOption
  angle: number
}

/** Icons + labels for both rings, drawn into a transparent canvas the shader samples. */
function drawAtlas(canvas: HTMLCanvasElement, S: number, dpr: number, groups: Groups | null, active: Group | null, outer: Placed[], light: boolean) {
  const g = geometry(S)
  canvas.width = Math.round(S * dpr)
  canvas.height = canvas.width
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, S, S)
  ctx.translate(S / 2, S / 2)
  const ink = light ? '#111111' : '#ffffff'
  ctx.shadowColor = light ? 'rgba(255,255,255,0.65)' : 'rgba(0,0,0,0.45)'
  ctx.shadowBlur = 5
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  for (const gi of GROUPS) {
    const a = dirAngle(gi.dir)
    const available = !groups || !!groups[gi.id]
    ctx.save()
    ctx.translate(Math.cos(a) * g.rIn, Math.sin(a) * g.rIn)
    ctx.globalAlpha = !groups ? 0.5 : available ? (active && active !== gi.id ? 0.62 : 1) : 0.2
    ctx.save()
    ctx.translate(-9, -18)
    ctx.scale(0.75, 0.75)
    ctx.lineWidth = 2.3
    ctx.stroke(iconPath(gi.icon))
    ctx.restore()
    ctx.font = `${active === gi.id ? 700 : 600} 10.5px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`
    ctx.fillText(gi.label, 0, 10)
    ctx.restore()
  }

  const n = outer.length
  const maxW = n ? Math.min(92, ((TAU * g.rOut) / n) * 0.9) : 0
  ctx.font = '600 11.5px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
  for (const { o, angle } of outer) {
    ctx.save()
    ctx.translate(Math.cos(angle) * g.rOut, Math.sin(angle) * g.rOut)
    ctx.globalAlpha = o.disabled ? 0.35 : 1
    ctx.save()
    ctx.translate(-11, -23)
    ctx.scale(0.92, 0.92)
    ctx.lineWidth = 1.9
    ctx.stroke(iconPath(o.icon))
    ctx.restore()
    let label = o.label
    while (ctx.measureText(label).width > maxW && label.length > 3) label = label.slice(0, -2) + '…'
    ctx.fillText(label, 0, 12)
    ctx.restore()
  }
}

/** Average luminance of the backdrop → dark or light ink. */
function isBright(img: HTMLImageElement) {
  const c = document.createElement('canvas')
  c.width = c.height = 24
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, 24, 24)
  const d = ctx.getImageData(0, 0, 24, 24).data
  let sum = 0
  for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255
  return sum / (d.length / 4) > 0.6
}

interface Hub {
  verb: string
  label: string
  waiting: boolean
  k: number
}

export function LiquidWheel({ ref, size = 560, groups, what = '', interaction, backdrop, closing, reduced, openKey = 0, onCommit, onCancel }: Props) {
  const S = size
  const geo = geometry(S)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const st = useRef({
    renderer: null as GlassRenderer | null,
    dropIn: new Droplet(geo.rIn, (S / 560) * 0.62),
    dropOut: new Droplet(geo.rOut, (S / 560) * 0.84),
    open: 0,
    openVel: 0,
    fade: 1,
    hasBg: 0,
    bgTarget: 0,
    atlasMix: 1,
    atlas: document.createElement('canvas'),
    prevAtlas: document.createElement('canvas'),
    light: !prefersDark(),
    groups: null as Groups | null,
    group: null as Group | null,
    options: [] as WheelOption[],
    pages: [] as number[][],
    page: 0,
    sel: 0,
    outer: 0,
    outerVel: 0,
    inDrop: 0,
    outDrop: 0,
    closing: false,
    origin: null as { x: number; y: number } | null,
    wheelAcc: 0,
    what: ''
  })
  const [hub, setHub] = useState<Hub>({ verb: '', label: '', waiting: true, k: 0 })
  const [light, setLight] = useState(!prefersDark())
  const [pageInfo, setPageInfo] = useState({ page: 0, count: 0 })
  const [error, setError] = useState<string | null>(null)

  // ---------------------------------------------------------------- helpers
  const pageOf = (i: number) => Math.max(0, st.current.pages.findIndex((p) => p.includes(i)))
  const slotOf = (i: number) => (st.current.pages[pageOf(i)] ?? []).indexOf(i)
  const baseAngle = () => (st.current.group ? dirAngle(GROUP_INFO.get(st.current.group)!.dir) : -Math.PI / 2)
  const slotAngle = (slot: number, n: number) => baseAngle() + (slot / n) * TAU
  const placed = (): Placed[] => {
    const s = st.current
    const ids = s.pages[s.page] ?? []
    return ids.map((i, slot) => ({ o: s.options[i], angle: slotAngle(slot, ids.length) }))
  }

  const redraw = (crossfade: boolean) => {
    const s = st.current
    if (!s.renderer) return
    if (crossfade) {
      const tmp = s.prevAtlas
      s.prevAtlas = s.atlas
      s.atlas = tmp
      s.atlasMix = 0
    }
    drawAtlas(s.atlas, S, s.renderer.pixelRatio, s.groups, s.group, s.group ? placed() : [], s.light)
    s.renderer.setAtlas(s.atlas, crossfade ? s.prevAtlas : s.atlas)
  }

  const refreshHub = () => {
    const s = st.current
    setPageInfo({ page: s.page, count: s.group ? s.pages.length : 0 })
    setHub((h) => {
      if (!s.groups) return { verb: s.what || 'Windows Easy', label: 'Reading…', waiting: true, k: h.k + 1 }
      if (!s.group) return { verb: s.what || 'Files', label: 'Move to choose', waiting: true, k: h.k + 1 }
      const o = s.options[s.sel]
      return { verb: GROUP_INFO.get(s.group)!.verb, label: o?.label ?? '', waiting: false, k: h.k + 1 }
    })
  }

  const firstAvailable = (): Group | null => GROUPS.find((g) => st.current.groups?.[g.id])?.id ?? null

  const selectGroup = (g: Group) => {
    const s = st.current
    if (!s.groups?.[g] || s.group === g) return
    const first = s.group === null
    s.group = g
    s.options = s.groups[g]!
    s.pages = paginate(s.options.length)
    s.page = 0
    s.sel = 0
    const a = dirAngle(GROUP_INFO.get(g)!.dir)
    if (first) {
      s.dropIn.snap(a)
      s.dropOut.snap(a)
      if (!reduced) setTimeout(() => s.dropIn.splash(0.6), 60)
    } else {
      s.dropIn.moveTo(nearestTo(a, s.dropIn.target), !reduced)
      s.dropOut.moveTo(nearestTo(a, s.dropOut.target), !reduced)
    }
    redraw(true)
    refreshHub()
  }

  const selectItem = (index: number, delta: number) => {
    const s = st.current
    const N = s.options.length
    if (!N || !s.group) return
    const next = ((index % N) + N) % N
    if (next === s.sel) return
    const newPage = pageOf(next)
    const n = s.pages[newPage].length
    const slot = slotOf(next)
    let target: number
    const cur = s.dropOut.target
    if (newPage !== s.page) {
      s.page = newPage
      redraw(true)
      target = slotAngle(slot, n)
      while (delta > 0 && target <= cur) target += TAU
      while (delta < 0 && target >= cur) target -= TAU
      target = delta === 0 ? nearestTo(target, cur) : target
    } else {
      const prevSlot = slotOf(s.sel)
      let diff = slot - prevSlot
      // keep travelling in the scroll direction (wraps smoothly around the ring)
      if (delta > 0 && diff < 0) diff += n
      if (delta < 0 && diff > 0) diff -= n
      if (delta === 0 && Math.abs(diff) > n / 2) diff -= Math.sign(diff) * n
      target = cur + diff * (TAU / n)
    }
    s.sel = next
    s.dropOut.moveTo(target, !reduced)
    refreshHub()
  }

  const cycleGroup = (dir: number) => {
    const s = st.current
    if (!s.groups) return
    const startDir = s.group ? GROUP_INFO.get(s.group)!.dir : dir > 0 ? 7 : 1
    for (let k = 1; k <= 8; k++) {
      const g = GROUP_BY_DIR.get((((startDir + dir * k) % 8) + 8) % 8)
      if (g && s.groups[g.id]) return selectGroup(g.id)
    }
  }

  /** Compass gesture: which way the cursor moved from where the wheel opened. */
  const pointer = (clientX: number, clientY: number) => {
    const s = st.current
    const canvas = canvasRef.current
    if (!canvas) return
    const r = canvas.getBoundingClientRect()
    const x = clientX - r.left - r.width / 2
    const y = clientY - r.top - r.height / 2
    // Where the gesture starts: the very first cursor position after opening
    // (recorded even before we know the file type, so later movement can't bias it).
    // Normally that's the centre; near a screen edge the wheel is shifted.
    s.origin ??= Math.hypot(x, y) < geo.rHub ? { x: 0, y: 0 } : { x, y }
    if (!s.groups) return
    const vx = x - s.origin.x
    const vy = y - s.origin.y
    if (Math.hypot(vx, vy) < Math.max(26, geo.rHub * 0.55)) return
    const ang = Math.atan2(vy, vx)
    // hysteresis: stay on the current group until clearly inside a neighbour's sector
    if (s.group && angleDiff(ang, dirAngle(GROUP_INFO.get(s.group)!.dir)) < Math.PI / 8 + 0.14) return
    const g = GROUP_BY_DIR.get(sectorOf(ang))
    if (g) selectGroup(g.id)
  }

  useImperativeHandle(ref, () => ({
    step: (delta: number) => {
      const s = st.current
      if (!s.groups) return
      // a notch with nothing chosen yet opens the most likely group instead of moving
      if (!s.group) {
        const g = firstAvailable()
        if (g) selectGroup(g)
        return
      }
      selectItem(s.sel + delta, delta)
    },
    pointer,
    selected: () => {
      const s = st.current
      return s.group ? (s.options[s.sel] ?? null) : null
    },
    group: () => st.current.group
  }))

  // ---------------------------------------------------------------- setup + loop
  useEffect(() => {
    const s = st.current
    try {
      s.renderer = new GlassRenderer(canvasRef.current!, S)
    } catch (e) {
      setError((e as Error).message)
      return
    }
    redraw(false)
    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30)
      last = now
      const openT = s.closing ? 0 : 1
      s.openVel += (220 * (openT - s.open) - (s.closing ? 30 : 17) * s.openVel) * dt
      s.open += s.openVel * dt
      s.fade += ((s.closing ? 0 : 1) - s.fade) * Math.min(1, dt * (s.closing ? 16 : 10))
      s.hasBg += (s.bgTarget - s.hasBg) * Math.min(1, dt * 9)
      s.atlasMix = Math.min(1, s.atlasMix + dt * 5)
      // the outer ring pours out with a soft overshoot
      const outT = s.group ? 1 : 0
      s.outerVel += (150 * (outT - s.outer) - 15 * s.outerVel) * dt
      s.outer = Math.max(0, s.outer + s.outerVel * dt)
      s.inDrop += ((s.group ? 1 : 0) - s.inDrop) * Math.min(1, dt * 12)
      s.outDrop += ((s.group && s.outer > 0.6 ? 1 : 0) - s.outDrop) * Math.min(1, dt * 10)
      s.dropOut.rMid = geo.rIn + (geo.rOut - geo.rIn) * Math.min(1, s.outer)
      s.dropIn.step(dt)
      s.dropOut.step(dt)
      s.renderer!.render({
        open: Math.max(0, s.open),
        fade: Math.max(0, Math.min(1, s.fade)),
        outer: Math.min(1.08, s.outer),
        blobsIn: s.dropIn.shapes(),
        blobsOut: s.dropOut.shapes(),
        inDrop: s.inDrop,
        outDrop: s.outDrop,
        particles: reduced ? [] : [...s.dropIn.liveParticles(), ...s.dropOut.liveParticles()],
        ripples: reduced ? [] : [...s.dropIn.ripples, ...s.dropOut.ripples],
        atlasMix: s.atlasMix,
        hasBg: s.hasBg,
        dark: s.light ? 0 : 1
      })
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    const onResize = () => {
      s.renderer?.resize()
      redraw(false)
    }
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [S])

  // ---------------------------------------------------------------- (re)open
  useEffect(() => {
    const s = st.current
    s.closing = false
    s.open = 0
    s.openVel = 0
    s.fade = 0
    s.bgTarget = 0
    s.hasBg = 0
    s.group = null
    s.options = []
    s.pages = []
    s.page = 0
    s.sel = 0
    s.outer = 0
    s.outerVel = 0
    s.inDrop = 0
    s.outDrop = 0
    s.origin = null
    s.dropIn.snap(-Math.PI / 2)
    s.dropOut.snap(-Math.PI / 2)
    redraw(false)
    refreshHub()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey])

  useEffect(() => {
    const s = st.current
    s.groups = groups
    s.what = what
    if (s.group && !groups?.[s.group]) {
      s.group = null
      s.options = []
      s.pages = []
    } else if (s.group) {
      s.options = groups![s.group]!
      s.pages = paginate(s.options.length)
      s.sel = Math.min(s.sel, s.options.length - 1)
      s.page = pageOf(s.sel)
    }
    redraw(true)
    refreshHub()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, what])

  useEffect(() => {
    st.current.closing = !!closing
  }, [closing])

  useEffect(() => {
    const s = st.current
    if (!backdrop) {
      s.bgTarget = 0
      return
    }
    const img = new Image()
    img.onload = () => {
      s.renderer?.setBackdrop(img)
      s.bgTarget = 1
      const bright = isBright(img)
      if (bright !== s.light) {
        s.light = bright
        setLight(bright)
        redraw(true)
      }
    }
    img.src = backdrop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backdrop])

  // ---------------------------------------------------------------- click mode
  const hit = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect()
    const x = e.clientX - r.left - r.width / 2
    const y = e.clientY - r.top - r.height / 2
    const d = Math.hypot(x, y)
    const ang = Math.atan2(y, x)
    if (d <= geo.rHub + 4) return { zone: 'hub' as const }
    if (Math.abs(d - geo.rIn) <= geo.halfIn + 4) return { zone: 'inner' as const, group: GROUP_BY_DIR.get(sectorOf(ang))!.id }
    const s = st.current
    if (s.group && Math.abs(d - geo.rOut) <= geo.halfOut + 6) {
      const ids = s.pages[s.page] ?? []
      const n = ids.length
      const rel = (((ang - baseAngle()) % TAU) + TAU) % TAU
      return { zone: 'outer' as const, index: ids[Math.round((rel / TAU) * n) % n] }
    }
    return { zone: 'out' as const }
  }

  const commitSelected = () => {
    const s = st.current
    const o = s.group ? s.options[s.sel] : null
    if (o && !o.disabled) onCommit?.(o)
  }

  useEffect(() => {
    if (interaction !== 'click') return
    const onKey = (e: KeyboardEvent) => {
      const s = st.current
      if (e.key === 'Escape') onCancel?.()
      else if (e.key === 'Enter' || e.key === ' ') commitSelected()
      else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
        e.preventDefault()
        if (!s.group) cycleGroup(1)
        else selectItem(s.sel + 1, 1)
      } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
        e.preventDefault()
        if (!s.group) cycleGroup(-1)
        else selectItem(s.sel - 1, -1)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        cycleGroup(1)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        cycleGroup(-1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interaction, onCommit, onCancel])

  const clickable = interaction === 'click'

  return (
    <div
      className={`lw ${light ? 'lw-light' : 'lw-dark'} ${closing ? 'lw-closing' : ''}`}
      style={{ width: S, height: S }}
      onWheel={(e) => {
        if (!clickable) return
        const s = st.current
        s.wheelAcc += e.deltaY
        if (Math.abs(s.wheelAcc) >= 40) {
          const d = Math.sign(s.wheelAcc)
          s.wheelAcc = 0
          if (!s.group) {
            const g = firstAvailable()
            if (g) selectGroup(g)
          } else selectItem(s.sel + d, d)
        }
      }}
      onPointerMove={(e) => {
        if (!clickable) return
        const h = hit(e)
        if (h.zone === 'inner') selectGroup(h.group)
        else if (h.zone === 'outer' && h.index !== undefined && h.index !== st.current.sel) selectItem(h.index, 0)
      }}
      onClick={(e) => {
        if (!clickable) return
        const h = hit(e)
        if (h.zone === 'out') return onCancel?.()
        if (h.zone === 'inner') return selectGroup(h.group)
        if (h.zone === 'outer' && h.index !== undefined) selectItem(h.index, 0)
        commitSelected()
      }}
    >
      <canvas ref={canvasRef} className="lw-canvas" />
      {error && <div className="lw-error">Glass effects unavailable: {error}</div>}
      <div className="lw-hub" style={{ width: geo.rHub * 2 - 8, height: geo.rHub * 2 - 8 }}>
        <div key={`v${hub.verb}`} className="lw-mode">
          {hub.verb}
        </div>
        <div key={hub.k} className={hub.waiting ? 'lw-wait' : 'lw-hub-in'}>
          <div className={hub.waiting ? '' : 'lw-label'}>{hub.label}</div>
        </div>
        {pageInfo.count > 1 && (
          <div className="lw-pages">
            {Array.from({ length: pageInfo.count }, (_, i) => (
              <i key={i} className={i === pageInfo.page ? 'on' : ''} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
