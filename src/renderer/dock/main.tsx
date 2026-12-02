import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import type { Group } from '@shared/catalog'
import { DOCK_DEPTH, type DockEdge, type DockOpenPayload } from '@shared/ipc'
import { Dock } from './Dock'
import { dragHasFilesOrLink, linkDrop } from '../shared/drag'
import '../shared/base.css'

const easy = window.easy
/** choose mode: the pointer wandering off the dock for this long hides it */
const AWAY_MS = 1500

/** How far a point in the window is from the screen edge the dock is on. */
const fromEdge = (x: number, y: number, edge: DockEdge) => (edge === 'right' ? innerWidth - x : edge === 'left' ? x : y)

/** The tile nearest to a point: dropping anywhere on the dock opens the closest section. */
function nearestGroup(x: number, y: number): Group | undefined {
  let best: Group | undefined
  let bestD = Infinity
  for (const el of document.querySelectorAll<HTMLElement>('.tile[data-group]')) {
    const r = el.getBoundingClientRect()
    const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2))
    if (d < bestD) {
      bestD = d
      best = el.dataset.group as Group
    }
  }
  return best
}

function DockApp() {
  const [payload, setPayload] = useState<DockOpenPayload | null>(null)
  const [backdrop, setBackdrop] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [openKey, setOpenKey] = useState(0)
  /** bumps for each peek (a file drag started somewhere) */
  const [peek, setPeek] = useState<{ key: number; edge: DockOpenPayload['edge'] }>({ key: 0, edge: 'right' })
  const payloadRef = useRef<DockOpenPayload | null>(null)
  const openRef = useRef(false)
  const checked = useRef(false)
  /** drag mode: is the dragged file beyond the strip (main hides the dock shortly)? */
  const outside = useRef<boolean | null>(null)

  useEffect(() => {
    const offs = [
      easy.onDockOpen((p) => {
        payloadRef.current = p
        openRef.current = true
        checked.current = false
        outside.current = null
        document.documentElement.dataset.motion = p.reduced ? 'reduced' : 'full'
        setPayload(p)
        if (!p.inPlace) {
          setBackdrop(null)
          setOpenKey((k) => k + 1)
        }
        setOpen(true)
      }),
      easy.onDockBackdrop((b) => setBackdrop(b)),
      easy.onDockPeek((p) => {
        document.documentElement.dataset.motion = p.reduced ? 'reduced' : 'full'
        setPeek((v) => ({ key: v.key + 1, edge: p.edge }))
      }),
      easy.onDockClose(() => {
        openRef.current = false
        setOpen(false)
      })
    ]

    // choose mode: clicking elsewhere, or wandering away for a moment, hides the dock
    let away = 0
    const choosing = () => openRef.current && payloadRef.current?.mode === 'choose'
    const onBlur = () => {
      if (choosing()) setTimeout(() => !document.hasFocus() && choosing() && easy.dockCancel(), 60)
    }
    const onLeave = () => {
      clearTimeout(away)
      if (choosing()) away = window.setTimeout(() => choosing() && easy.dockCancel(), AWAY_MS)
    }
    const onEnter = () => clearTimeout(away)
    window.addEventListener('blur', onBlur)
    document.documentElement.addEventListener('mouseleave', onLeave)
    document.documentElement.addEventListener('mouseenter', onEnter)
    return () => {
      offs.forEach((o) => o())
      clearTimeout(away)
      window.removeEventListener('blur', onBlur)
      document.documentElement.removeEventListener('mouseleave', onLeave)
      document.documentElement.removeEventListener('mouseenter', onEnter)
    }
  }, [])

  // The whole window is a drop target: files dropped anywhere near the edge count.
  useEffect(() => {
    const p = () => payloadRef.current
    /** only the strip itself catches a drag; the rest of the window counts as "away" */
    const beyondStrip = (e: DragEvent) => {
      const pl = p()
      return !!pl && pl.mode === 'drag' && fromEdge(e.clientX, e.clientY, pl.edge) > DOCK_DEPTH
    }
    const setAway = (v: boolean) => {
      if (outside.current === v) return
      outside.current = v
      easy.dockLeft(v)
    }
    const over = (e: DragEvent) => {
      e.preventDefault()
      const far = beyondStrip(e)
      // never "move": the original file always stays where it was
      if (e.dataTransfer) e.dataTransfer.dropEffect = far ? 'none' : 'copy'
      setAway(far)
      // plain selected text: nothing to do with it
      if (e.type === 'dragenter' && !checked.current && e.dataTransfer) {
        checked.current = true
        if (!dragHasFilesOrLink(e.dataTransfer)) easy.dockCancel()
      }
    }
    const leave = (e: DragEvent) => {
      // left the window entirely (not just moved between elements)
      if (e.relatedTarget === null) setAway(true)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      if (beyondStrip(e) || !e.dataTransfer) return easy.dockCancel()
      const tile = (e.target as Element | null)?.closest?.('[data-group]')?.getAttribute('data-group') as Group | null
      const group = tile ?? nearestGroup(e.clientX, e.clientY)
      const files = [...e.dataTransfer.files]
      // a link from a browser
      const link = linkDrop(e.dataTransfer, files)
      if (link) return easy.dockCommit({ optionId: '', paths: [], link, group })
      const paths = files.map((f) => easy.pathForFile(f)).filter(Boolean)
      if (!paths.length) return easy.dockCancel()
      easy.dockCommit({ optionId: '', paths, group })
    }
    document.addEventListener('dragenter', over)
    document.addEventListener('dragover', over)
    document.addEventListener('dragleave', leave)
    document.addEventListener('drop', drop)
    return () => {
      document.removeEventListener('dragenter', over)
      document.removeEventListener('dragover', over)
      document.removeEventListener('dragleave', leave)
      document.removeEventListener('drop', drop)
    }
  }, [])

  return (
    <Dock
      edge={open ? (payload?.edge ?? 'right') : peek.edge}
      peekKey={peek.key}
      mode={payload?.mode ?? 'drag'}
      groups={payload?.groups ?? null}
      what={payload?.what ?? ''}
      initialGroup={payload?.group ?? null}
      link={!!payload?.link}
      backdrop={backdrop}
      open={open}
      openKey={openKey}
      reduced={payload?.reduced}
      autoFocus
      onRun={(o) => {
        const p = payloadRef.current
        if (p?.link) easy.dockCommit({ optionId: o.id, paths: [], link: p.link })
        else if (p?.paths?.length) easy.dockCommit({ optionId: o.id, paths: p.paths })
      }}
      onCancel={() => easy.dockCancel()}
    />
  )
}

createRoot(document.getElementById('root')!).render(<DockApp />)
