import { app, BrowserWindow, ipcMain, screen, type Display, type Rectangle } from 'electron'
import { hostOf, linkGroups, type Group, type Groups, type LinkInfo } from '@shared/catalog'
import { DOCK_DEPTH, panelDepth, type DockCommit, type DockEdge, type DockOpenPayload } from '@shared/ipc'
import { baseWebPrefs, loadPage, lockNavigation } from './common'
import { disableTransitions, nudgeCursor, trimWorkingSet } from '../input/win32'
import { BackdropCapture } from '../capture'
import { diag } from '../diag'

/** A dragged file this close to the edge (DIPs) slides the dock in: early, as it approaches. */
const TRIGGER = 96
/** After the dock hides, the drag has to back off this far before it can slide in again. */
const REARM = 200
/** Automated tests drive the dock with synthetic input only: the real mouse never reaches it. */
const REAL_MOUSE = !process.env.WINEASY_TEST

/** Matches the slide-out animation in dock.css. */
const HIDE_AFTER = 340
/** Matches the double peek in dock.css (.peek). */
const PEEK_MS = 1250
/**
 * Unused this long, the dock window and its snapshot process are torn down so the
 * tray app idles small; the next file drag rebuilds them before it reaches the edge.
 */
const IDLE_TEARDOWN = Number(process.env.WINEASY_IDLE_MS) || 20000

interface Deps {
  edge(): DockEdge
  reduced(): boolean
  /** real options for dropped files */
  resolve(paths: string[]): Promise<{ groups: Groups; what: string }>
  onCommit(c: DockCommit): void
  setOpen(open: boolean): void
}

/** How far the point is from the dock's edge of this display's work area (negative = past it). */
function edgeDistance(p: { x: number; y: number }, wa: Rectangle, edge: DockEdge) {
  if (edge === 'right') return wa.x + wa.width - 1 - p.x
  if (edge === 'left') return p.x - wa.x
  return p.y - wa.y
}

/** True when no other monitor continues past this display's edge (so it's a real screen edge). */
function isOuterEdge(d: Display, edge: DockEdge) {
  const b = d.bounds
  const probe =
    edge === 'right' ? { x: b.x + b.width + 2, y: b.y + b.height / 2 } : edge === 'left' ? { x: b.x - 2, y: b.y + b.height / 2 } : { x: b.x + b.width / 2, y: b.y - 2 }
  return !screen.getAllDisplays().some((o) => o.id !== d.id && probe.x >= o.bounds.x && probe.x < o.bounds.x + o.bounds.width && probe.y >= o.bounds.y && probe.y < o.bounds.y + o.bounds.height)
}

/**
 * The edge dock: hidden until a dragged file nears the chosen screen edge, then
 * it slides in. Drop the file on it and it stays open to pick an option.
 * One preloaded transparent window, anchored to the edge.
 */
export class DockController {
  private win: BrowserWindow | null = null
  private ready: Promise<void> = Promise.resolve()
  private open = false
  private mode: DockOpenPayload['mode'] = 'drag'
  private edge: DockEdge = 'right'
  private display: Display | null = null
  private armed = true
  private committed = false
  private releaseTimer: NodeJS.Timeout | null = null
  private leaveTimer: NodeJS.Timeout | null = null
  private hideTimer: NodeJS.Timeout | null = null
  private peekTimer: NodeJS.Timeout | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private peeking = false
  /** desktop snapshot for this opening (taken when the drag started, if possible) */
  private shot: { at: number; key: string; url: Promise<string | null> } | null = null
  private capture = new BackdropCapture()

  constructor(private deps: Deps) {
    ipcMain.on('dock:commit', (_e, c: DockCommit) => this.commit(c))
    ipcMain.on('dock:cancel', () => this.close())
    ipcMain.on('dock:left', (_e, left: boolean) => this.left(left))
  }

  get isOpen() {
    return this.open
  }

  create() {
    const win = new BrowserWindow({
      width: DOCK_DEPTH,
      height: 600,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      thickFrame: false,
      roundedCorners: false,
      webPreferences: { ...baseWebPrefs(), backgroundThrottling: false }
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    // keep the dock itself out of the desktop snapshot used for the frosted glass
    win.setContentProtection(true)
    disableTransitions(win.getNativeWindowHandle())
    lockNavigation(win)
    // a page that failed to load or crashed is thrown away; the next drag builds a fresh one
    this.ready = loadPage(win, 'dock').then(
      () => {},
      (e) => {
        diag(`dock page failed to load: ${(e as Error).message}`)
        if (!win.isDestroyed()) win.destroy()
      }
    )
    win.webContents.on('render-process-gone', (_e, d) => {
      diag(`dock renderer gone: ${d.reason}`)
      if (!win.isDestroyed()) win.destroy()
      if (this.win === win) this.reset()
    })
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })
    this.win = win
  }

  /** Forget any half-finished state (window gone underneath us). */
  private reset() {
    for (const t of [this.hideTimer, this.releaseTimer, this.leaveTimer, this.peekTimer]) if (t) clearTimeout(t)
    this.hideTimer = this.releaseTimer = this.leaveTimer = this.peekTimer = null
    this.peeking = false
    if (this.open) this.setOpen(false)
    this.win = null
  }

  /** The dock window, loaded and alive; rebuilt once if it died while loading. */
  private async live(): Promise<BrowserWindow | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const win = this.ensure()
      await this.ready
      if (!win.isDestroyed() && this.win === win) return win
    }
    diag('dock window could not be built')
    return null
  }

  dispose() {
    this.capture.dispose()
  }

  /** A file drag started: make sure the dock window exists (it's torn down when idle). */
  warm() {
    this.cancelTeardown()
    this.ensure()
  }

  private cancelTeardown() {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  /** Idle for a while: drop the dock window + snapshot process, give the memory back. */
  private scheduleTeardown() {
    this.cancelTeardown()
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.open || this.peeking) return
      this.win?.destroy()
      this.win = null
      this.shot = null
      this.capture.dispose()
      // let the renderer go away, then hand the main and network processes' idle pages back
      setTimeout(() => {
        if (this.open || this.peeking || this.win) return
        // not the main process: it runs the 60 ms drag check and must react the instant a
        // drag starts; paged-out code there would make the dock late
        for (const m of app.getAppMetrics()) if (m.type === 'Utility') trimWorkingSet(m.pid)
      }, 1500)
    }, IDLE_TEARDOWN)
  }

  /**
   * A file drag started: a slim bar peeks out of the dock's edge twice, so you know
   * where to take it. The window is click-through meanwhile, so drops elsewhere near
   * the edge are never caught.
   */
  async peek() {
    if (this.open || this.peeking) return
    this.peeking = true
    this.cancelTeardown()
    const edge = this.deps.edge()
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const win = await this.live()
    if (this.open || !this.peeking) return
    if (!win) {
      // never leave the flag stuck: it would block every later peek and the idle teardown
      this.peeking = false
      return
    }
    this.edge = edge
    win.setIgnoreMouseEvents(true)
    win.setBounds(this.bounds(display, edge))
    win.webContents.send('dock:peek', { edge, reduced: this.deps.reduced() })
    win.showInactive()
    if (this.peekTimer) clearTimeout(this.peekTimer)
    this.peekTimer = setTimeout(() => this.endPeek(), PEEK_MS)
  }

  private endPeek() {
    if (this.peekTimer) clearTimeout(this.peekTimer)
    this.peekTimer = null
    if (!this.peeking) return
    this.peeking = false
    if (this.open || !this.win) return
    this.win.hide()
    this.win.setIgnoreMouseEvents(!REAL_MOUSE)
    this.scheduleTeardown()
  }

  private ensure() {
    if (!this.win || this.win.isDestroyed()) this.create()
    return this.win!
  }

  /**
   * Full length of the edge, deep enough for the options panel, flush with the work
   * area (beside a taskbar on that edge). The size never changes between drag and
   * choose, so dropping a file never resizes (and flickers) the window. While a file
   * is still being dragged, the renderer treats the part beyond the strip as "away".
   */
  private bounds(display: Display, edge = this.edge): Rectangle {
    const depth = DOCK_DEPTH + panelDepth(edge)
    const wa = display.workArea
    if (edge === 'right') return { x: wa.x + wa.width - depth, y: wa.y, width: depth, height: wa.height }
    if (edge === 'left') return { x: wa.x, y: wa.y, width: depth, height: wa.height }
    return { x: wa.x, y: wa.y, width: wa.width, height: depth }
  }

  /** Snapshot of exactly where the dock will appear (off the main thread, see capture/). */
  private snapshot(display: Display, edge: DockEdge) {
    this.shot = { at: Date.now(), key: `${display.id}:${edge}`, url: this.capture.grab(this.bounds(display, edge)) }
    return this.shot
  }

  /** A new file drag started: it may open the dock again. */
  rearm() {
    if (!this.open) this.armed = true
  }

  /**
   * A file drag just started: snapshot the desktop now, in the background, so the
   * glass is already frosted on the dock's first frame.
   */
  prepare() {
    if (this.open || (this.shot && Date.now() - this.shot.at < 1500)) return
    this.snapshot(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), this.deps.edge())
  }

  /** Called as the file drag moves: slide in once it's near the edge. */
  checkEdge(p: { x: number; y: number }) {
    // self-heal: "open" but the window is gone or hidden (not mid slide-out) → start over
    if (this.open && (!this.win || this.win.isDestroyed() || (!this.win.isVisible() && !this.hideTimer))) {
      diag('dock marked open but not on screen: resetting')
      this.reset()
      this.armed = true
    }
    const edge = this.deps.edge()
    const d = screen.getDisplayNearestPoint(p)
    const dist = edgeDistance(p, d.workArea, edge)
    if (dist > REARM) this.armed = true
    if (this.open || !this.armed || dist > TRIGGER || !isOuterEdge(d, edge)) return
    this.armed = false
    void this.openDrag(d)
  }

  /** Drag mode: a file is on its way; dropping it on the dock hands it over. */
  async openDrag(display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())) {
    this.edge = this.deps.edge()
    diag(`edge reached (${this.edge}): opening dock`)
    await this.show({ mode: 'drag', edge: this.edge, reduced: this.deps.reduced() }, display)
    // make OLE notice the window under the cursor even if the hand is still
    nudgeCursor()
    setTimeout(nudgeCursor, 90)
  }

  /** Choose mode: the files (or a link) are known (dropped on the dock, tray, Send To, right-click menu). */
  async openChoose(paths: string[], groups: Groups, what: string, group?: Group, link?: LinkInfo) {
    const inPlace = this.open && !!this.display
    if (!inPlace) this.edge = this.deps.edge()
    const display = inPlace ? this.display! : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    await this.show({ mode: 'choose', edge: this.edge, groups, what, paths, group, link, inPlace, reduced: this.deps.reduced() }, display)
  }

  private async show(payload: DockOpenPayload, display: Display) {
    this.cancelTeardown()
    const win = await this.live()
    if (!win) return
    // a peek in progress becomes the dock (it slides in from where the bar was)
    if (this.peekTimer) clearTimeout(this.peekTimer)
    this.peekTimer = null
    this.peeking = false
    win.setIgnoreMouseEvents(!REAL_MOUSE)
    for (const t of [this.hideTimer, this.releaseTimer, this.leaveTimer]) if (t) clearTimeout(t)
    this.hideTimer = this.releaseTimer = this.leaveTimer = null
    this.committed = false
    this.mode = payload.mode
    this.display = display
    if (!payload.inPlace) {
      win.setBounds(this.bounds(display))
      // the snapshot from the drag start if it's of this spot, else a fresh one (the
      // dock is excluded from capture, so it never sees itself); the glass frosts in when it lands
      const fresh = this.shot && this.shot.key === `${display.id}:${this.edge}` && Date.now() - this.shot.at < 10000
      const shot = fresh ? this.shot! : this.snapshot(display, this.edge)
      void shot.url.then((url) => {
        if (url && this.open && this.win === win) win.webContents.send('dock:backdrop', url)
      })
    }
    this.setOpen(true)
    win.webContents.send('dock:open', payload)
    if (payload.mode === 'drag') win.showInactive()
    else {
      win.show()
      win.focus()
    }
  }

  private setOpen(v: boolean) {
    this.open = v
    this.deps.setOpen(v)
  }

  /** The drag moved off the dock without dropping: slide away unless it comes right back. */
  private left(isOut: boolean) {
    if (this.leaveTimer) clearTimeout(this.leaveTimer)
    this.leaveTimer = null
    if (isOut && this.open && this.mode === 'drag') this.leaveTimer = setTimeout(() => this.close(), 260)
  }

  /** Mouse released somewhere. If it wasn't on the dock no drop arrives → slide away. */
  released() {
    if (!this.open || this.mode !== 'drag') return
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = setTimeout(() => {
      if (!this.committed && this.mode === 'drag') this.close()
    }, 650)
  }

  /** Global Esc (the dock doesn't have focus while a drag is going on). */
  escape() {
    if (this.mode === 'drag') this.close()
  }

  private commit(c: DockCommit) {
    this.committed = true
    if (!c.optionId) {
      // a link dropped on the dock: its options are known right away
      if (c.link) return void this.openChoose([], linkGroups(c.link), c.link.title || hostOf(c.link.url), c.group, c.link)
      // files dropped on the dock: show their real options in place
      if (!c.paths.length) return this.close()
      this.deps
        .resolve(c.paths)
        .then((r) => (this.open ? this.openChoose(c.paths, r.groups, r.what, c.group) : undefined))
        .catch(() => this.close())
      return
    }
    // let the tile's launch bounce play before the dock slides away
    setTimeout(() => this.close(), this.deps.reduced() ? 0 : 420)
    if (c.paths.length || c.link) this.deps.onCommit(c)
  }

  close() {
    if (!this.open) return
    this.setOpen(false)
    // don't slide right back in while the drag is still at the edge
    this.armed = false
    for (const t of [this.releaseTimer, this.leaveTimer]) if (t) clearTimeout(t)
    this.shot = null
    this.win?.webContents.send('dock:close')
    this.hideTimer = setTimeout(() => this.win?.hide(), HIDE_AFTER)
    this.scheduleTeardown()
  }
}
