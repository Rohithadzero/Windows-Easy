import { app, Notification, shell, utilityProcess, type UtilityProcess } from 'electron'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import type { JobUpdate } from '@shared/ipc'
import type { FromWorker, ToWorker } from './engine/worker'
import { describe } from './engine/describe'
import { htmlToPdf } from './pdfRender'
import { getSettings } from './settings'

const places = (): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const k of ['desktop', 'documents', 'downloads', 'pictures', 'videos', 'music'] as const) {
    try {
      out[k] = app.getPath(k)
    } catch {
      /* not available on this profile */
    }
  }
  return out
}

class JobManager extends EventEmitter {
  private worker: UtilityProcess | null = null
  /** the converter process exits after this long with nothing to do (it's re-created on demand) */
  private idleTimer: NodeJS.Timeout | null = null
  readonly jobs = new Map<string, JobUpdate>()
  private seq = 0

  private ensureWorker(): UtilityProcess {
    if (this.worker) return this.worker
    const w = utilityProcess.fork(path.join(__dirname, 'engineWorker.js'), [], { serviceName: 'Windows Easy converter', stdio: 'pipe' })
    w.stdout?.on('data', (d) => process.stdout.write(`[engine] ${d}`))
    w.stderr?.on('data', (d) => process.stderr.write(`[engine] ${d}`))
    w.on('message', (m: FromWorker) => this.onMessage(m))
    w.on('exit', (code) => {
      this.worker = null
      for (const j of this.jobs.values())
        if (j.state === 'running') this.update(j.id, { state: 'error', error: `Converter stopped unexpectedly (${code})`, finishedAt: Date.now() })
    })
    this.worker = w
    return w
  }

  private post(m: ToWorker) {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    this.ensureWorker().postMessage(m)
  }

  private exitWhenIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if ([...this.jobs.values()].some((j) => j.state === 'running')) return
      this.worker?.kill()
      this.worker = null
    }, 30000)
  }

  private async onMessage(m: FromWorker) {
    if (m.type === 'pdf') {
      try {
        const data = await htmlToPdf(m.req)
        this.post({ type: 'pdfResult', reqId: m.reqId, data: new Uint8Array(data) })
      } catch (e) {
        this.post({ type: 'pdfResult', reqId: m.reqId, error: (e as Error).message })
      }
      return
    }
    if (m.type === 'progress') return this.update(m.jobId, { progress: m.p })
    if (m.type === 'error') return this.finish(m.jobId, [], m.error)
    if (m.type === 'done') {
      const outputs = m.results.flatMap((r) => r.outputs)
      const errors = m.results.filter((r) => r.error)
      const err = errors.length ? errors.map((e) => `${path.basename(e.input)}: ${e.error}`).join('\n') : undefined
      this.finish(m.jobId, outputs, err)
    }
  }

  private update(id: string, patch: Partial<JobUpdate>) {
    const j = this.jobs.get(id)
    if (!j) return
    Object.assign(j, patch)
    this.emit('job', { ...j })
  }

  private finish(id: string, outputs: string[], error?: string) {
    const ok = outputs.length > 0
    this.update(id, { state: ok ? 'done' : 'error', outputs, error, progress: 1, finishedAt: Date.now() })
    if (![...this.jobs.values()].some((j) => j.state === 'running')) this.exitWhenIdle()
    const j = this.jobs.get(id)!
    // automated tests never pop toasts on the desktop
    if (process.env.WINEASY_TEST || !Notification.isSupported()) return
    const n = new Notification({
      title: ok ? (error ? 'Converted with some errors' : 'Converted ✓') : 'Conversion failed',
      body: ok ? `${j.title}\n${outputs.map((o) => path.basename(o)).slice(0, 3).join(', ')}${error ? `\n${error.slice(0, 120)}` : ''}` : (error ?? '').slice(0, 200),
      silent: true,
      icon: path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources'), 'icon.png')
    })
    if (ok) n.on('click', () => shell.showItemInFolder(outputs[0]))
    n.show()
  }

  start(optionId: string, paths: string[]): string {
    const id = `job-${Date.now()}-${++this.seq}`
    const s = getSettings()
    const job: JobUpdate = {
      id,
      title: describe(optionId, paths),
      inputs: paths,
      state: 'running',
      progress: 0,
      outputs: [],
      startedAt: Date.now()
    }
    this.jobs.set(id, job)
    this.emit('job', { ...job })
    this.post({ type: 'run', jobId: id, optionId, paths, outDir: s.outputMode === 'folder' && s.outputFolder ? s.outputFolder : null, places: places() })
    // keep the history bounded
    if (this.jobs.size > 200) this.jobs.delete(this.jobs.keys().next().value!)
    return id
  }

  cancel(id: string) {
    this.post({ type: 'cancel', jobId: id })
  }

  list(): JobUpdate[] {
    return [...this.jobs.values()].reverse()
  }

  dispose() {
    this.worker?.kill()
  }
}

export const jobs = new JobManager()
