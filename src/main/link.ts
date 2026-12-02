// What the dock can do with a link dragged from a browser: save the page as PDF,
// download what it points to, drop a shortcut, share it, copy it, QR it.
// Runs in the main process (PDF printing needs a hidden Chromium window).
import { app, BrowserWindow, clipboard, ClipboardItem, net, session, shell } from 'electron'
import { promises as fs, createWriteStream } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { cleanLink, hostOf, isWebLink, type LinkInfo } from '@shared/catalog'
import { uniquePath } from './engine/util'
import type { ShareUi } from './share'

/** A name Windows accepts: no reserved characters, not too long. */
function safeName(s: string, fallback: string) {
  const n = s
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
  return n || fallback
}

const nameFor = (link: LinkInfo) => safeName(link.title || hostOf(link.url), 'link')

const EXT_BY_TYPE: Record<string, string> = {
  'text/html': 'html',
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'application/zip': 'zip',
  'application/json': 'json',
  'text/plain': 'txt',
  'text/csv': 'csv'
}

/** Its own throwaway session: no permissions, no downloads, nothing shared with the app. */
let pdfSession: Electron.Session | null = null
function lockedSession() {
  if (pdfSession) return pdfSession
  const ses = session.fromPartition('wineasy-link-pdf')
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  ses.on('will-download', (e) => e.preventDefault())
  return (pdfSession = ses)
}

/** Print a web page to PDF in a hidden, locked-down window. */
async function pageToPdf(url: string): Promise<Buffer> {
  const ses = lockedSession()
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, spellcheck: false }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, to) => {
    if (!isWebLink(to)) e.preventDefault()
  })
  try {
    await Promise.race([
      win.loadURL(url),
      new Promise((_, reject) => setTimeout(() => reject(new Error('The page took too long to load')), 30000))
    ])
    // give late content (fonts, lazy images) a moment
    await new Promise((r) => setTimeout(r, 1200))
    return await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
  } finally {
    win.destroy()
  }
}

/** Download what the link points to; the file name comes from the server or the URL. */
async function download(url: string, dir: string, fallback: string): Promise<string> {
  const res = await net.fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`The server said ${res.status} ${res.statusText}`.trim())
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const cd = res.headers.get('content-disposition') ?? ''
  const fromHeader = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] ?? /filename="?([^";]+)"?/i.exec(cd)?.[1]
  const raw = fromHeader ? decodeURIComponent(fromHeader) : decodeURIComponent(new URL(res.url || url).pathname.split('/').filter(Boolean).pop() ?? '')
  let ext = path.extname(raw).slice(1).toLowerCase()
  if (!ext || type === 'text/html') ext = EXT_BY_TYPE[type] ?? (ext || 'bin')
  const out = await uniquePath(dir, safeName(path.basename(raw, path.extname(raw)), fallback), ext)
  await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream), createWriteStream(out))
  return out
}

/** A classic Windows Internet Shortcut (.url): double-click opens the link. */
async function shortcut(link: LinkInfo, dir: string): Promise<string> {
  const out = await uniquePath(dir, nameFor(link), 'url')
  await fs.writeFile(out, `[InternetShortcut]\r\nURL=${link.url}\r\n`)
  return out
}

const human = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`)

export async function runLink(optionId: string, link: LinkInfo, ui: ShareUi, outDir: string) {
  const url = link.url
  if (!isWebLink(url)) throw new Error('Only web links (http/https) can be used')
  const title = link.title || hostOf(url)
  switch (optionId) {
    case 'lcopy:url':
      await clipboard.writeText(url)
      return ui.toast('Link copied', url)
    case 'lcopy:clean': {
      const clean = cleanLink(url)
      await clipboard.writeText(clean)
      return ui.toast('Clean link copied', clean)
    }
    case 'lcopy:md':
      await clipboard.writeText(`[${(link.title || hostOf(url)).replace(/[[\]]/g, '')}](${url})`)
      return ui.toast('Markdown link copied', title)
    case 'lcopy:title':
      await clipboard.writeText(link.title ?? '')
      return ui.toast('Title copied', link.title ?? '')
    case 'lopen:browser':
      return void (await shell.openExternal(url))
    case 'lshare:phone':
      return ui.showQr({ url, name: title, expires: 0 })
    case 'lshare:whatsapp':
      return void (await shell.openExternal(`https://wa.me/?text=${encodeURIComponent(url)}`))
    case 'lshare:telegram':
      return void (await shell.openExternal(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(link.title ?? '')}`))
    case 'lshare:email':
      return void (await shell.openExternal(`mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(url)}`))
    case 'lshare:discord':
      await clipboard.writeText(url)
      await shell.openExternal('discord://').catch(() => {})
      return ui.toast('Link copied', 'Paste it in a Discord chat with Ctrl+V')
    case 'ltool:qr': {
      const QR = await import('qrcode')
      const out = await uniquePath(outDir, `${nameFor(link)} (QR)`, 'png')
      await QR.toFile(out, url, { width: 900, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#ffffff' } })
      const png = await fs.readFile(out)
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
      return ui.toast('QR code copied', `Also saved as ${path.basename(out)}`)
    }
    case 'lorg:desktop':
    case 'lorg:documents': {
      const out = await shortcut(link, app.getPath(optionId === 'lorg:desktop' ? 'desktop' : 'documents'))
      return ui.toast('Shortcut saved', path.basename(out))
    }
    case 'lorg:download': {
      ui.toast('Downloading…', title)
      const out = await download(url, outDir, nameFor(link))
      shell.showItemInFolder(out)
      return ui.toast('Downloaded', path.basename(out))
    }
    case 'lconv:pdf': {
      ui.toast('Saving page as PDF…', title)
      const pdf = await pageToPdf(url)
      const out = await uniquePath(outDir, nameFor(link), 'pdf')
      await fs.writeFile(out, pdf)
      shell.showItemInFolder(out)
      return ui.toast('Page saved as PDF', path.basename(out))
    }
    case 'linfo:details': {
      let detail = hostOf(url)
      try {
        const res = await net.fetch(url, { method: 'HEAD', redirect: 'follow' })
        const type = (res.headers.get('content-type') ?? '').split(';')[0]
        const size = Number(res.headers.get('content-length'))
        detail = [hostOf(res.url || url), type, size > 0 ? human(size) : '', res.ok ? '' : `HTTP ${res.status}`].filter(Boolean).join(' · ')
      } catch {
        detail += ' · not reachable right now'
      }
      return ui.toast(title, detail)
    }
    default:
      throw new Error(`Unknown link option ${optionId}`)
  }
}
