import { promises as fs } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { PDFDocument } from 'pdf-lib'
import { baseOf, extOf, tempDir, uniquePath } from '../util'
import type { Ctx } from '../types'
import { buildDocx, type DocBlock } from '../docx'
import { ocrImages } from '../ocr'
import { imagesToPdf } from './image'

const req = createRequire(__filename)
const pdfjsRoot = () => path.dirname(req.resolve('pdfjs-dist/package.json')).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
let pdfjsP: Promise<PdfJs> | null = null

/**
 * pdf.js decides once, when it's imported, whether it runs in Node. Inside Electron's
 * utility process (where the engine runs) it sees `process.type === 'utility'`, takes
 * itself for a browser and asks for a Web Worker that doesn't exist ("No
 * GlobalWorkerOptions.workerSrc specified"). Hide the type while it loads so it uses
 * its Node code paths (fs font loading, in-process worker), then put it back.
 */
async function importAsNode<T>(urls: string[]): Promise<T[]> {
  const proc = process as unknown as { type?: string }
  const desc = Object.getOwnPropertyDescriptor(process, 'type')
  let masked = false
  if (proc.type && proc.type !== 'browser') {
    try {
      Object.defineProperty(process, 'type', { value: undefined, configurable: true, writable: true })
      masked = true
    } catch {
      /* read-only: the worker fallback below still applies */
    }
  }
  try {
    return (await Promise.all(urls.map((u) => import(u)))) as T[]
  } finally {
    if (masked) {
      if (desc) Object.defineProperty(process, 'type', desc)
      else delete proc.type
    }
  }
}

function pdfjs(): Promise<PdfJs> {
  pdfjsP ??= (async () => {
    const build = path.join(pdfjsRoot(), 'legacy', 'build')
    const workerUrl = pathToFileURL(path.join(build, 'pdf.worker.mjs')).href
    const [lib, worker] = await importAsNode<PdfJs & Record<string, unknown>>([pathToFileURL(path.join(build, 'pdf.mjs')).href, workerUrl])
    // run the pdf.js worker in-process (no Web Workers here)
    ;(globalThis as Record<string, unknown>).pdfjsWorker = worker
    if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = workerUrl
    return lib
  })()
  pdfjsP.catch(() => (pdfjsP = null))
  return pdfjsP
}

async function openPdf(input: string) {
  const lib = await pdfjs()
  // pdfjs insists on forward slashes + trailing slash, even for Node file paths
  const root = pdfjsRoot().split(path.sep).join('/')
  const data = new Uint8Array(await fs.readFile(input))
  const task = lib.getDocument({
    data,
    standardFontDataUrl: `${root}/standard_fonts/`,
    cMapUrl: `${root}/cmaps/`,
    cMapPacked: true,
    verbosity: 0
  })
  const doc = await task.promise
  return Object.assign(doc, { close: () => task.destroy() })
}

type PdfDoc = Awaited<ReturnType<typeof openPdf>>
type PdfPage = Awaited<ReturnType<PdfDoc['getPage']>>

/**
 * @napi-rs/canvas, resolved from pdf.js's own folder exactly the way pdf.js loads it.
 * A plain import gets bundled as a second copy of the native module, and canvases from
 * one copy break pdf.js running on the other ("reading 'prototype'" while rendering).
 */
const canvasLib = () => createRequire(path.join(pdfjsRoot(), 'package.json'))('@napi-rs/canvas') as typeof import('@napi-rs/canvas')

/** Render one page to PNG (scale 2 ≈ 144 dpi). */
async function renderPage(page: PdfPage, scale = 2): Promise<{ png: Buffer; width: number; height: number }> {
  const { createCanvas } = canvasLib()
  const viewport = page.getViewport({ scale })
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: context as never, canvas: canvas as never, viewport }).promise
  return { png: await canvas.encode('png'), width: canvas.width, height: canvas.height }
}

export async function pdfToImages(input: string, fmt: 'png' | 'jpg', ctx: Ctx): Promise<string[]> {
  const doc = await openPdf(input)
  const dir = ctx.outDir ?? path.dirname(input)
  const name = baseOf(input)
  const outDir = doc.numPages > 1 ? await uniquePath(dir, `${name} (pages)`, '') : dir
  if (doc.numPages > 1) await fs.mkdir(outDir, { recursive: true })
  const outputs: string[] = []
  const pad = String(doc.numPages).length
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const { png } = await renderPage(page)
    const buf = fmt === 'png' ? png : await sharp(png).jpeg({ quality: 90, mozjpeg: true }).toBuffer()
    const file =
      doc.numPages > 1 ? path.join(outDir, `${name}-${String(i).padStart(pad, '0')}.${fmt}`) : await uniquePath(dir, name, fmt)
    await fs.writeFile(file, buf)
    outputs.push(file)
    page.cleanup()
    ctx.progress(i / doc.numPages)
  }
  await doc.close()
  return doc.numPages > 1 ? [outDir] : outputs
}

// ---------------------------------------------------------------- text with layout

interface Line {
  text: string
  /** font size (PDF units) */
  size: number
  /** baseline, PDF units from the bottom of the page */
  y: number
}

interface TextItem {
  str: string
  transform: number[]
  width: number
  height: number
}

/** A page's text as lines in reading order (top to bottom, left to right). */
async function pageLines(page: PdfPage): Promise<Line[]> {
  const tc = await page.getTextContent()
  const items = (tc.items as Partial<TextItem>[])
    .filter((it): it is TextItem => typeof it.str === 'string' && it.str.trim() !== '' && Array.isArray(it.transform))
    .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, size: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10 }))
    .sort((a, b) => b.y - a.y || a.x - b.x)
  const rows: (typeof items)[] = []
  for (const it of items) {
    const row = rows[rows.length - 1]
    if (row && Math.abs(row[0].y - it.y) < Math.max(row[0].size, it.size) * 0.5) row.push(it)
    else rows.push([it])
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x)
    let text = ''
    let end = -Infinity
    for (const it of row) {
      const gap = it.x - end
      if (text && gap > it.size * 0.2 && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' '
      text += it.str
      end = it.x + it.w
    }
    const size = row.reduce((m, it) => Math.max(m, it.size), 0)
    return { text: text.replace(/\s+/g, ' ').trim(), size, y: row[0].y }
  })
}

/** Lines → paragraphs: close, same-sized lines flow together; a bigger gap or size starts a new one. */
function paragraphs(lines: Line[]): Line[] {
  const out: Line[] = []
  for (const l of lines) {
    const prev = out[out.length - 1]
    const sameSize = prev && Math.abs(prev.size - l.size) <= Math.max(prev.size, l.size) * 0.15
    if (prev && sameSize && prev.y - l.y <= l.size * 1.75) {
      // re-join words hyphenated across lines ("conver-" + "sion")
      prev.text = /[a-z]-$/.test(prev.text) && /^[a-z]/.test(l.text) ? prev.text.slice(0, -1) + l.text : `${prev.text} ${l.text}`
      prev.y = l.y
    } else out.push({ ...l })
  }
  return out
}

/** The size most of the text is set in (by characters): headings are bigger than this. */
function bodySize(pages: Line[][]): number {
  const weight = new Map<number, number>()
  for (const l of pages.flat()) {
    const k = Math.round(l.size * 2) / 2
    weight.set(k, (weight.get(k) ?? 0) + l.text.length)
  }
  let best = 10
  let bestW = -1
  for (const [k, w] of weight) if (w > bestW) [best, bestW] = [k, w]
  return best
}

/** Pages without a text layer (scans) are read with Windows' OCR. */
async function ocrPages(doc: PdfDoc, pages: number[], ctx: Ctx): Promise<Map<number, string>> {
  const found = new Map<number, string>()
  if (!pages.length) return found
  const dir = await tempDir('wineasy-pdfocr-')
  try {
    const files: string[] = []
    for (const n of pages) {
      const page = await doc.getPage(n)
      // OCR reads small print better from a sharper render
      const { png } = await renderPage(page, 3)
      const f = path.join(dir, `page-${n}.png`)
      await fs.writeFile(f, png)
      files.push(f)
      page.cleanup()
    }
    const texts = await ocrImages(files, ctx.signal)
    pages.forEach((n, i) => texts[i] && found.set(n, texts[i]))
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
  return found
}

const hasText = (lines: Line[]) => lines.some((l) => /[\p{L}\p{N}]/u.test(l.text))

export async function pdfToText(input: string, ctx: Ctx): Promise<string[]> {
  const doc = await openPdf(input)
  const pages: Line[][] = []
  for (let i = 1; i <= doc.numPages; i++) {
    pages.push(await pageLines(await doc.getPage(i)))
    ctx.progress((i / doc.numPages) * 0.6)
  }
  const scanned = pages.flatMap((p, i) => (hasText(p) ? [] : [i + 1]))
  const ocr = await ocrPages(doc, scanned, ctx)
  await doc.close()
  const parts = pages.map((p, i) => ocr.get(i + 1) ?? paragraphs(p).map((l) => l.text).join('\n\n'))
  if (!parts.some((t) => t.trim())) throw new Error('No text found: the PDF has no text layer and Windows OCR found nothing to read')
  const out = await uniquePath(ctx.outDir ?? path.dirname(input), baseOf(input), 'txt')
  await fs.writeFile(out, parts.join('\n\n\f\n\n'))
  ctx.progress(1)
  return [out]
}

/**
 * PDF → editable Word document, without LibreOffice: the text is rebuilt into
 * paragraphs and headings (bigger type), one Word page per PDF page. Scanned pages
 * are OCR'd; a page with no readable text at all goes in as a picture.
 */
export async function pdfToDocx(input: string, ctx: Ctx): Promise<string[]> {
  const doc = await openPdf(input)
  const pages: Line[][] = []
  for (let i = 1; i <= doc.numPages; i++) {
    pages.push(await pageLines(await doc.getPage(i)))
    ctx.progress((i / doc.numPages) * 0.5)
  }
  const scanned = pages.flatMap((p, i) => (hasText(p) ? [] : [i + 1]))
  const ocr = await ocrPages(doc, scanned, ctx)
  ctx.progress(0.8)
  const body = bodySize(pages.filter(hasText))
  const blocks: DocBlock[] = []
  for (let i = 0; i < pages.length; i++) {
    if (i > 0) blocks.push({ kind: 'pagebreak' })
    const n = i + 1
    if (hasText(pages[i])) {
      for (const para of paragraphs(pages[i])) {
        const style = para.size >= body * 1.35 ? 'Heading1' : para.size >= body * 1.12 && para.text.length < 140 ? 'Heading2' : undefined
        blocks.push({ kind: 'p', text: para.text, style })
      }
    } else if (ocr.has(n)) {
      for (const para of ocr.get(n)!.split(/\n{2,}/)) blocks.push({ kind: 'p', text: para.trim() })
    } else {
      const page = await doc.getPage(n)
      const { png, width, height } = await renderPage(page, 1.5)
      blocks.push({ kind: 'image', png, width, height })
      page.cleanup()
    }
  }
  await doc.close()
  const out = await uniquePath(ctx.outDir ?? path.dirname(input), baseOf(input), 'docx')
  await fs.writeFile(out, buildDocx(blocks, baseOf(input)))
  ctx.progress(1)
  return [out]
}

export async function convertPdf(input: string, fmt: string, ctx: Ctx): Promise<string[]> {
  if (fmt === 'png' || fmt === 'jpg' || fmt === 'jpeg') return pdfToImages(input, fmt === 'png' ? 'png' : 'jpg', ctx)
  if (fmt === 'txt') return pdfToText(input, ctx)
  if (fmt === 'docx') return pdfToDocx(input, ctx)
  throw new Error(`Can't convert PDF to .${fmt}`)
}

/** Merge PDFs and images (in the given order) into one PDF. */
export async function combineToPdf(inputs: string[], ctx: Ctx): Promise<string[]> {
  const doc = await PDFDocument.create()
  let n = 0
  for (const input of inputs) {
    if (extOf(input) === 'pdf') {
      const src = await PDFDocument.load(await fs.readFile(input), { ignoreEncryption: true })
      const pages = await doc.copyPages(src, src.getPageIndices())
      pages.forEach((p) => doc.addPage(p))
    } else {
      await imagesToPdf([input], doc)
    }
    ctx.progress(++n / inputs.length)
  }
  const first = inputs[0]
  const name = inputs.length > 1 ? `${baseOf(first)} (combined)` : baseOf(first)
  const out = await uniquePath(ctx.outDir ?? path.dirname(first), name, 'pdf')
  await fs.writeFile(out, await doc.save())
  return [out]
}

/** Render one page (1-based) to PNG bytes. */
export async function renderPdfPage(input: string, pageNo = 1, scale = 2): Promise<Buffer> {
  const doc = await openPdf(input)
  try {
    const page = await doc.getPage(Math.min(Math.max(1, pageNo), doc.numPages))
    return Buffer.from((await renderPage(page, scale)).png)
  } finally {
    await doc.close()
  }
}
