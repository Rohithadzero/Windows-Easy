import { useEffect, useMemo, useRef, useState } from 'react'
import { GROUPS, SHARE_TARGETS, hostOf, isInstant, linkGroups, type Caps, type Groups, type LinkInfo } from '@shared/catalog'
import type { DockEdge, JobUpdate, Settings } from '@shared/ipc'
import { Dock } from '../dock/Dock'
import { ICONS } from '../shared/icons'
import { useLiquidIndicator } from './liquid'
import { linkDrop } from '../shared/drag'

const easy = window.easy
type Tab = 'home' | 'activity' | 'settings'
const TABS: [Tab, string, string][] = [
  ['home', 'home', 'Home'],
  ['activity', 'history', 'Activity'],
  ['settings', 'settings', 'Settings']
]

export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name] ?? ICONS.file} />
    </svg>
  )
}

const base = (p: string) => p.split(/[\\/]/).pop() ?? p

export function App() {
  const [tab, setTab] = useState<Tab>('home')
  const [jobs, setJobs] = useState<JobUpdate[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [caps, setCaps] = useState<Caps>({ libreOffice: false })
  const nav = useRef<HTMLElement>(null)
  const pill = useLiquidIndicator(nav, TABS.findIndex((t) => t[0] === tab), 'y', '.nav')

  useEffect(() => {
    easy.getJobs().then(setJobs)
    easy.getSettings().then(setSettings)
    easy.getCaps().then(setCaps)
    const offs = [
      easy.onSettings(setSettings),
      easy.onJob((j) =>
        setJobs((list) => {
          const i = list.findIndex((x) => x.id === j.id)
          if (i < 0) return [j, ...list]
          const next = list.slice()
          next[i] = j
          return next
        })
      )
    ]
    return () => offs.forEach((o) => o())
  }, [])

  useEffect(() => {
    document.documentElement.dataset.motion = settings?.effects === 'reduced' ? 'reduced' : 'full'
  }, [settings?.effects])

  const running = jobs.filter((j) => j.state === 'running').length
  const update = async (patch: Partial<Settings>) => setSettings(await easy.setSettings(patch))

  return (
    <div className="app">
      <header className="titlebar">
        <div className="brand">
          <Icon name="drop" size={17} />
          Windows Easy
        </div>
      </header>
      <nav className="sidebar" ref={nav}>
        <div className="pill" ref={pill} aria-hidden />
        {TABS.map(([id, icon, label]) => (
          <button key={id} className={`nav press ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>
            <Icon name={icon} size={19} />
            <span>{label}</span>
            {id === 'activity' && running > 0 && <b className="badge">{running}</b>}
          </button>
        ))}
        <div className="nav-foot">
          <div className="how">
            <Icon name="drop" size={15} />
            <span>Drag any file to the edge of your screen.</span>
          </div>
        </div>
      </nav>
      <main className="content">
        <div key={tab} className="page">
          {tab === 'home' && <Home settings={settings} jobs={jobs} onSeeAll={() => setTab('activity')} />}
          {tab === 'activity' && <Activity jobs={jobs} />}
          {tab === 'settings' && settings && <SettingsView s={settings} caps={caps} update={update} />}
        </div>
      </main>
    </div>
  )
}

// ------------------------------------------------------------------ shared bits

function Segmented<T extends string>({ value, options, onChange, small }: { value: T; options: [T, string][]; onChange(v: T): void; small?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const pill = useLiquidIndicator(box, options.findIndex((o) => o[0] === value), 'x', '.seg-btn')
  return (
    <div className={`seg ${small ? 'small' : ''}`} ref={box}>
      <div className="seg-pill" ref={pill} aria-hidden />
      {options.map(([v, label]) => (
        <button key={v} className={`seg-btn ${v === value ? 'on' : ''}`} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

function Toggle({ on, onChange, label }: { on: boolean; onChange(v: boolean): void; label: string }) {
  return (
    <button className={`toggle ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}>
      <i />
    </button>
  )
}

// ------------------------------------------------------------------ home

const EDGE_NAME: Record<DockEdge, string> = { right: 'right', left: 'left', top: 'top' }

/** What's on the dock, in order: the same 8 sections every time. */
function DockLegend() {
  return (
    <div className="legend" aria-label="Dock sections">
      {GROUPS.map((g, i) => (
        <div key={g.id} className="legend-tile" style={{ animationDelay: `${120 + i * 40}ms` }}>
          <Icon name={g.icon} size={18} />
          <span>{g.label}</span>
        </div>
      ))}
    </div>
  )
}

function Home({ settings, jobs, onSeeAll }: { settings: Settings | null; jobs: JobUpdate[]; onSeeAll(): void }) {
  const [paths, setPaths] = useState<string[]>([])
  const [link, setLink] = useState<LinkInfo | null>(null)
  const [groups, setGroups] = useState<Groups | null>(null)
  const [what, setWhat] = useState('')
  const [over, setOver] = useState(false)
  const [openKey, setOpenKey] = useState(0)
  const depth = useRef(0)
  const edge = settings?.dockEdge ?? 'right'

  useEffect(() => {
    if (!paths.length) return
    setGroups(null)
    easy.groupsFor(paths).then((g) => {
      setGroups(g.groups)
      setWhat(g.what)
      setOpenKey((k) => k + 1)
    })
  }, [paths])

  return (
    <section
      className="home"
      onDragEnter={(e) => {
        e.preventDefault()
        depth.current++
        setOver(true)
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={() => {
        if (--depth.current <= 0) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        depth.current = 0
        setOver(false)
        const files = [...e.dataTransfer.files]
        const l = linkDrop(e.dataTransfer, files)
        if (l) {
          setPaths([])
          setLink(l)
          setGroups(linkGroups(l))
          setWhat(l.title || hostOf(l.url))
          setOpenKey((k) => k + 1)
          return
        }
        const ps = files.map((f) => easy.pathForFile(f)).filter(Boolean)
        if (ps.length) {
          setLink(null)
          setPaths(ps)
        }
      }}
    >
      <div className={`dropzone ${over ? 'over' : ''} ${paths.length || link ? 'has' : ''}`}>
        {paths.length || link ? (
          <div className="picked">
            <div className="picked-head">
              <div className="files" title={link ? link.url : paths.join('\n')}>
                <Icon name={link ? 'link' : paths.length > 1 ? 'copy' : 'file'} size={17} />
                <span>{link ? link.title || hostOf(link.url) : paths.length === 1 ? base(paths[0]) : `${paths.length} items`}</span>
              </div>
              <button
                className="icon-btn press"
                onClick={() => {
                  setPaths([])
                  setLink(null)
                }}
                title="Clear"
              >
                <Icon name="x" size={17} />
              </button>
            </div>
            <Dock
              inline
              edge="top"
              mode="choose"
              groups={groups}
              what={what}
              open={!!groups}
              openKey={openKey}
              reduced={settings?.effects === 'reduced'}
              link={!!link}
              onRun={(o) => {
                if (link) return easy.run({ optionId: o.id, paths: [], link })
                easy.run({ optionId: o.id, paths })
                if (!isInstant(o.id)) window.setTimeout(onSeeAll, 650)
              }}
            />
            <p className="hint">Pick a section, then click an option. Arrow keys and Enter work too.</p>
          </div>
        ) : (
          <div className="empty">
            <div className="drop-glyph">
              <Icon name="drop" size={34} />
            </div>
            <h1>Drop files here</h1>
            <p>
              Or don't open this window at all. Drag any file or folder in Windows toward the <b>{EDGE_NAME[edge]} edge</b> of your screen and the
              dock slides in. Drop it there, then pick a section and an option.
            </p>
            <DockLegend />
            <p className="local">Everything runs on this PC. Nothing is uploaded.</p>
          </div>
        )}
      </div>
      {jobs.length > 0 && (
        <div className="recent">
          <div className="section-head">
            <h2>Recent</h2>
            <button className="link press" onClick={onSeeAll}>
              See all
            </button>
          </div>
          <div className="group">
            {jobs.slice(0, 3).map((j, i) => (
              <JobRow key={j.id} j={j} i={i} />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ activity

function JobRow({ j, i = 0 }: { j: JobUpdate; i?: number }) {
  const pct = j.progress < 0 ? null : Math.round(j.progress * 100)
  return (
    <div className={`job ${j.state}`} style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }}>
      <div className="job-ic">{j.state === 'running' ? <span className="spinner" /> : <Icon name={j.state === 'error' ? 'x' : 'check'} size={16} />}</div>
      <div className="job-main">
        <div className="job-title">{j.title}</div>
        {j.state === 'running' && (
          <div className={`bar ${pct === null ? 'indet' : ''}`}>
            <i style={{ width: `${pct ?? 30}%` }} />
          </div>
        )}
        {j.state === 'done' && (
          <div className="job-sub">
            {j.outputs.map(base).slice(0, 3).join(', ')}
            {j.outputs.length > 3 ? ` +${j.outputs.length - 3}` : ''}
          </div>
        )}
        {j.error && <div className="job-err">{j.error}</div>}
      </div>
      {j.state === 'done' && j.outputs[0] && (
        <div className="job-actions">
          <button className="btn press" onClick={() => easy.openPath(j.outputs[0])}>
            Open
          </button>
          <button className="btn ghost press" onClick={() => easy.revealPath(j.outputs[0])}>
            Show
          </button>
        </div>
      )}
      {j.state === 'running' && <div className="job-pct">{pct === null ? '' : `${pct}%`}</div>}
    </div>
  )
}

function Activity({ jobs }: { jobs: JobUpdate[] }) {
  return (
    <section className="activity">
      <h1 className="page-title">Activity</h1>
      {jobs.length === 0 ? (
        <div className="blank">
          <Icon name="history" size={30} />
          <p>Nothing yet. Conversions show up here with progress and quick actions.</p>
        </div>
      ) : (
        <div className="group">{jobs.map((j, i) => <JobRow key={j.id} j={j} i={i} />)}</div>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ settings

function Row({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="row">
      <div className="row-text">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </div>
      {children}
    </div>
  )
}

function SettingsView({ s, caps, update }: { s: Settings; caps: Caps; update(p: Partial<Settings>): void }) {
  const enabled = useMemo(() => new Set(s.enabledShare), [s.enabledShare])
  return (
    <section className="settings">
      <h1 className="page-title">Settings</h1>

      <h3 className="group-title">Dock</h3>
      <div className="group">
        <Row title="Show when dragging to the edge" sub="Drag any file or folder toward the screen edge and the dock slides in. Nothing shows the rest of the time.">
          <Toggle label="Show when dragging to the edge" on={s.dockOnDrag} onChange={(v) => update({ dockOnDrag: v })} />
        </Row>
        <Row title="Screen edge" sub="Where the dock slides in from">
          <Segmented<DockEdge>
            small
            value={s.dockEdge}
            options={[
              ['left', 'Left'],
              ['top', 'Top'],
              ['right', 'Right']
            ]}
            onChange={(v) => update({ dockEdge: v })}
          />
        </Row>
        <Row title="Liquid motion" sub="Magnifying tiles, bounces and glass transitions">
          <Toggle label="Liquid motion" on={s.effects === 'full'} onChange={(v) => update({ effects: v ? 'full' : 'reduced' })} />
        </Row>
      </div>

      <h3 className="group-title">Output</h3>
      <div className="group">
        <Row title="Save converted files" sub={s.outputMode === 'beside' ? 'Next to the original file' : s.outputFolder || 'Choose a folder'}>
          <Segmented<Settings['outputMode']>
            small
            value={s.outputMode}
            options={[
              ['beside', 'Beside original'],
              ['folder', 'One folder']
            ]}
            onChange={async (v) => {
              if (v === 'beside') return update({ outputMode: 'beside' })
              const f = s.outputFolder || (await easy.chooseFolder())
              if (f) update({ outputMode: 'folder', outputFolder: f })
            }}
          />
        </Row>
        {s.outputMode === 'folder' && (
          <Row title="Folder" sub={s.outputFolder}>
            <button
              className="btn ghost press"
              onClick={async () => {
                const f = await easy.chooseFolder()
                if (f) update({ outputFolder: f })
              }}
            >
              Change…
            </button>
          </Row>
        )}
        <Row title="LibreOffice" sub={caps.libreOffice ? 'Found. Word, PowerPoint and Excel to PDF are enabled.' : 'Optional. Install it to enable Office ↔ PDF.'}>
          <span className="tag">{caps.libreOffice ? 'Ready' : 'Not installed'}</span>
        </Row>
      </div>

      <h3 className="group-title">Share targets</h3>
      <div className="group share-grid">
        {SHARE_TARGETS.map((t) => {
          const on = enabled.has(t.id)
          return (
            <button
              key={t.id}
              className={`share-item press ${on ? 'on' : ''}`}
              aria-pressed={on}
              onClick={() => {
                const next = new Set(enabled)
                if (on) next.delete(t.id)
                else next.add(t.id)
                update({ enabledShare: SHARE_TARGETS.map((x) => x.id).filter((id) => next.has(id)) })
              }}
            >
              <Icon name={t.icon} size={17} />
              <span>{t.label}</span>
              <i className="tick">
                <Icon name="check" size={12} />
              </i>
            </button>
          )
        })}
      </div>

      <h3 className="group-title">System</h3>
      <div className="group">
        <Row title="Start with Windows" sub="Runs quietly in the tray so the dock is always ready">
          <Toggle label="Start with Windows" on={s.launchAtLogin} onChange={(v) => update({ launchAtLogin: v })} />
        </Row>
      </div>
    </section>
  )
}
