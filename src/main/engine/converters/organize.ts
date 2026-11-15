// Organize: move to a standard folder, duplicate, date-prefix, wrap in a folder.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../types'
import { uniquePath } from '../util'

/** Split "photo.final.jpg" → ["photo.final", "jpg"]; folders keep their full name. */
async function nameParts(p: string): Promise<[string, string, boolean]> {
  const isDir = (await fs.stat(p)).isDirectory()
  if (isDir) return [path.basename(p), '', true]
  const ext = path.extname(p)
  return [path.basename(p, ext), ext.slice(1), false]
}

/** Rename, or copy + delete when crossing drives. Never overwrites. */
export async function moveInto(src: string, destDir: string, newBase?: string): Promise<string> {
  const [base, ext] = await nameParts(src)
  await fs.mkdir(destDir, { recursive: true })
  const target = await uniquePath(destDir, newBase ?? base, ext)
  try {
    await fs.rename(src, target)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    await fs.cp(src, target, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
    await fs.rm(src, { recursive: true, force: true })
  }
  return target
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export async function organize(paths: string[], op: string, ctx: Ctx): Promise<string[]> {
  const out: string[] = []
  if (op === 'folder') {
    // one new folder (named after the first item) holding everything
    const [base] = await nameParts(paths[0])
    const dir = await uniquePath(path.dirname(paths[0]), base, '')
    await fs.mkdir(dir)
    for (const p of paths) await moveInto(p, dir)
    return [dir]
  }
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i]
    const dir = path.dirname(p)
    const [base, ext, isDir] = await nameParts(p)
    if (op === 'duplicate') {
      const target = await uniquePath(dir, `${base} copy`, ext)
      await fs.cp(p, target, { recursive: isDir, errorOnExist: true, force: false })
      out.push(target)
    } else if (op === 'date') {
      if (/^\d{4}-\d{2}-\d{2} /.test(base)) out.push(p)
      else out.push(await moveInto(p, dir, `${ymd((await fs.stat(p)).mtime)} ${base}`))
    } else {
      const place = ctx.places?.[op]
      if (!place) throw new Error(`Unknown place: ${op}`)
      if (path.resolve(dir).toLowerCase() === path.resolve(place).toLowerCase()) out.push(p)
      else out.push(await moveInto(p, place))
    }
    ctx.progress((i + 1) / paths.length)
  }
  return out
}
