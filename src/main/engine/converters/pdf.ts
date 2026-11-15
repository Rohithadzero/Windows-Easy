import { promises as fs } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { PDFDocument } from 'pdf-lib'
import { baseOf, extOf, uniquePath } from '../util'
import type { Ctx } from '../types'
import { imagesToPdf } from './image'
import { convertWithLibreOffice } from './office'

const req = createRequire(__filename)
const pdfjsRoot = () => path.dirname(req.resolve('pdfjs-dist/package.json')).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
let pdfjsP: Promise<PdfJs> | null = null
function pdfjs(): Promise<PdfJs> {
  pdfjsP ??= import(pathToFileURL(path.join(pdfjsRoot(), 'legacy', 'build', 'pdf.mjs')).href) as Promise<PdfJs>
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

export async function pdfToImages(input: string, fmt: 'png' | 'jpg', ctx: Ctx): Promise<string[]> {
  const { createCanvas } = await import('@napi-rs/canvas')
  const doc = await openPdf(input)
  const dir = ctx.outDir ?? path.dirname(input)
  const name = baseOf(input)
  const outDir = doc.numPages > 1 ? await uniquePath(dir, `${name} (pages)`, '') : dir
  if (doc.numPages > 1) await fs.mkdir(outDir, { recursive: true })
  const outputs: string[] = []
  const pad = String(doc.numPages).length
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const viewport = page.getViewport({ scale: 2 }) // ≈144 dpi
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: context as never, canvas: canvas as never, viewport }).promise
    const png = await canvas.encode('png')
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

export async function pdfToText(input: string, ctx: Ctx): Promise<string[]> {
  const doc = await openPdf(input)
  const parts: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const tc = await page.getTextContent()
    let s = ''
    for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) {
      if (it.str === undefined) continue
      s += it.str + (it.hasEOL ? '\n' : '')
    }
    parts.push(s.trim())
    ctx.progress(i / doc.numPages)
  }
  await doc.close()
  const out = await uniquePath(ctx.outDir ?? path.dirname(input), baseOf(input), 'txt')
  await fs.writeFile(out, parts.join('\n\n\f\n\n'))
  return [out]
}

export async function convertPdf(input: string, fmt: string, ctx: Ctx): Promise<string[]> {
  if (fmt === 'png' || fmt === 'jpg' || fmt === 'jpeg') return pdfToImages(input, fmt === 'png' ? 'png' : 'jpg', ctx)
  if (fmt === 'txt') return pdfToText(input, ctx)
  if (fmt === 'docx') return convertWithLibreOffice(input, 'docx:"MS Word 2007 XML"', ctx, { infilter: 'writer_pdf_import' })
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
  const { createCanvas } = await import('@napi-rs/canvas')
  const doc = await openPdf(input)
  try {
    const page = await doc.getPage(Math.min(Math.max(1, pageNo), doc.numPages))
    const viewport = page.getViewport({ scale })
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: context as never, canvas: canvas as never, viewport }).promise
    return Buffer.from(await canvas.encode('png'))
  } finally {
    await doc.close()
  }
}
