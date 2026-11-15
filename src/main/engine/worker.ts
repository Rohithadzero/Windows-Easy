// Runs inside an Electron utilityProcess so heavy conversions never stall the UI.
import { runOption } from './run'
import type { Host, PdfRequest } from './types'

export type ToWorker =
  | { type: 'run'; jobId: string; optionId: string; paths: string[]; outDir: string | null; places: Record<string, string> }
  | { type: 'cancel'; jobId: string }
  | { type: 'pdfResult'; reqId: number; data?: Uint8Array; error?: string }

export type FromWorker =
  | { type: 'progress'; jobId: string; p: number }
  | { type: 'done'; jobId: string; results: { input: string; outputs: string[]; error?: string }[] }
  | { type: 'error'; jobId: string; error: string }
  | { type: 'pdf'; reqId: number; req: PdfRequest }

const port = (process as unknown as { parentPort: Electron.ParentPort }).parentPort
const send = (m: FromWorker) => port.postMessage(m)

let nextReq = 1
const pending = new Map<number, { resolve: (b: Buffer) => void; reject: (e: Error) => void }>()
const host: Host = {
  htmlToPdf(req) {
    const reqId = nextReq++
    return new Promise((resolve, reject) => {
      pending.set(reqId, { resolve, reject })
      send({ type: 'pdf', reqId, req })
    })
  }
}

const jobs = new Map<string, AbortController>()

port.on('message', async (e: Electron.MessageEvent) => {
  const msg = e.data as ToWorker
  if (msg.type === 'pdfResult') {
    const p = pending.get(msg.reqId)
    pending.delete(msg.reqId)
    if (msg.error || !msg.data) p?.reject(new Error(msg.error ?? 'PDF rendering failed'))
    else p?.resolve(Buffer.from(msg.data))
    return
  }
  if (msg.type === 'cancel') {
    jobs.get(msg.jobId)?.abort()
    return
  }
  if (msg.type === 'run') {
    const ac = new AbortController()
    jobs.set(msg.jobId, ac)
    let last = 0
    try {
      const results = await runOption(msg.optionId, msg.paths, {
        host,
        outDir: msg.outDir,
        places: msg.places,
        signal: ac.signal,
        progress: (p) => {
          const now = Date.now()
          if (now - last > 120 || p >= 1) {
            last = now
            send({ type: 'progress', jobId: msg.jobId, p })
          }
        }
      })
      send({ type: 'done', jobId: msg.jobId, results })
    } catch (err) {
      send({ type: 'error', jobId: msg.jobId, error: (err as Error).message })
    } finally {
      jobs.delete(msg.jobId)
    }
  }
})
