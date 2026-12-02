// The edge dock: a frosted-glass strip of the 8 sections on one screen edge,
// macOS-Dock style (tiles magnify under the pointer, the chosen one bounces).
// Drop files on it, then click a section and its options slide out beside it.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type Ref } from 'react'
import { GROUPS, type Group, type Groups, type WheelOption } from '@shared/catalog'
import type { DockEdge } from '@shared/ipc'
import { ICONS } from '../shared/icons'
import { useLiquidIndicator } from '../main/liquid'
import './dock.css'

/** tile size, gap and strip padding (px): keep in sync with dock.css */
const T = 56
/** smallest tile when the inline dock has to fit a narrow window */
const T_MIN = 36
const GAP = 6
const PAD = 10
/** strip distance from the screen edge */
const MARGIN = 10
/** magnification: peak scale and reach along the dock (px) */
const MAG = 1.5
const REACH = 130

export interface DockProps {
  edge: DockEdge
  mode: 'drag' | 'choose'
  /** choose mode: options per section; null while files are still on their way */
  groups: Groups | null
  /** e.g. "PNG image" */
  what: string
  /** section to open as soon as the options are known */
  initialGroup?: Group | null
  /** the dock holds a link from a browser rather than files */
  link?: boolean
  backdrop?: string | null
  /** slide in (true) or out (false) */
  open: boolean
  /** bumps on every fresh opening: replays the entrance */
  openKey: number
  /** embedded in the main window instead of filling a window on the screen edge */
  inline?: boolean
  reduced?: boolean
  /** focus the dock when it opens in choose mode (keyboard users) */
  autoFocus?: boolean
  /** bumps when a file drag starts: the bar peeks out of the edge twice */
  peekKey?: number
  onRun?(o: WheelOption, group: Group): void
  onCancel?(): void
}

export function Glyph({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name] ?? ICONS.file} />
    </svg>
  )
}

const GROUP_INFO = new Map(GROUPS.map((g) => [g.id, g]))

/** Keys for moving along the dock / toward the screen centre / back toward the edge. */
function keysFor(edge: DockEdge) {
  if (edge === 'top') return { prev: 'ArrowLeft', next: 'ArrowRight', inward: 'ArrowDown', outward: 'ArrowUp' }
  return { prev: 'ArrowUp', next: 'ArrowDown', inward: edge === 'right' ? 'ArrowLeft' : 'ArrowRight', outward: edge === 'right' ? 'ArrowRight' : 'ArrowLeft' }
}

/** Keep a glass layer's blurred desktop snapshot lined up with the real desktop behind it. */
function alignGlass(el: HTMLElement | null, root: DOMRect) {
  const img = el?.firstElementChild as HTMLElement | null
  if (!el || !img) return
  const r = el.getBoundingClientRect()
  img.style.backgroundSize = `${root.width}px ${root.height}px`
  img.style.backgroundPosition = `${-(r.left - root.left - 24)}px ${-(r.top - root.top - 24)}px`
}

export function Dock({ edge, mode, groups, what, initialGroup = null, link, peekKey = 0, backdrop, open, openKey, inline, reduced, autoFocus, onRun, onCancel }: DockProps) {
  const vertical = edge !== 'top'
  const keys = keysFor(edge)
  const rootRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const stripBgRef = useRef<HTMLDivElement>(null)
  const hdrRef = useRef<HTMLDivElement>(null)
  const tileRefs = useRef<(HTMLButtonElement | null)[]>([])
  const panelRef = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef<number>(0)
  const sim = useRef({ ptr: null as number | null, cur: 0, infl: 0, last: 0, panelAnchor: 0, raf: 0 })
  /** lays out magnification + panel for one frame; also called right when a panel mounts */
  const layoutRef = useRef<(dt: number) => void>(() => {})

  // inline (main window): shrink the tiles to fit, no header (the window shows the file already)
  const [t, setT] = useState(T)
  useLayoutEffect(() => {
    if (!inline) return setT(T)
    const el = rootRef.current
    if (!el) return
    const fit = () => setT(Math.round(Math.max(T_MIN, Math.min(T, (el.clientWidth - 2 * PAD - 7 * GAP - 110) / 8))))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [inline])
  const header = !inline

  // 'out' first, then 'in' on the next frames, so the slide-in always animates
  const [phase, setPhase] = useState<'in' | 'out'>('out')
  const [panel, setPanel] = useState<{ group: Group; leaving: boolean } | null>(null)
  const [hot, setHot] = useState<Group | null>(null)
  const [launch, setLaunch] = useState<Group | null>(null)
  const available = (g: Group) => mode === 'choose' && !!groups?.[g]?.length

  // ---------------------------------------------------------------- entrance / exit
  useLayoutEffect(() => {
    if (!open) return setPhase('out')
    setPhase('out')
    // two frames so the hidden state is painted first; a timer too, in case frames
    // are slow to resume right after the window is shown
    let r2 = 0
    const go = () => setPhase('in')
    const r1 = requestAnimationFrame(() => (r2 = requestAnimationFrame(go)))
    const t = window.setTimeout(go, 40)
    return () => {
      cancelAnimationFrame(r1)
      cancelAnimationFrame(r2)
      clearTimeout(t)
    }
  }, [openKey, open])

  // new files (or a fresh opening): reset the panel to the section they were dropped on
  useLayoutEffect(() => {
    // the drag that was magnifying the tiles is over
    sim.current.ptr = null
    setLaunch(null)
    setHot(null)
    setPanel(initialGroup && mode === 'choose' && groups?.[initialGroup]?.length ? { group: initialGroup, leaving: false } : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, initialGroup, mode, openKey])

  // keyboard users land in the dock: the open section's first option, or the first section
  useEffect(() => {
    if (!autoFocus || mode !== 'choose' || !open) return
    const t = window.setTimeout(() => {
      const opt = rootRef.current?.querySelector<HTMLElement>('.opt:not([aria-disabled="true"])')
      if (opt) return opt.focus({ preventScroll: true })
      tileRefs.current.find((b, i) => b && available(GROUPS[i].id))?.focus({ preventScroll: true })
    }, 260)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, mode, open, groups, openKey])

  // ---------------------------------------------------------------- magnification loop
  useEffect(() => {
    const s = sim.current
    const H = header ? (vertical ? 50 : 84) + GAP : 0 // header length along the dock (dock.css .hdr)
    const centre = (i: number) => PAD + H + i * (t + GAP) + t / 2
    const layout = (dt: number) => {
      const root = rootRef.current
      const strip = stripRef.current
      if (root && strip) {
        const rr = root.getBoundingClientRect()
        const sr = strip.getBoundingClientRect()
        // smooth pointer + influence: the magnification glides instead of jumping
        if (s.ptr !== null && !reduced) {
          s.cur = s.infl < 0.02 ? s.ptr : s.cur + (s.ptr - s.cur) * Math.min(1, dt * 16)
          s.infl += (1 - s.infl) * Math.min(1, dt * 9)
        } else s.infl += (0 - s.infl) * Math.min(1, dt * 7)
        if (s.infl < 0.001) s.infl = 0
        const reach = REACH * (t / T)
        const scales = GROUPS.map((_, i) => {
          const d = Math.abs(s.cur - centre(i))
          const f = d < reach ? (Math.cos((Math.PI * d) / reach) + 1) / 2 : 0
          return 1 + (MAG - 1) * f * s.infl
        })
        const extra = scales.map((k) => t * (k - 1))
        const total = extra.reduce((a, b) => a + b, 0)
        let acc = 0
        GROUPS.forEach((_, i) => {
          const shift = acc + extra[i] / 2 - total / 2
          acc += extra[i]
          const el = tileRefs.current[i]
          if (!el) return
          const k = scales[i]
          el.style.transform = vertical ? `translate3d(0, ${shift.toFixed(2)}px, 0) scale(${k.toFixed(4)})` : `translate3d(${shift.toFixed(2)}px, 0, 0) scale(${k.toFixed(4)})`
          if (panel && GROUPS[i].id === panel.group) s.panelAnchor = (vertical ? sr.top - rr.top : sr.left - rr.left) + centre(i) + shift
        })
        if (hdrRef.current) hdrRef.current.style.transform = vertical ? `translate3d(0, ${(-total / 2).toFixed(2)}px, 0)` : `translate3d(${(-total / 2).toFixed(2)}px, 0, 0)`
        const bg = stripBgRef.current
        if (bg) {
          const g = `${(-total / 2).toFixed(2)}px`
          if (vertical) {
            bg.style.top = g
            bg.style.bottom = g
          } else {
            bg.style.left = g
            bg.style.right = g
          }
        }
        // the options panel follows its tile along the dock, clamped to the window
        const p = panelRef.current
        if (p) {
          if (vertical) {
            const h = p.offsetHeight
            p.style.top = `${Math.round(Math.max(12, Math.min(rr.height - h - 12, s.panelAnchor - h / 2)))}px`
          } else {
            const w = p.offsetWidth
            p.style.left = `${Math.round(Math.max(12, Math.min(rr.width - w - 12, s.panelAnchor - w / 2)))}px`
          }
        }
        if (backdrop) {
          alignGlass(stripBgRef.current, rr)
          alignGlass(panelRef.current, rr)
        }
      }
    }
    layoutRef.current = layout
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - (s.last || now)) / 1000)
      s.last = now
      layout(dt)
      s.raf = requestAnimationFrame(frame)
    }
    s.raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(s.raf)
  }, [vertical, reduced, panel, backdrop, t, header])

  // place a freshly opened panel beside its tile before it's painted (no jump on its first frame)
  useLayoutEffect(() => {
    if (panel) layoutRef.current(0)
  }, [panel])

  /** Pointer position along the dock, in strip coordinates; null when it's not near the strip. */
  const track = (clientX: number, clientY: number) => {
    const strip = stripRef.current
    if (!strip) return
    const r = strip.getBoundingClientRect()
    const cross = vertical ? (edge === 'right' ? r.right - clientX : clientX - r.left) : clientY - r.top
    sim.current.ptr = cross > -20 && cross < t + 2 * PAD + 24 ? (vertical ? clientY - r.top : clientX - r.left) : null
  }
  const untrack = () => (sim.current.ptr = null)

  // ---------------------------------------------------------------- sections + options
  const openGroup = (g: Group) => {
    if (!available(g)) return
    setPanel((p) => (p && p.group === g && !p.leaving ? p : { group: g, leaving: false }))
  }
  const closePanel = () => {
    setPanel((p) => (p ? { ...p, leaving: true } : p))
    window.setTimeout(() => setPanel((p) => (p?.leaving ? null : p)), reduced ? 0 : 200)
  }
  const run = (o: WheelOption, g: Group) => {
    if (o.disabled || launch) return
    setLaunch(g)
    onRun?.(o, g)
    // inline (main window): settle back after the bounce
    if (inline) window.setTimeout(() => setLaunch(null), 700)
  }

  const focusTile = (from: number, dir: number) => {
    for (let k = 1; k <= GROUPS.length; k++) {
      const i = (from + dir * k + GROUPS.length * 2) % GROUPS.length
      if (available(GROUPS[i].id)) return tileRefs.current[i]?.focus()
    }
  }

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (mode !== 'choose') return
    const target = e.target as HTMLElement
    const tileIndex = tileRefs.current.indexOf(target as HTMLButtonElement)
    const opts = [...(rootRef.current?.querySelectorAll<HTMLElement>('.opt') ?? [])]
    const optIndex = opts.indexOf(target)
    if (e.key === 'Escape') {
      e.preventDefault()
      if (optIndex >= 0 && panel) {
        closePanel()
        tileRefs.current[GROUPS.findIndex((g) => g.id === panel.group)]?.focus()
      } else onCancel?.()
      return
    }
    if (tileIndex >= 0) {
      if (e.key === keys.next || e.key === keys.prev) {
        e.preventDefault()
        focusTile(tileIndex, e.key === keys.next ? 1 : -1)
      } else if (e.key === keys.inward || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openGroup(GROUPS[tileIndex].id)
        window.setTimeout(() => rootRef.current?.querySelector<HTMLElement>('.opt:not([aria-disabled="true"])')?.focus(), 30)
      }
    } else if (optIndex >= 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const next = optIndex + (e.key === 'ArrowDown' ? 1 : -1)
        if (next < 0 && edge === 'top' && panel) {
          closePanel()
          return tileRefs.current[GROUPS.findIndex((g) => g.id === panel.group)]?.focus()
        }
        opts[Math.max(0, Math.min(opts.length - 1, next))]?.focus()
      } else if (vertical && e.key === keys.outward && panel) {
        e.preventDefault()
        closePanel()
        tileRefs.current[GROUPS.findIndex((g) => g.id === panel.group)]?.focus()
      }
    }
  }

  const panelGroup = panel ? GROUP_INFO.get(panel.group)! : null
  const options = panel && groups ? (groups[panel.group] ?? []) : []

  return (
    <div
      ref={rootRef}
      className={`dock dock-${edge} is-${phase} mode-${mode} ${inline ? 'inline' : ''} ${t < 50 ? 'compact' : ''} ${backdrop ? 'has-bg' : ''} ${reduced ? 'reduced' : ''}`}
      style={{ ['--t' as string]: `${t}px` }}
      onPointerMove={(e) => track(e.clientX, e.clientY)}
      onPointerLeave={untrack}
      onDragOver={(e) => {
        track(e.clientX, e.clientY)
        const g = (e.target as Element).closest?.('[data-group]')?.getAttribute('data-group') as Group | null
        if (g !== hot) setHot(g)
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget === null) {
          untrack()
          setHot(null)
        }
      }}
      onPointerDown={(e) => {
        // a click on the empty part of the window dismisses the dock
        if (!inline && e.target === rootRef.current) onCancel?.()
      }}
      onKeyDown={onKeyDown}
    >
      {peekKey > 0 && !open && (
        <div key={peekKey} className="peek" aria-hidden>
          <i />
        </div>
      )}
      <div className="dock-rail">
        <div ref={stripRef} className="strip" role="toolbar" aria-label="Windows Easy" aria-orientation={vertical ? 'vertical' : 'horizontal'}>
          <div ref={stripBgRef} className="strip-bg glass" aria-hidden>
            <div className="glass-img" style={backdrop ? { backgroundImage: `url(${backdrop})` } : undefined} />
          </div>
          {header && (
            <div ref={hdrRef} className="hdr" style={{ ['--i' as string]: -1 }}>
              <div className="hdr-in">
                <span key={mode} className="hdr-ic">
                  <Glyph name={mode === 'drag' ? 'drop' : link ? 'link' : 'file'} size={17} />
                </span>
                <span key={`${mode}:${what}`} className="hdr-tx" title={mode === 'choose' ? what : undefined}>
                  {mode === 'drag' ? 'Drop here' : what || (link ? 'Link' : 'Files')}
                </span>
              </div>
            </div>
          )}
          {GROUPS.map((g, i) => {
            const off = mode === 'choose' && !available(g.id)
            const on = panel?.group === g.id && !panel.leaving
            return (
              <button
                key={g.id}
                ref={(el) => {
                  tileRefs.current[i] = el
                }}
                data-group={g.id}
                className={`tile ${on ? 'on' : ''} ${off ? 'off' : ''} ${hot === g.id ? 'hot' : ''} ${launch === g.id ? 'launch' : ''}`}
                style={{ ['--i' as string]: i }}
                tabIndex={mode === 'choose' && !off ? 0 : -1}
                aria-label={g.label}
                title={t < 50 ? g.label : undefined}
                aria-disabled={off || undefined}
                aria-expanded={mode === 'choose' && !off ? on : undefined}
                aria-haspopup={mode === 'choose' && !off ? 'menu' : undefined}
                onPointerEnter={() => {
                  if (mode !== 'choose' || off) return
                  clearTimeout(hoverTimer.current)
                  hoverTimer.current = window.setTimeout(() => openGroup(g.id), 80)
                }}
                onPointerLeave={() => clearTimeout(hoverTimer.current)}
                onClick={() => {
                  clearTimeout(hoverTimer.current)
                  openGroup(g.id)
                }}
              >
                <span className="tile-in">
                  <span className="tile-ic">
                    <Glyph name={g.icon} size={22} />
                  </span>
                  <span className="tile-lb">{g.label}</span>
                </span>
                <i className="dot" aria-hidden />
              </button>
            )
          })}
        </div>
      </div>
      {panel && panelGroup && (
        <Panel
          key={panel.group}
          panelRef={panelRef}
          verb={panelGroup.verb}
          what={what}
          options={options}
          leaving={panel.leaving}
          launching={!!launch}
          backdrop={backdrop}
          onRun={(o) => run(o, panel.group)}
        />
      )}
    </div>
  )
}

interface PanelProps {
  panelRef: Ref<HTMLDivElement>
  verb: string
  what: string
  options: WheelOption[]
  leaving: boolean
  launching: boolean
  backdrop?: string | null
  onRun(o: WheelOption): void
}

/** One section's options. Its own component so each opening gets a fresh liquid pill. */
function Panel({ panelRef, verb, what, options, leaving, launching, backdrop, onRun }: PanelProps) {
  const list = useRef<HTMLDivElement>(null)
  const [hi, setHi] = useState(() => Math.max(0, options.findIndex((o) => !o.disabled)))
  const pill = useLiquidIndicator(list, hi, 'y', '.opt')
  const [chosen, setChosen] = useState<number>(-1)
  return (
    <div ref={panelRef} className={`panel glass ${leaving ? 'leaving' : ''} ${launching ? 'launching' : ''}`} role="menu" aria-label={verb}>
      <div className="glass-img" style={backdrop ? { backgroundImage: `url(${backdrop})` } : undefined} />
      <div className="panel-body">
        <div className="panel-head">
          <span className="panel-verb">{verb}</span>
          <span className="panel-what">{what}</span>
        </div>
        <div className="opts" ref={list}>
          <div className="opt-pill" ref={pill} aria-hidden />
          {options.map((o, i) => (
            <button
              key={o.id}
              role="menuitem"
              className={`opt ${i === chosen ? 'chosen' : ''}`}
              style={{ ['--i' as string]: i }}
              aria-disabled={o.disabled || undefined}
              title={o.disabled ? o.hint : undefined}
              onPointerEnter={() => setHi(i)}
              onFocus={() => setHi(i)}
              onClick={() => {
                if (o.disabled) return
                setChosen(i)
                onRun(o)
              }}
            >
              <span className="opt-ic">
                <Glyph name={o.icon} size={18} />
              </span>
              <span className="opt-tx">
                <b>{o.label}</b>
                {(o.hint ?? o.sub) && <small>{o.hint ?? o.sub}</small>}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
