import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Category } from '@shared/catalog'
import { detect, type Detected } from './detect'
import type { Ctx, ItemResult } from './types'
import { uniquePath, walk } from './util'
import { convertImage } from './converters/image'
import { convertMedia } from './converters/media'
import { convertDocument } from './converters/document'
import { combineToPdf, convertPdf } from './converters/pdf'
import { convertData } from './converters/data'
import { extract, pack, repack } from './converters/archive'
import { convertWithLibreOffice } from './converters/office'
import { audioTool, dataTool, folderTool, imageTool, pdfTool, shrinkAudio, shrinkImage, shrinkVideo, videoTool } from './converters/tools'
import { organize } from './converters/organize'

export async function convertOne(item: Detected, fmt: string, ctx: Ctx): Promise<string[]> {
  switch (item.category) {
    case 'image':
      return convertImage(item.path, fmt, ctx)
    case 'video':
    case 'audio':
      return convertMedia(item.path, fmt, ctx)
    case 'pdf':
      return convertPdf(item.path, fmt, ctx)
    case 'document':
      return convertDocument(item.path, fmt, ctx)
    case 'slides':
      return convertWithLibreOffice(item.path, fmt, ctx)
    case 'data':
      return convertData(item.path, fmt, ctx)
    default:
      throw new Error(`Don't know how to convert ${path.basename(item.path)}`)
  }
}

/** Human title for history / notifications. */
export function describe(optionId: string, paths: string[]): string {
  const what = paths.length === 1 ? path.basename(paths[0]) : `${paths.length} items`
  const [kind, a, b] = optionId.split(':')
  if (kind === 'to') return `${what} → ${a.toUpperCase()}`
  if (kind === 'combine') return `${what} → one PDF`
  if (kind === 'pack' || (kind === 'arc' && a !== 'extract')) return `${what} → ${a.toUpperCase()}`
  if (kind === 'arc') return `Extract ${what}`
  if (kind === 'batch') return `${what}: all ${a}s → ${b.toUpperCase()}`
  if (kind === 'shrink') return `${what} → smaller`
  if (kind === 'org') return ['duplicate', 'date', 'folder'].includes(a) ? `${what}: ${{ duplicate: 'duplicate', date: 'date prefix', folder: 'into folder' }[a]}` : `${what} → ${a[0].toUpperCase()}${a.slice(1)}`
  const pretty: Record<string, string> = { 'rotate-right': 'rotate right', 'rotate-left': 'rotate left', fit1080: 'fit 1080p', bw: 'black & white', thumb: 'thumbnail', fast: '2× speed', trim: 'trim silence', dupes: 'find duplicates', flat: 'flatten', list: 'list contents', dedupe: 'unique rows' }
  return `${what}: ${pretty[a] ?? a}`
}

async function each(items: Detected[], ctx: Ctx, fn: (it: Detected, sub: Ctx) => Promise<string[]>): Promise<ItemResult[]> {
  const results: ItemResult[] = []
  for (let i = 0; i < items.length; i++) {
    if (ctx.signal?.aborted) throw new Error('Cancelled')
    const sub: Ctx = { ...ctx, progress: (p) => ctx.progress(p < 0 ? -1 : (i + p) / items.length) }
    try {
      results.push({ input: items[i].path, outputs: await fn(items[i], sub) })
    } catch (e) {
      results.push({ input: items[i].path, outputs: [], error: (e as Error).message })
    }
    ctx.progress((i + 1) / items.length)
  }
  return results
}

/** Convert every file of `cat` inside `folder` into a mirrored "<folder> (fmt)" tree. */
async function batchFolder(folder: string, cat: Category, fmt: string, ctx: Ctx): Promise<ItemResult[]> {
  const files = (await detect(await walk(folder))).filter((d) => d.category === cat)
  if (!files.length) throw new Error(`No ${cat} files inside ${path.basename(folder)}`)
  const root = await uniquePath(ctx.outDir ?? path.dirname(folder), `${path.basename(folder)} (${fmt})`, '')
  const res = await each(files, ctx, async (it, sub) => {
    const outDir = path.join(root, path.relative(folder, path.dirname(it.path)))
    await fs.mkdir(outDir, { recursive: true })
    return convertOne(it, fmt, { ...sub, outDir })
  })
  const failed = res.filter((r) => r.error)
  return [{ input: folder, outputs: [root], error: failed.length ? `${failed.length} of ${res.length} files failed: ${failed[0].error}` : undefined }]
}

export async function runOption(optionId: string, paths: string[], ctx: Ctx): Promise<ItemResult[]> {
  const items = await detect(paths)
  const [kind, a, b] = optionId.split(':')
  switch (kind) {
    case 'to':
      return each(items, ctx, (it, sub) => convertOne(it, a, sub))
    case 'combine':
      return [{ input: paths[0], outputs: await combineToPdf(paths, ctx) }]
    case 'pack':
      return [{ input: paths[0], outputs: await pack(paths, a as 'zip' | '7z', ctx) }]
    case 'arc':
      return each(items, ctx, (it, sub) => (a === 'extract' ? extract(it.path, sub) : repack(it.path, a as 'zip' | '7z', sub)))
    case 'batch': {
      const out: ItemResult[] = []
      for (const it of items.filter((i) => i.category === 'folder')) out.push(...(await batchFolder(it.path, a as Category, b, ctx)))
      return out
    }
    case 'shrink':
      return each(items, ctx, (it, sub) => (a === 'image' ? shrinkImage(it.path, sub) : a === 'video' ? shrinkVideo(it.path, sub) : shrinkAudio(it.path, sub)))
    case 'img':
      return each(items, ctx, (it, sub) => imageTool(it.path, a, sub))
    case 'vid':
      return each(items, ctx, (it, sub) => videoTool(it.path, a, sub))
    case 'aud':
      return each(items, ctx, (it, sub) => audioTool(it.path, a, sub))
    case 'pdf':
      return each(items, ctx, (it, sub) => pdfTool(it.path, a, sub))
    case 'data':
      return each(items, ctx, (it, sub) => dataTool(it.path, a, sub))
    case 'dir':
      return each(items, ctx, (it, sub) => folderTool(it.path, a, sub))
    case 'org':
      return [{ input: paths[0], outputs: await organize(paths, a, ctx) }]
  }
  throw new Error(`Unknown operation ${optionId}`)
}
