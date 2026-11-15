import { spawn, type SpawnOptions } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

const req = createRequire(__filename)

/** Packaged apps keep native binaries in app.asar.unpacked. */
const unpacked = (p: string) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')

export const BIN = {
  get ffmpeg(): string {
    return unpacked(req('ffmpeg-static') as string)
  },
  get sevenZip(): string {
    return unpacked((req('7zip-bin') as { path7za: string }).path7za)
  },
  /** Windows 10 1803+ ships bsdtar (libarchive): tar, gz, bz2, xz, rar … */
  tar: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
}

let sofficeCache: string | null | undefined
export function findSoffice(): string | null {
  if (sofficeCache !== undefined) return sofficeCache
  const candidates = [
    process.env.WINEASY_SOFFICE,
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'LibreOffice', 'program', 'soffice.exe'),
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'LibreOffice', 'program', 'soffice.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'LibreOffice', 'program', 'soffice.exe')
  ].filter(Boolean) as string[]
  sofficeCache = candidates.find((c) => existsSync(c)) ?? null
  return sofficeCache
}

export class ProcError extends Error {
  constructor(
    msg: string,
    public code: number | null,
    public stderr: string
  ) {
    super(msg)
  }
}

export interface RunOpts extends SpawnOptions {
  onStdout?: (chunk: string) => void
  onStderr?: (chunk: string) => void
  signal?: AbortSignal
}

/** Spawn a process and resolve with stdout; reject with tail of stderr. */
export function run(cmd: string, args: string[], opts: RunOpts = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, ...opts })
    let out = ''
    let err = ''
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => {
      out += d
      if (out.length > 1e6) out = out.slice(-5e5)
      opts.onStdout?.(d)
    })
    child.stderr?.on('data', (d: string) => {
      err += d
      if (err.length > 2e5) err = err.slice(-1e5)
      opts.onStderr?.(d)
    })
    const onAbort = () => child.kill()
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (e) => reject(e))
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.signal?.aborted) return reject(new Error('Cancelled'))
      if (code === 0) resolve(out)
      else {
        const tail = err.trim().split(/\r?\n/).slice(-4).join('\n')
        reject(new ProcError(`${path.basename(cmd)} failed (${code}): ${tail}`, code, err))
      }
    })
  })
}

export const extOf = (p: string) => path.extname(p).slice(1).toLowerCase()
export const baseOf = (p: string) => path.basename(p, path.extname(p))

/** `dir/name.ext`, or `dir/name (1).ext` … if taken. */
export async function uniquePath(dir: string, name: string, ext: string): Promise<string> {
  const e = ext ? `.${ext}` : ''
  let candidate = path.join(dir, `${name}${e}`)
  for (let i = 1; await exists(candidate); i++) candidate = path.join(dir, `${name} (${i})${e}`)
  return candidate
}

export async function exists(p: string) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export async function tempDir(prefix = 'wineasy-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix))
}

export async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) out.push(...(await walk(p)))
    else if (ent.isFile()) out.push(p)
  }
  return out
}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
