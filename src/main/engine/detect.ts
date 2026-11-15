import { promises as fs } from 'node:fs'
import { categoryFromExt, type ItemInfo } from '@shared/catalog'
import { extOf } from './util'

export interface Detected extends ItemInfo {
  path: string
}

/** Magic-byte sniffing for files with a missing / wrong extension. */
const MAGIC: [number[], string][] = [
  [[0xff, 0xd8, 0xff], 'jpg'],
  [[0x89, 0x50, 0x4e, 0x47], 'png'],
  [[0x47, 0x49, 0x46, 0x38], 'gif'],
  [[0x42, 0x4d], 'bmp'],
  [[0x25, 0x50, 0x44, 0x46], 'pdf'],
  [[0x50, 0x4b, 0x03, 0x04], 'zip'],
  [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], '7z'],
  [[0x52, 0x61, 0x72, 0x21], 'rar'],
  [[0x1f, 0x8b], 'gz'],
  [[0x49, 0x44, 0x33], 'mp3'],
  [[0x66, 0x4c, 0x61, 0x43], 'flac'],
  [[0x4f, 0x67, 0x67, 0x53], 'ogg'],
  [[0x1a, 0x45, 0xdf, 0xa3], 'mkv']
]

async function sniff(p: string): Promise<string> {
  let fh
  try {
    fh = await fs.open(p, 'r')
    const buf = Buffer.alloc(16)
    await fh.read(buf, 0, 16, 0)
    for (const [sig, ext] of MAGIC) if (sig.every((b, i) => buf[i] === b)) return ext
    if (buf.toString('latin1', 0, 4) === 'RIFF') {
      const t = buf.toString('latin1', 8, 12)
      if (t === 'WEBP') return 'webp'
      if (t === 'WAVE') return 'wav'
      if (t === 'AVI ') return 'avi'
    }
    if (buf.toString('latin1', 4, 8) === 'ftyp') {
      const brand = buf.toString('latin1', 8, 12)
      if (brand.startsWith('heic') || brand.startsWith('heix') || brand.startsWith('mif1')) return 'heic'
      if (brand.startsWith('avif')) return 'avif'
      if (brand.startsWith('M4A')) return 'm4a'
      if (brand.startsWith('qt')) return 'mov'
      return 'mp4'
    }
  } catch {
    /* unreadable */
  } finally {
    await fh?.close()
  }
  return ''
}

export async function detect(paths: string[]): Promise<Detected[]> {
  return Promise.all(
    paths.map(async (p): Promise<Detected> => {
      try {
        const st = await fs.stat(p)
        if (st.isDirectory()) return { path: p, ext: '', category: 'folder' }
      } catch {
        return { path: p, ext: extOf(p), category: 'other' }
      }
      let ext = extOf(p)
      let category = categoryFromExt(ext)
      if (category === 'other') {
        const sniffed = await sniff(p)
        if (sniffed) {
          ext = sniffed
          category = categoryFromExt(sniffed)
        }
      }
      return { path: p, ext, category }
    })
  )
}
