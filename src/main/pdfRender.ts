import { BrowserWindow, app } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { PdfRequest } from './engine/types'

/** Print HTML (or a local .html file) to PDF with Chromium — no external tools. */
export async function htmlToPdf(req: PdfRequest): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { javascript: false, sandbox: true, offscreen: false }
  })
  let tmp: string | null = null
  try {
    if (req.file) await win.loadFile(req.file)
    else {
      tmp = path.join(app.getPath('temp'), `wineasy-${Date.now()}-${Math.random().toString(36).slice(2)}.html`)
      await fs.writeFile(tmp, req.html ?? '')
      await win.loadFile(tmp)
    }
    return await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', preferCSSPageSize: true })
  } finally {
    win.destroy()
    if (tmp) fs.rm(tmp, { force: true }).catch(() => {})
  }
}
