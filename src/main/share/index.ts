import { app, clipboard, shell } from 'electron'
import { existsSync, promises as fs, readFileSync } from 'node:fs'
import path from 'node:path'
import { SHARE_TARGETS, type WheelOption } from '@shared/catalog'
import { run, tempDir, uniquePath } from '../engine/util'
import { pack } from '../engine/converters/archive'
import { shareOnLan } from './lanServer'

export interface ShareUi {
  toast(title: string, body: string): void
  showQr(info: { url: string; name: string; expires: number }): void
}

// ---------------------------------------------------------------- helpers

export function helperExe(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'share-helper.exe')
    : path.join(app.getAppPath(), 'native', 'share-helper', 'share-helper.exe')
}

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`

/** Put real files on the clipboard (CF_HDROP) so Ctrl+V pastes them into any app. */
export async function copyFilesToClipboard(paths: string[]) {
  const script = `Set-Clipboard -LiteralPath @(${paths.map(psQuote).join(',')})`
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')])
}

const cloudCache: Partial<Record<string, string | null>> = {}
function cloudFolder(id: 'onedrive' | 'gdrive' | 'dropbox'): string | null {
  if (id in cloudCache) return cloudCache[id]!
  let found: string | null = null
  if (id === 'onedrive') found = [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].find((p) => p && existsSync(p)) ?? null
  if (id === 'gdrive') {
    const home = app.getPath('home')
    const candidates = [path.join(home, 'Google Drive'), path.join(home, 'My Drive')]
    for (let c = 68; c <= 90; c++) candidates.push(`${String.fromCharCode(c)}:\\My Drive`)
    found = candidates.find((p) => existsSync(p)) ?? null
  }
  if (id === 'dropbox') {
    for (const base of [process.env.APPDATA, process.env.LOCALAPPDATA]) {
      try {
        const info = JSON.parse(readFileSync(path.join(base ?? '', 'Dropbox', 'info.json'), 'utf8'))
        found = info.personal?.path ?? info.business?.path ?? null
        if (found) break
      } catch {
        /* not installed */
      }
    }
  }
  cloudCache[id] = found
  return found
}

const MESSENGERS: Record<string, { protocol: string; web: string; name: string }> = {
  whatsapp: { protocol: 'whatsapp://', web: 'https://web.whatsapp.com/', name: 'WhatsApp' },
  telegram: { protocol: 'tg://', web: 'https://web.telegram.org/', name: 'Telegram' },
  discord: { protocol: 'discord://', web: 'https://discord.com/app', name: 'Discord' }
}

// ---------------------------------------------------------------- options

export function shareOptions(enabled: string[]): WheelOption[] {
  return SHARE_TARGETS.filter((t) => enabled.includes(t.id))
    .filter((t) => {
      const key = t.id.slice(6)
      if (key === 'onedrive' || key === 'gdrive' || key === 'dropbox') return !!cloudFolder(key)
      return true
    })
    .map((t) => {
      const key = t.id.slice(6)
      const m = MESSENGERS[key]
      const installed = m ? !!app.getApplicationNameForProtocol(m.protocol) : true
      return { id: t.id, label: t.label, icon: t.icon, sub: m && !installed ? 'Opens web app · Ctrl+V' : t.sub }
    })
}

// ---------------------------------------------------------------- actions

/** Folders can't be attached/uploaded directly: zip them to temp first. */
async function filesOnly(paths: string[]): Promise<string[]> {
  const out: string[] = []
  for (const p of paths) {
    if ((await fs.stat(p)).isDirectory()) {
      const tmp = await tempDir('wineasy-share-')
      out.push(...(await pack([p], 'zip', { outDir: tmp, progress: () => {}, host: null as never })))
    } else out.push(p)
  }
  return out
}

export async function runShare(id: string, paths: string[], ui: ShareUi): Promise<void> {
  const key = id.replace(/^share:/, '')
  const label = paths.length === 1 ? path.basename(paths[0]) : `${paths.length} items`
  switch (key) {
    case 'sheet': {
      const files = await filesOnly(paths)
      try {
        await run(helperExe(), ['verb', 'Windows.ModernShare', ...files])
      } catch (e) {
        ui.toast('Share sheet unavailable', 'Windows did not open the share panel. The file was copied — paste it anywhere.')
        await copyFilesToClipboard(files)
        throw e
      }
      return
    }
    case 'phone': {
      const files = await filesOnly(paths)
      const { url, expires } = await shareOnLan(files)
      ui.showQr({ url, name: label, expires })
      return
    }
    case 'whatsapp':
    case 'telegram':
    case 'discord': {
      const m = MESSENGERS[key]
      const files = await filesOnly(paths)
      await copyFilesToClipboard(files)
      if (app.getApplicationNameForProtocol(m.protocol)) await shell.openExternal(m.protocol)
      else await shell.openExternal(m.web)
      ui.toast(`${m.name}: press Ctrl+V`, `${label} is on your clipboard — open a chat and paste to send.`)
      return
    }
    case 'email': {
      const files = await filesOnly(paths)
      try {
        await run(helperExe(), ['mail', ...files])
      } catch (e) {
        const code = (e as { code?: number }).code
        if (code === 1) return // user closed the mail window
        // no MAPI client (e.g. new Outlook / webmail): open a blank mail + put files on the clipboard
        await copyFilesToClipboard(files)
        await shell.openExternal(`mailto:?subject=${encodeURIComponent(label)}`)
        ui.toast('Attach with Ctrl+V', `${label} is on your clipboard — paste it into the new email.`)
      }
      return
    }
    case 'bluetooth': {
      const files = await filesOnly(paths)
      const fsquirt = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'fsquirt.exe')
      // fsquirt accepts files on the command line (that's how Explorer's Send To works)
      run(fsquirt, files).catch(() => {})
      return
    }
    case 'onedrive':
    case 'gdrive':
    case 'dropbox': {
      const root = cloudFolder(key)
      if (!root) throw new Error('Cloud folder not found')
      const dest = path.join(root, 'Shared from Windows Easy')
      await fs.mkdir(dest, { recursive: true })
      let last = ''
      for (const p of paths) {
        const target = (await fs.stat(p)).isDirectory()
          ? await uniquePath(dest, path.basename(p), '')
          : await uniquePath(dest, path.basename(p, path.extname(p)), path.extname(p).slice(1))
        await fs.cp(p, target, { recursive: true })
        last = target
      }
      shell.showItemInFolder(last)
      ui.toast('Copied to cloud folder', `${label} will sync automatically. Right-click it there to get a share link.`)
      return
    }
    case 'copy':
      await copyFilesToClipboard(paths)
      ui.toast('Copied', `${label} — paste anywhere with Ctrl+V`)
      return
    case 'path':
      await clipboard.writeText(paths.join('\r\n'))
      ui.toast('Path copied', paths[0])
      return
    case 'reveal':
      shell.showItemInFolder(paths[0])
      return
  }
  throw new Error(`Unknown share target ${id}`)
}
