// Instant actions (Copy, Info, Open): run in the main process, answer with a toast.
import { clipboard, ClipboardItem, shell } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
// sharp (native libvips) and pdf-lib are loaded on first use, not at startup:
// they'd sit in the tray app's memory all day otherwise
const loadSharp = async () => (await import('sharp')).default
const loadPdfLib = () => import('pdf-lib')
import { categoryFromExt } from '@shared/catalog'
import { BIN, extOf, run, walk } from './engine/util'
import { parseDuration } from './engine/converters/media'
import { copyFilesToClipboard, helperExe } from './share'

export interface ActionUi {
  toast(title: string, body: string): void
}

const human = (n: number) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(2)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} bytes`)
const label = (paths: string[]) => (paths.length === 1 ? path.basename(paths[0]) : `${paths.length} items`)

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
  json: 'application/json',
  txt: 'text/plain',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  woff2: 'font/woff2'
}

function hash(p: string, algo: 'sha256' | 'md5'): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash(algo)
    createReadStream(p)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject)
  })
}

/** One line of facts per item: size plus whatever is interesting for its type. */
async function details(p: string): Promise<string> {
  const st = await fs.stat(p)
  const name = path.basename(p)
  if (st.isDirectory()) {
    const files = await walk(p)
    let total = 0
    for (const f of files) total += (await fs.stat(f)).size
    return `${name}: ${files.length} files, ${human(total)}`
  }
  const facts = [human(st.size)]
  const cat = categoryFromExt(extOf(p))
  try {
    if (cat === 'image') {
      const m = await (await loadSharp())(p).metadata()
      if (m.width) facts.push(`${m.width}×${m.height}`)
    } else if (cat === 'video' || cat === 'audio') {
      let err = ''
      await run(BIN.ffmpeg, ['-hide_banner', '-i', p], { onStderr: (d) => (err += d) }).catch(() => {})
      const d = parseDuration(err)
      if (d) facts.push(`${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')} long`)
      const v = /Video: .*?, (\d{2,5})x(\d{2,5})/.exec(err)
      if (v) facts.push(`${v[1]}×${v[2]}`)
    } else if (cat === 'pdf') {
      const { PDFDocument } = await loadPdfLib()
      const doc = await PDFDocument.load(await fs.readFile(p), { ignoreEncryption: true, updateMetadata: false })
      facts.push(`${doc.getPageCount()} pages`)
    } else if ((cat === 'document' || cat === 'data') && st.size < 20 * 1024 * 1024 && !['docx', 'doc', 'odt', 'xlsx', 'xls', 'ods'].includes(extOf(p))) {
      const text = await fs.readFile(p, 'utf8')
      facts.push(`${text.split(/\r?\n/).length} lines`, `${(text.match(/\S+/g) ?? []).length} words`)
    }
  } catch {
    /* best effort */
  }
  facts.push(`modified ${st.mtime.toLocaleDateString()}`)
  return `${name}: ${facts.join(', ')}`
}

function detached(cmd: string, args: string[], cwd?: string) {
  spawn(cmd, args, { detached: true, stdio: 'ignore', cwd, windowsHide: false }).unref()
}

function whichWt(): string | null {
  const p = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps', 'wt.exe')
  return existsSync(p) ? p : null
}

export async function runAction(id: string, paths: string[], ui: ActionUi): Promise<void> {
  const [kind, op] = id.split(':')
  const first = paths[0]
  const what = label(paths)

  if (kind === 'clip') {
    switch (op) {
      case 'file':
        await copyFilesToClipboard(paths)
        return ui.toast('Copied', `${what}. Paste anywhere with Ctrl+V.`)
      case 'path':
        await clipboard.writeText(paths.join('\r\n'))
        return ui.toast('Path copied', paths.join('\n').slice(0, 200))
      case 'name':
        await clipboard.writeText(paths.map((p) => path.basename(p)).join('\r\n'))
        return ui.toast('Name copied', what)
      case 'image': {
        const png = await (await loadSharp())(first).rotate().png().toBuffer()
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
        return ui.toast('Image copied', `${what}. Paste it into a chat or document.`)
      }
      case 'text': {
        const st = await fs.stat(first)
        if (st.size > 5 * 1024 * 1024) throw new Error('File is larger than 5 MB')
        await clipboard.writeText((await fs.readFile(first, 'utf8')).replace(/^\uFEFF/, ''))
        return ui.toast('Text copied', what)
      }
      case 'base64': {
        const st = await fs.stat(first)
        if (st.size > 10 * 1024 * 1024) throw new Error('File is larger than 10 MB')
        const mime = MIME[extOf(first)] ?? 'application/octet-stream'
        await clipboard.writeText(`data:${mime};base64,${(await fs.readFile(first)).toString('base64')}`)
        return ui.toast('Base64 copied', `${what} as a data URI (${human(Math.ceil(st.size * 1.37))})`)
      }
    }
  }

  if (kind === 'info') {
    switch (op) {
      case 'details': {
        const lines = await Promise.all(paths.slice(0, 20).map(details))
        await clipboard.writeText(lines.join('\r\n'))
        return ui.toast(paths.length === 1 ? 'Details' : `Details (${paths.length})`, `${lines.join('\n').slice(0, 240)}\nCopied to clipboard.`)
      }
      case 'sha256':
      case 'md5': {
        const sums = []
        for (const p of paths) sums.push(`${await hash(p, op)}  ${path.basename(p)}`)
        await clipboard.writeText(paths.length === 1 ? sums[0].split('  ')[0] : sums.join('\r\n'))
        return ui.toast(`${op === 'md5' ? 'MD5' : 'SHA-256'} copied`, sums.join('\n').slice(0, 240))
      }
      case 'properties':
        detached(helperExe(), ['props', first])
        return
    }
  }

  if (kind === 'open') {
    const dir = (await fs.stat(first)).isDirectory() ? first : path.dirname(first)
    switch (op) {
      case 'default': {
        const err = await shell.openPath(first)
        if (err) throw new Error(err)
        return
      }
      case 'with':
        detached(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'rundll32.exe'), ['shell32.dll,OpenAs_RunDLL', first])
        return
      case 'reveal':
        shell.showItemInFolder(first)
        return
      case 'terminal': {
        const wt = whichWt()
        if (wt) detached(wt, ['-d', dir])
        else detached('cmd.exe', ['/c', 'start', 'powershell.exe', '-NoExit', '-Command', `Set-Location -LiteralPath '${dir.replace(/'/g, "''")}'`], dir)
        return
      }
      case 'notepad':
        detached('notepad.exe', [first])
        return
      case 'print':
        detached(helperExe(), ['verb', 'print', first])
        return
    }
  }
  throw new Error(`Unknown action ${id}`)
}

