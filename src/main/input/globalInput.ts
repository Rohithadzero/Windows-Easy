// System-wide input via a low-level hook (uiohook).
// Rolling the scroll wheel while a file is being dragged opens the wheel;
// further notches move the selection. No keyboard shortcut involved.
import { EventEmitter } from 'node:events'
import { EventType, uIOhook, UiohookKey, WheelDirection, type UiohookKeyboardEvent, type UiohookMouseEvent, type UiohookWheelEvent } from 'uiohook-napi'
import { shellDragActive } from './win32'

type State = 'idle' | 'pressed' | 'dragging'
const DRAG_THRESHOLD = 6 // physical px
/** libuiohook's EVENT_MOUSE_DRAGGED (missing from uiohook-napi's EventType enum) */
const MOUSE_DRAGGED = 10

export interface GlobalInputEvents {
  trigger: []
  tick: [delta: number]
  release: []
  escape: []
}

export class GlobalInput extends EventEmitter<GlobalInputEvents> {
  private state: State = 'idle'
  private down = { x: 0, y: 0 }
  private started = false
  private quietUntil = 0
  /** set by the wheel controller */
  wheelOpen = false

  /** Ignore scroll-to-open for a moment (e.g. right after the wheel closed). */
  quiet(ms: number) {
    this.quietUntil = Date.now() + ms
  }

  start() {
    if (this.started) return
    this.started = true
    uIOhook.on('mousedown', this.onDown)
    // While a button is held, libuiohook reports EVENT_MOUSE_DRAGGED, which the
    // JS wrapper never re-emits as 'mousemove'. Listen to the raw stream instead.
    uIOhook.on('input', this.onInput)
    uIOhook.on('mouseup', this.onUp)
    uIOhook.on('keydown', this.onKey)
    uIOhook.on('wheel', this.onWheel)
    uIOhook.start()
  }

  stop() {
    if (!this.started) return
    this.started = false
    uIOhook.removeAllListeners()
    uIOhook.stop()
  }

  private onDown = (e: UiohookMouseEvent) => {
    if (e.button !== 1) return
    this.state = 'pressed'
    this.down = { x: e.x, y: e.y }
  }

  private onInput = (e: { type: number }) => {
    if (e.type === EventType.EVENT_MOUSE_MOVED || e.type === MOUSE_DRAGGED) this.onMove(e as UiohookMouseEvent)
  }

  private onMove = (e: UiohookMouseEvent) => {
    if (this.state !== 'pressed') return
    if (Math.abs(e.x - this.down.x) + Math.abs(e.y - this.down.y) >= DRAG_THRESHOLD) this.state = 'dragging'
  }

  private onUp = (e: UiohookMouseEvent) => {
    if (e.button !== 1) return
    const wasHeld = this.state !== 'idle'
    this.state = 'idle'
    if (wasHeld && this.wheelOpen) this.emit('release')
  }

  private onKey = (e: UiohookKeyboardEvent) => {
    if (e.keycode === UiohookKey.Escape && this.wheelOpen) this.emit('escape')
  }

  private onWheel = (e: UiohookWheelEvent) => {
    // 'pressed' too: the shell drag image check below is the real gate
    if (this.state === 'idle' || e.direction !== WheelDirection.VERTICAL) return
    const r = Math.sign(e.rotation)
    if (!r) return
    if (this.wheelOpen) return void this.emit('tick', r)
    // first notch during a real file drag opens the wheel (and doesn't move it)
    if (Date.now() < this.quietUntil) return
    if (shellDragActive()) this.emit('trigger')
  }
}
