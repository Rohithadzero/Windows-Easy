import { screen, utilityProcess, type Rectangle, type UtilityProcess } from 'electron'
import path from 'node:path'
import type { CaptureReply, CaptureRequest } from './worker'

/**
 * Screen snapshots for the dock's frosted glass, taken in a separate utility
 * process (see worker.ts) so the main process, and with it the drag hook, never
 * stalls.
 */
export class BackdropCapture {
  private worker: UtilityProcess | null = null
  private nextId = 1
  private pending = new Map<number, (url: string | null) => void>()

  private ensure() {
    if (this.worker) return this.worker
    const w = utilityProcess.fork(path.join(__dirname, 'captureWorker.js'), [], { serviceName: 'Windows Easy capture' })
    w.on('message', (m: CaptureReply) => {
      const done = this.pending.get(m.id)
      this.pending.delete(m.id)
      done?.(m.dataUrl ?? null)
    })
    w.on('exit', () => {
      this.worker = null
      for (const done of this.pending.values()) done(null)
      this.pending.clear()
    })
    this.worker = w
    return w
  }

  /** Start the worker ahead of time so the first snapshot doesn't wait for it. */
  warm() {
    if (process.platform === 'win32') this.ensure()
  }

  /** A rectangle of the screen (DIPs) as a JPEG data URL; null if it fails or takes too long. */
  grab(rect: Rectangle): Promise<string | null> {
    if (process.platform !== 'win32') return Promise.resolve(null)
    const px = screen.dipToScreenRect(null, rect)
    const id = this.nextId++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve(null)
      }, 2000)
      this.pending.set(id, (url) => {
        clearTimeout(timer)
        resolve(url)
      })
      this.ensure().postMessage({ id, x: px.x, y: px.y, width: px.width, height: px.height } satisfies CaptureRequest)
    })
  }

  dispose() {
    this.worker?.kill()
    this.worker = null
  }
}
