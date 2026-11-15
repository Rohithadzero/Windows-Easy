import { promises as fs } from 'node:fs'
import path from 'node:path'
import sharp, { type Sharp } from 'sharp'
import { PDFDocument } from 'pdf-lib'
import { decodeBmp, decodeIco, encodeBmp } from './bmp'
import { baseOf, extOf, uniquePath } from '../util'
import type { Ctx } from '../types'
import { convertMedia } from './media'

const ANIMATED_OUT = new Set(['gif', 'webp'])

/** Open any supported image as a sharp pipeline (EXIF-rotated). */
export async function openImage(input: string, animated = false): Promise<Sharp> {
  const ext = extOf(input)
  if (ext === 'bmp') {
    const raw = decodeBmp(await fs.readFile(input))
    return sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } })
  }
  if (ext === 'ico') {
    const r = decodeIco(await fs.readFile(input))
    if (r.png) return sharp(r.png)
    return sharp(r.raw!.data, { raw: { width: r.raw!.width, height: r.raw!.height, channels: 4 } })
  }
  if (ext === 'heic' || ext === 'heif') {
    // libvips' prebuilt libheif only decodes AV1; HEVC (iPhone photos) goes via wasm libheif
    const data = await fs.readFile(input)
    try {
      const { default: heicConvert } = (await import('heic-convert')) as unknown as {
        default: (o: { buffer: Buffer; format: 'PNG' | 'JPEG' }) => Promise<ArrayBuffer>
      }
      return sharp(Buffer.from(await heicConvert({ buffer: data, format: 'PNG' })))
    } catch {
      return sharp(data).rotate() // AV1-based HEIF
    }
  }
  return sharp(input, { animated, limitInputPixels: false }).rotate()
}

/** Encode a pipeline to `fmt` and return bytes. */
export async function encode(img: Sharp, fmt: string): Promise<Buffer> {
  switch (fmt) {
    case 'jpg':
    case 'jpeg':
      return img.flatten({ background: '#ffffff' }).jpeg({ quality: 90, mozjpeg: true }).toBuffer()
    case 'png':
      return img.png({ compressionLevel: 9 }).toBuffer()
    case 'webp':
      return img.webp({ quality: 86, effort: 4 }).toBuffer()
    case 'avif':
      return img.avif({ quality: 60, effort: 4 }).toBuffer()
    case 'gif':
      return img.gif({ effort: 7 }).toBuffer()
    case 'tif':
    case 'tiff':
      return img.tiff({ compression: 'lzw' }).toBuffer()
    case 'bmp': {
      const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      return encodeBmp({ width: info.width, height: info.height, data })
    }
    case 'ico': {
      const { default: pngToIco } = await import('png-to-ico')
      const sizes = [16, 24, 32, 48, 64, 128, 256]
      const meta = await img.metadata()
      const max = Math.max(meta.width ?? 256, meta.height ?? 256)
      const pngs = await Promise.all(
        sizes
          .filter((s) => s <= Math.max(16, max) || s <= 48)
          .map((s) =>
            img
              .clone()
              .resize(s, s, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
              .png()
              .toBuffer()
          )
      )
      return pngToIco(pngs)
    }
    default:
      throw new Error(`Unsupported image format: ${fmt}`)
  }
}

export async function convertImage(input: string, fmt: string, ctx: Ctx): Promise<string[]> {
  const dir = ctx.outDir ?? path.dirname(input)
  const src = extOf(input)
  if (fmt === 'mp4') return convertMedia(input, 'mp4', ctx) // animated gif → video
  if (fmt === 'pdf') {
    const out = await uniquePath(dir, baseOf(input), 'pdf')
    await fs.writeFile(out, await imagesToPdf([input]))
    return [out]
  }
  const animated = ANIMATED_OUT.has(fmt) && (src === 'gif' || src === 'webp')
  const img = await openImage(input, animated)
  ctx.progress(0.4)
  const buf = await encode(img, fmt)
  const out = await uniquePath(dir, baseOf(input), fmt)
  await fs.writeFile(out, buf)
  return [out]
}

/** One page per image, page sized to the image. */
export async function imagesToPdf(inputs: string[], pdf?: PDFDocument): Promise<Uint8Array> {
  const doc = pdf ?? (await PDFDocument.create())
  for (const input of inputs) {
    const ext = extOf(input)
    let embedded
    if (ext === 'jpg' || ext === 'jpeg') embedded = await doc.embedJpg(await fs.readFile(input))
    else if (ext === 'png') embedded = await doc.embedPng(await fs.readFile(input))
    else embedded = await doc.embedPng(await (await openImage(input)).png().toBuffer())
    // 96 dpi pixels → 72 dpi points
    const w = (embedded.width * 72) / 96
    const h = (embedded.height * 72) / 96
    const page = doc.addPage([w, h])
    page.drawImage(embedded, { x: 0, y: 0, width: w, height: h })
  }
  return doc.save()
}
