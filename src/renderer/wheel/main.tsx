import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { describeItems, groupOptions, itemFromMime, type Groups } from '@shared/catalog'
import type { WheelOpenPayload } from '@shared/ipc'
import { LiquidWheel, type WheelHandle } from './LiquidWheel'
import '../shared/base.css'

const easy = window.easy

function WheelApp() {
  const wheel = useRef<WheelHandle>(null)
  const [payload, setPayload] = useState<WheelOpenPayload | null>(null)
  const [groups, setGroups] = useState<Groups | null>(null)
  const [what, setWhat] = useState('')
  const [backdrop, setBackdrop] = useState<string | null>(null)
  const [closing, setClosing] = useState(true)
  const [openKey, setOpenKey] = useState(0)
  const payloadRef = useRef<WheelOpenPayload | null>(null)
  const learned = useRef(false)

  useEffect(() => {
    // click-mode wheel closes when you click elsewhere
    const onBlur = () => {
      if (payloadRef.current?.interaction === 'click') setTimeout(() => !document.hasFocus() && easy.wheelCancel(), 50)
    }
    window.addEventListener('blur', onBlur)
    const offs = [
      () => window.removeEventListener('blur', onBlur),
      easy.onWheelOpen((p) => {
        payloadRef.current = p
        learned.current = false
        setPayload(p)
        setBackdrop(null)
        setClosing(false)
        setOpenKey((k) => k + 1)
        // drag mode: wait for DragEnter to learn what's being dragged
        setGroups(p.interaction === 'click' ? (p.groups ?? {}) : null)
        setWhat(p.what ?? '')
      }),
      easy.onWheelTick((d) => wheel.current?.step(d)),
      easy.onWheelBackdrop((b) => setBackdrop(b)),
      easy.onWheelClose(() => setClosing(true))
    ]
    return () => offs.forEach((o) => o())
  }, [])

  // The whole window is a drop target while a drag hovers over the wheel.
  useEffect(() => {
    const learn = (e: DragEvent) => {
      const p = payloadRef.current
      if (!p || p.interaction !== 'drag' || learned.current || !e.dataTransfer) return
      learned.current = true
      const files = [...e.dataTransfer.items].filter((i) => i.kind === 'file')
      if (!files.length) return easy.wheelCancel() // dragging text or a link, not a file
      const items = files.map((i) => itemFromMime(i.type))
      setGroups(groupOptions(items, p.caps, p.shareOptions))
      setWhat(describeItems(items))
    }
    const over = (e: DragEvent) => {
      e.preventDefault()
      // never "move": the original file always stays where it was
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      learn(e)
      // the compass gesture follows the dragged cursor
      wheel.current?.pointer(e.clientX, e.clientY)
      if (e.type === 'dragenter') easy.wheelLeft(false)
    }
    const leave = (e: DragEvent) => {
      // left the window entirely (not just moved between elements)
      if (e.relatedTarget === null) easy.wheelLeft(true)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const p = payloadRef.current
      if (!p) return
      const paths = [...(e.dataTransfer?.files ?? [])].map((f) => easy.pathForFile(f)).filter(Boolean)
      const o = wheel.current?.selected()
      if (o && !o.disabled && paths.length) easy.wheelCommit({ optionId: o.id, paths })
      else easy.wheelCancel()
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
    <div className="wheel-stage">
      <LiquidWheel
        ref={wheel}
        size={560}
        groups={groups}
        what={what}
        interaction={payload?.interaction ?? 'drag'}
        backdrop={backdrop}
        closing={closing}
        openKey={openKey}
        reduced={payload?.reduced}
        onCommit={(o) => {
          const p = payloadRef.current
          if (p?.paths?.length) easy.wheelCommit({ optionId: o.id, paths: p.paths })
        }}
        onCancel={() => easy.wheelCancel()}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<WheelApp />)
