// Watches for a file, folder or link being dragged anywhere in Windows, and where
// it goes, so the dock can peek and slide in.
//
// No low-level mouse hook: Windows skips such hooks in bursts and silently removes
// them after a timeout (measured here: 0.3–1.3 s gaps), which made the dock "sometimes"
// do nothing. And no WinEvent hook either: its callbacks re-enter JavaScript from
// inside Chromium's nested message loops and stalled the app (measured: screenshots
// hung). Instead, plain checks we control:
//   • every 60 ms: is a mouse button held and a shell drag image showing? (two
//     microsecond Win32 calls; can't be skipped, removed or re-entered)
//   • during a drag only: cursor + button state read every 16 ms.
import { EventEmitter } from 'node:events'
import { escapeDown, mouseButtonDown, shellDragActive } from './win32'
import { diag } from '../diag'

/** position updates during a drag (ms) */
const TICK_MS = 16
/** how often to look for a drag starting (ms) */
const POLL_MS = 60
/** a button reading "up" this long ends the drag (debounce) */
const RELEASE_MS = 40

export interface GlobalInputEvents {
  /** a file/folder/link drag (shell drag image) just started */
  filedrag: []
  /** ~60 Hz while the drag lasts; read the cursor from `screen` */
  dragmove: []
  /** the button was let go (dropped somewhere, or cancelled) */
  release: []
  /** Esc pressed during a drag while the dock is open */
  escape: []
}

export class GlobalInput extends EventEmitter<GlobalInputEvents> {
  private started = false
  private poll: NodeJS.Timeout | null = null
  private tick: NodeJS.Timeout | null = null
  private dragging = false
  private escWasDown = false
  private upSince = 0
  /** a drag image was already showing while no button was held (left behind by some app) */
  private staleImage = false
  /** set by the dock controller */
  dockOpen = false
  /** drags seen since start (diagnostics / tests) */
  drags = 0
  /** how the last drag was noticed: 'poll' or 'test' */
  lastVia = ''
  /** tests only: pretend a mouse button is held */
  assumeButtonHeld = false
  /** tests only: where the "cursor" is during a simulated drag (the real one is the user's) */
  testCursor: { x: number; y: number } | null = null

  start() {
    if (this.started) return
    this.started = true
    this.poll = setInterval(() => this.look(), POLL_MS)
    diag('drag watcher started')
  }

  stop() {
    if (!this.started) return
    this.started = false
    for (const t of [this.poll, this.tick]) if (t) clearInterval(t)
    this.poll = this.tick = null
    this.dragging = false
  }

  /** Is a drag starting? Cheapest test first: no button held → nothing to look for. */
  private look() {
    if (this.dragging) return
    const held = this.held()
    if (!held && !this.staleImage) return
    const visible = shellDragActive()
    if (!visible) return void (this.staleImage = false)
    // only a drag image that appeared while the button is down counts: one an app left
    // behind must not turn every click-and-hold into a "drag"
    if (!held) return void (this.staleImage = true)
    if (!this.staleImage) this.begin('poll')
  }

  get isDragging() {
    return this.dragging
  }

  private held() {
    return this.assumeButtonHeld || mouseButtonDown()
  }

  private begin(via: string) {
    if (this.dragging) return
    // a drag image lingering right after a drop isn't a new drag: a button must be held
    if (!this.held()) return
    this.dragging = true
    this.drags++
    this.lastVia = via
    this.upSince = 0
    this.escWasDown = escapeDown()
    diag(`drag seen (${via})`)
    this.emit('filedrag')
    this.emit('dragmove')
    this.tick = setInterval(() => this.step(), TICK_MS)
  }

  private step() {
    if (!this.held()) {
      this.upSince ||= Date.now()
      if (Date.now() - this.upSince >= RELEASE_MS) this.end()
      return
    }
    this.upSince = 0
    const esc = escapeDown()
    if (esc && !this.escWasDown && this.dockOpen) this.emit('escape')
    this.escWasDown = esc
    this.emit('dragmove')
  }

  private end() {
    if (this.tick) clearInterval(this.tick)
    this.tick = null
    this.dragging = false
    this.emit('release')
  }

  /** Tests only: as if Windows had just shown a drag image. */
  __simulateDragImage() {
    this.begin('test')
  }
}
