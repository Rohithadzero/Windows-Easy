import { BrowserWindow, desktopCapturer, ipcMain, screen } from 'electron'
import type { Groups, WheelOption } from '@shared/catalog'
import type { WheelCommit, WheelOpenPayload } from '@shared/ipc'
import { baseWebPrefs, loadPage, lockNavigation } from './common'
import { nudgeCursor } from '../input/win32'

export const WHEEL_SIZE = 560

interface Deps {
  caps(): WheelOpenPayload['caps']
  shareOptions(): WheelOption[]
  reduced(): boolean
  onCommit(c: WheelCommit, reopen: (groups: Groups, what: string, paths: string[]) => void): void
  setOpen(open: boolean): void
}

/** The radial wheel: one preloaded transparent window that pops up at the cursor. */
export class WheelController {
  private win: BrowserWindow | null = null
  private ready: Promise<void> = Promise.resolve()
  private open = false
  private interaction: 'drag' | 'click' = 'drag'
  private releaseTimer: NodeJS.Timeout | null = null
  private leaveTimer: NodeJS.Timeout | null = null
  private hideTimer: NodeJS.Timeout | null = null
  private committed = false

  constructor(private deps: Deps) {
    ipcMain.on('wheel:commit', (_e, c: WheelCommit) => this.commit(c))
    ipcMain.on('wheel:cancel', () => this.close())
    ipcMain.on('wheel:left', (_e, left: boolean) => this.left(left))
  }

  get isOpen() {
    return this.open
  }

  create() {
    const win = new BrowserWindow({
      width: WHEEL_SIZE,
      height: WHEEL_SIZE,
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
    // keep the wheel itself out of the desktop snapshot used for the glass refraction
    win.setContentProtection(true)
    lockNavigation(win)
    this.ready = loadPage(win, 'wheel').then(() => {})
    win.on('closed', () => (this.win = null))
    this.win = win
  }

  private ensure() {
    if (!this.win || this.win.isDestroyed()) this.create()
    return this.win!
  }

  private place(at?: { x: number; y: number }) {
    const win = this.ensure()
    const c = at ?? screen.getCursorScreenPoint()
    const wa = screen.getDisplayNearestPoint(c).workArea
    const half = WHEEL_SIZE / 2
    const x = Math.round(Math.min(Math.max(c.x - half, wa.x - half / 2), wa.x + wa.width - half * 1.5))
    const y = Math.round(Math.min(Math.max(c.y - half, wa.y - half / 2), wa.y + wa.height - half * 1.5))
    win.setBounds({ x, y, width: WHEEL_SIZE, height: WHEEL_SIZE })
  }

  private payload(extra: Partial<WheelOpenPayload>): WheelOpenPayload {
    return { interaction: 'drag', caps: this.deps.caps(), shareOptions: this.deps.shareOptions(), reduced: this.deps.reduced(), ...extra }
  }

  /** Drag mode: a file is mid-drag; releasing it on the wheel drops it in. */
  async openDrag() {
    await this.show(this.payload({ interaction: 'drag' }))
    // make OLE notice the window under the (possibly motionless) cursor
    setTimeout(nudgeCursor, 40)
  }

  /** Click mode: the files are already known (Send To menu, tray, wrong guess after drop). */
  async openClick(paths: string[], groups: Groups, what: string, at?: { x: number; y: number }) {
    await this.show(this.payload({ interaction: 'click', groups, what, paths }), at)
  }

  private async show(payload: WheelOpenPayload, at?: { x: number; y: number }) {
    const win = this.ensure()
    await this.ready
    for (const t of [this.hideTimer, this.releaseTimer, this.leaveTimer]) if (t) clearTimeout(t)
    this.committed = false
    this.interaction = payload.interaction
    this.place(at)
    win.webContents.send('wheel:open', payload)
    if (payload.interaction === 'drag') win.showInactive()
    else {
      win.show()
      win.focus()
    }
    this.setOpen(true)
    this.captureBackdrop().catch(() => {})
  }

  private setOpen(v: boolean) {
    this.open = v
    this.deps.setOpen(v)
  }

  /** Desktop pixels behind the wheel → glass refraction texture. */
  private async captureBackdrop() {
    const win = this.win
    if (!win) return
    const b = win.getBounds()
    const display = screen.getDisplayMatching(b)
    const sf = display.scaleFactor
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: Math.round(display.size.width * sf), height: Math.round(display.size.height * sf) }
    })
    const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
    if (!src || !this.open) return
    const img = src.thumbnail.crop({
      x: Math.round((b.x - display.bounds.x) * sf),
      y: Math.round((b.y - display.bounds.y) * sf),
      width: Math.round(b.width * sf),
      height: Math.round(b.height * sf)
    })
    if (img.isEmpty()) return
    win.webContents.send('wheel:backdrop', `data:image/jpeg;base64,${img.toJPEG(82).toString('base64')}`)
  }

  tick(delta: number) {
    if (this.open && this.interaction === 'drag') this.win?.webContents.send('wheel:tick', delta)
  }

  /** The drag moved off the wheel: close unless it comes back quickly. Scroll again to reopen. */
  private left(isOut: boolean) {
    if (this.leaveTimer) clearTimeout(this.leaveTimer)
    this.leaveTimer = null
    if (isOut && this.open && this.interaction === 'drag') this.leaveTimer = setTimeout(() => this.close(), 420)
  }

  /** Mouse released somewhere. If it wasn't on the wheel no drop arrives → close. */
  released() {
    if (!this.open || this.interaction !== 'drag') return
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = setTimeout(() => {
      if (!this.committed) this.close()
    }, 650)
  }

  private commit(c: WheelCommit) {
    this.committed = true
    let at: { x: number; y: number } | undefined
    if (this.win) {
      const b = this.win.getBounds()
      at = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    }
    this.close()
    if (!c.paths.length) return
    this.deps.onCommit(c, (groups, what, paths) => {
      // our guess from the drag was wrong → show the real choices where the wheel was
      setTimeout(() => this.openClick(paths, groups, what, at), 240)
    })
  }

  close() {
    if (!this.open) return
    this.setOpen(false)
    for (const t of [this.releaseTimer, this.leaveTimer]) if (t) clearTimeout(t)
    this.win?.webContents.send('wheel:close')
    // let the exit animation play
    this.hideTimer = setTimeout(() => this.win?.hide(), 220)
  }
}
