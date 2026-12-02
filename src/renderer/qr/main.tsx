import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import '../shared/base.css'
import './qr.css'

const easy = window.easy

function Qr() {
  const [q, setQ] = useState<{ url: string; qr: string; name: string; expires: number } | null>(null)
  const [now, setNow] = useState(Date.now())
  const [copied, setCopied] = useState(false)
  useEffect(() => easy.onQr(setQ), [])
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    const k = (e: KeyboardEvent) => e.key === 'Escape' && easy.closeSelf()
    window.addEventListener('keydown', k)
    return () => {
      clearInterval(t)
      window.removeEventListener('keydown', k)
    }
  }, [])
  const left = q ? Math.max(0, Math.round((q.expires - now) / 1000)) : 0
  return (
    <div className="qr-card">
      <div className="qr-top">
        <div>
          <div className="qr-kicker">{q?.expires === 0 ? 'Open on phone' : 'Send to phone'}</div>
          <div className="qr-name" title={q?.name}>
            {q?.name ?? '…'}
          </div>
        </div>
        <button className="qr-x" onClick={() => easy.closeSelf()} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="qr-frame">{q && <img src={q.qr} alt="QR code" />}</div>
      <p className="qr-help">{q?.expires === 0 ? 'Scan with your phone camera to open the link.' : 'Scan with your phone camera. Phone and PC must be on the same Wi-Fi.'}</p>
      <button
        className="qr-url"
        onClick={() => {
          if (!q) return
          navigator.clipboard.writeText(q.url)
          setCopied(true)
          setTimeout(() => setCopied(false), 1400)
        }}
      >
        {copied ? 'Link copied' : q?.url}
      </button>
      {q?.expires !== 0 && (
        <div className="qr-exp">{left > 0 ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Expired'}</div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Qr />)
