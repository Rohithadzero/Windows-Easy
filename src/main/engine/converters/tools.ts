// The "Tools" and "Compress → Smaller" operations: quick edits that keep the
// file's format and write a new file beside it, e.g. "photo (rotated).jpg".
import { createHash } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import path from 'node:path'
import sharp, { type Sharp } from 'sharp'
import { PDFDocument, degrees } from 'pdf-lib'
import * as XLSX from 'xlsx'
import * as yaml from 'js-yaml'
import { XMLBuilder, XMLParser } from 'fast-xml-parser'
import { baseOf, extOf, uniquePath, walk } from '../util'
import type { Ctx } from '../types'
import { encode, openImage } from './image'
import { RECIPES, runFfmpeg } from './media'
import { renderPdfPage } from './pdf'

const outPath = (input: string, ctx: Ctx, suffix: string, ext: string) => uniquePath(ctx.outDir ?? path.dirname(input), `${baseOf(input)} (${suffix})`, ext)

// ------------------------------------------------------------------ images

/** Formats we can write back; everything else is saved as PNG (or JPG for photos). */
function imageOutExt(src: string): string {
  if (['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'tif', 'tiff', 'bmp', 'ico'].includes(src)) return src
  if (src === 'heic' || src === 'heif' || src === 'jfif') return 'jpg'
  return 'png'
}

/** EXIF orientation applied and baked in, so further rotate() calls are exact. */
async function upright(input: string): Promise<Sharp> {
  return sharp(await (await openImage(input)).png().toBuffer())
}

const IMAGE_TOOLS: Record<string, [string, (img: Sharp, w: number, h: number) => Sharp]> = {
  'rotate-right': ['rotated', (i) => i.rotate(90)],
  'rotate-left': ['rotated', (i) => i.rotate(270)],
  mirror: ['mirrored', (i) => i.flop()],
  half: ['half', (i, w) => i.resize(Math.max(1, Math.round(w / 2)))],
  fit1080: ['1080p', (i) => i.resize(1920, 1080, { fit: 'inside', withoutEnlargement: true })],
  square: ['square', (i, w, h) => i.resize(Math.min(w, h), Math.min(w, h), { fit: 'cover', position: 'centre' })],
  bw: ['black & white', (i) => i.grayscale()],
  // sharp never copies metadata unless asked: re-encoding drops GPS, camera, etc.
  clean: ['clean', (i) => i]
}

export async function imageTool(input: string, op: string, ctx: Ctx): Promise<string[]> {
  const tool = IMAGE_TOOLS[op]
  if (!tool) throw new Error(`Unknown image tool ${op}`)
  const base = await upright(input)
  const { width = 1, height = 1 } = await base.metadata()
  const ext = imageOutExt(extOf(input))
  const out = await outPath(input, ctx, tool[0], ext)
  await fs.writeFile(out, await encode(tool[1](base, width, height), ext))
  return [out]
}

export async function shrinkImage(input: string, ctx: Ctx): Promise<string[]> {
  const src = extOf(input)
  const img = (await upright(input)).resize(2560, 2560, { fit: 'inside', withoutEnlargement: true })
  let ext = src
  let buf: Buffer
  if (src === 'jpg' || src === 'jpeg') buf = await img.flatten({ background: '#fff' }).jpeg({ quality: 72, mozjpeg: true }).toBuffer()
  else if (src === 'png') buf = await img.png({ palette: true, quality: 80, compressionLevel: 9, effort: 8 }).toBuffer()
  else if (src === 'webp') buf = await img.webp({ quality: 70, effort: 5 }).toBuffer()
  else if (src === 'avif') buf = await img.avif({ quality: 45, effort: 5 }).toBuffer()
  else {
    ext = 'jpg' // tiff, bmp, heic, gif, … → a compact JPG
    buf = await img.flatten({ background: '#fff' }).jpeg({ quality: 75, mozjpeg: true }).toBuffer()
  }
  const out = await outPath(input, ctx, 'small', ext)
  await fs.writeFile(out, buf)
  return [out]
}

// ------------------------------------------------------------------ video / audio

const VIDEO_KEEP = new Set(['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'])
const EVEN = 'scale=trunc(iw/2)*2:trunc(ih/2)*2'

function videoCodec(ext: string): string[] {
  if (ext === 'webm') return ['-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-c:a', 'libopus', '-b:a', '128k']
  if (ext === 'avi') return ['-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'libmp3lame', '-q:a', '3']
  const h264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k']
  return ext === 'mp4' || ext === 'mov' || ext === 'm4v' ? [...h264, '-movflags', '+faststart'] : h264
}

export async function videoTool(input: string, op: string, ctx: Ctx): Promise<string[]> {
  const src = extOf(input)
  const ext = VIDEO_KEEP.has(src) ? src : 'mp4'
  if (op === 'thumb') {
    const out = await outPath(input, ctx, 'thumbnail', 'jpg')
    // ffmpeg's thumbnail filter picks the most representative of the first frames
    await runFfmpeg(input, out, ['-vf', 'thumbnail=90', '-frames:v', '1', '-q:v', '2', '-update', '1'], ctx)
    return [out]
  }
  if (op === 'mute') {
    const out = await outPath(input, ctx, 'muted', ext)
    try {
      await runFfmpeg(input, out, ['-map', '0:v', '-c:v', 'copy', '-an'], ctx)
    } catch {
      await runFfmpeg(input, out, ['-map', '0:v', ...videoCodec(ext), '-an', '-vf', EVEN], ctx)
    }
    return [out]
  }
  const map = ['-map', '0:v:0', '-map', '0:a?']
  const ops: Record<string, [string, string[], number?]> = {
    'rotate-right': ['rotated', ['-vf', `transpose=1,${EVEN}`]],
    'rotate-left': ['rotated', ['-vf', `transpose=2,${EVEN}`]],
    '720p': ['720p', ['-vf', "scale=-2:'min(720,trunc(ih/2)*2)'"]],
    fast: ['2x', ['-vf', `setpts=0.5*PTS,${EVEN}`, '-af', 'atempo=2.0'], 2]
  }
  const t = ops[op]
  if (!t) throw new Error(`Unknown video tool ${op}`)
  const out = await outPath(input, ctx, t[0], ext)
  await runFfmpeg(input, out, [...map, ...t[1], ...videoCodec(ext)], ctx, t[2] ?? 1)
  return [out]
}

export async function shrinkVideo(input: string, ctx: Ctx): Promise<string[]> {
  const out = await outPath(input, ctx, 'small', 'mp4')
  await runFfmpeg(
    input,
    out,
    ['-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-vf', "scale=-2:'min(720,trunc(ih/2)*2)'", '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart'],
    ctx
  )
  return [out]
}

const AUDIO_KEEP = new Set(['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus'])

export async function audioTool(input: string, op: string, ctx: Ctx): Promise<string[]> {
  const src = extOf(input)
  const ext = AUDIO_KEEP.has(src) ? src : 'mp3'
  const trim = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.1'
  const ops: Record<string, [string, string[]]> = {
    normalize: ['normalized', ['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11']],
    louder: ['louder', ['-af', 'volume=6dB']],
    mono: ['mono', ['-ac', '1']],
    trim: ['trimmed', ['-af', `${trim},areverse,${trim},areverse`]]
  }
  const t = ops[op]
  if (!t) throw new Error(`Unknown audio tool ${op}`)
  const out = await outPath(input, ctx, t[0], ext)
  await runFfmpeg(input, out, [...RECIPES[ext], ...t[1]], ctx)
  return [out]
}

export async function shrinkAudio(input: string, ctx: Ctx): Promise<string[]> {
  const out = await outPath(input, ctx, 'small', 'mp3')
  await runFfmpeg(input, out, ['-vn', '-c:a', 'libmp3lame', '-b:a', '96k'], ctx)
  return [out]
}

// ------------------------------------------------------------------ pdf

export async function pdfTool(input: string, op: string, ctx: Ctx): Promise<string[]> {
  if (op === 'cover') {
    const out = await outPath(input, ctx, 'cover', 'png')
    await fs.writeFile(out, await renderPdfPage(input, 1, 2))
    return [out]
  }
  const src = await PDFDocument.load(await fs.readFile(input), { ignoreEncryption: true })
  const n = src.getPageCount()
  if (op === 'split') {
    const dir = await uniquePath(ctx.outDir ?? path.dirname(input), `${baseOf(input)} (pages)`, '')
    await fs.mkdir(dir, { recursive: true })
    const pad = String(n).length
    for (let i = 0; i < n; i++) {
      const doc = await PDFDocument.create()
      const [p] = await doc.copyPages(src, [i])
      doc.addPage(p)
      await fs.writeFile(path.join(dir, `${baseOf(input)}-${String(i + 1).padStart(pad, '0')}.pdf`), await doc.save())
      ctx.progress((i + 1) / n)
    }
    return [dir]
  }
  if (op === 'rotate') {
    for (const p of src.getPages()) p.setRotation(degrees((p.getRotation().angle + 90) % 360))
    const out = await outPath(input, ctx, 'rotated', 'pdf')
    await fs.writeFile(out, await src.save())
    return [out]
  }
  if (op === 'reverse') {
    const doc = await PDFDocument.create()
    const pages = await doc.copyPages(src, src.getPageIndices().reverse())
    pages.forEach((p) => doc.addPage(p))
    const out = await outPath(input, ctx, 'reversed', 'pdf')
    await fs.writeFile(out, await doc.save())
    return [out]
  }
  throw new Error(`Unknown PDF tool ${op}`)
}

// ------------------------------------------------------------------ data

export async function dataTool(input: string, op: string, ctx: Ctx): Promise<string[]> {
  const ext = extOf(input)
  const text = (await fs.readFile(input, 'utf8')).replace(/^﻿/, '')
  let result: string
  let suffix: string
  if (op === 'dedupe') {
    const wb = XLSX.read(text, { type: 'string', FS: ext === 'tsv' ? '\t' : undefined, raw: true })
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' })
    const seen = new Set<string>()
    const unique = rows.filter((r) => {
      const k = JSON.stringify(r)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    result = XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet(unique), { FS: ext === 'tsv' ? '\t' : ',' })
    suffix = 'unique'
  } else if (ext === 'json') {
    const v = JSON.parse(text)
    result = op === 'minify' ? JSON.stringify(v) : JSON.stringify(v, null, 2) + '\n'
    suffix = op === 'minify' ? 'min' : 'pretty'
  } else if (ext === 'yaml' || ext === 'yml') {
    result = yaml.dump(yaml.load(text), { lineWidth: 120, noRefs: true })
    suffix = 'pretty'
  } else if (ext === 'xml') {
    const opts = { ignoreAttributes: false, attributeNamePrefix: '@', preserveOrder: true, commentPropName: '#comment' }
    const tree = new XMLParser(opts).parse(text)
    result = new XMLBuilder({ ...opts, format: true, indentBy: '  ' }).build(tree)
    suffix = 'pretty'
  } else throw new Error(`Can't ${op} .${ext} files`)
  const out = await outPath(input, ctx, suffix, ext)
  await fs.writeFile(out, result)
  return [out]
}

// ------------------------------------------------------------------ folders

const human = (n: number) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`)

async function hashFile(p: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha1')
    createReadStream(p)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject)
  })
}

export async function folderTool(folder: string, op: string, ctx: Ctx): Promise<string[]> {
  const name = path.basename(folder)
  const dir = ctx.outDir ?? path.dirname(folder)
  const files = await walk(folder)
  const sized = await Promise.all(files.map(async (f) => ({ f, size: (await fs.stat(f)).size })))

  if (op === 'list') {
    const total = sized.reduce((a, b) => a + b.size, 0)
    const lines = [`${name}`, `${files.length} files · ${human(total)}`, '']
    for (const { f, size } of sized.sort((a, b) => a.f.localeCompare(b.f))) lines.push(`${path.relative(folder, f).padEnd(60)}  ${human(size).padStart(9)}`)
    const out = await uniquePath(dir, `${name} - contents`, 'txt')
    await fs.writeFile(out, lines.join('\r\n') + '\r\n')
    return [out]
  }
  if (op === 'dupes') {
    const bySize = new Map<number, string[]>()
    for (const { f, size } of sized) if (size > 0) bySize.set(size, [...(bySize.get(size) ?? []), f])
    const candidates = [...bySize.values()].filter((g) => g.length > 1).flat()
    const byHash = new Map<string, string[]>()
    let done = 0
    for (const f of candidates) {
      const h = await hashFile(f)
      byHash.set(h, [...(byHash.get(h) ?? []), f])
      ctx.progress(++done / candidates.length)
    }
    const groups = [...byHash.values()].filter((g) => g.length > 1)
    const wasted = groups.reduce((a, g) => a + (g.length - 1) * sized.find((s) => s.f === g[0])!.size, 0)
    const lines = [`Duplicates in ${name}`, groups.length ? `${groups.length} groups · ${human(wasted)} could be freed` : 'No duplicate files found.', '']
    groups.forEach((g, i) => {
      lines.push(`#${i + 1}`)
      g.forEach((f) => lines.push(`  ${path.relative(folder, f)}`))
      lines.push('')
    })
    const out = await uniquePath(dir, `${name} - duplicates`, 'txt')
    await fs.writeFile(out, lines.join('\r\n'))
    return [out]
  }
  if (op === 'flat') {
    const dest = await uniquePath(dir, `${name} (flat)`, '')
    await fs.mkdir(dest, { recursive: true })
    let done = 0
    for (const f of files) {
      const target = await uniquePath(dest, baseOf(f), extOf(f))
      await fs.copyFile(f, target)
      ctx.progress(++done / files.length)
    }
    return [dest]
  }
  throw new Error(`Unknown folder tool ${op}`)
}
