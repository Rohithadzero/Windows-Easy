// Minimal BMP codec (libvips/sharp has no BMP support).

export interface RawImage {
  width: number
  height: number
  /** RGBA, top-down */
  data: Buffer
}

/** Encode RGBA → 24-bit BMP (alpha flattened on white). */
export function encodeBmp(img: RawImage): Buffer {
  const { width: w, height: h, data } = img
  const rowSize = Math.ceil((w * 3) / 4) * 4
  const size = 54 + rowSize * h
  const buf = Buffer.alloc(size)
  buf.write('BM', 0, 'latin1')
  buf.writeUInt32LE(size, 2)
  buf.writeUInt32LE(54, 10)
  buf.writeUInt32LE(40, 14)
  buf.writeInt32LE(w, 18)
  buf.writeInt32LE(h, 22) // positive = bottom-up
  buf.writeUInt16LE(1, 26)
  buf.writeUInt16LE(24, 28)
  buf.writeUInt32LE(rowSize * h, 34)
  buf.writeInt32LE(2835, 38)
  buf.writeInt32LE(2835, 42)
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4
    let o = 54 + y * rowSize
    for (let x = 0; x < w; x++) {
      const i = src + x * 4
      const a = data[i + 3] / 255
      const bl = (c: number) => Math.round(c * a + 255 * (1 - a))
      buf[o++] = bl(data[i + 2])
      buf[o++] = bl(data[i + 1])
      buf[o++] = bl(data[i])
    }
  }
  return buf
}

/** Decode uncompressed / BITFIELDS 24/32-bit and 8-bit palette BMPs. */
export function decodeBmp(buf: Buffer, offset = 0, dibOnly = false): RawImage {
  let o = offset
  let pixelOffset: number
  if (!dibOnly) {
    if (buf.toString('latin1', o, o + 2) !== 'BM') throw new Error('Not a BMP file')
    pixelOffset = offset + buf.readUInt32LE(o + 10)
    o += 14
  } else pixelOffset = -1
  const hdrSize = buf.readUInt32LE(o)
  const w = buf.readInt32LE(o + 4)
  let hRaw = buf.readInt32LE(o + 8)
  const bpp = buf.readUInt16LE(o + 14)
  const compression = buf.readUInt32LE(o + 16)
  let colors = buf.readUInt32LE(o + 32)
  if (dibOnly) hRaw = hRaw / 2 // ICO stores XOR+AND mask height
  const topDown = hRaw < 0
  const h = Math.abs(hRaw)
  if (compression !== 0 && compression !== 3) throw new Error('Compressed BMP not supported')
  const palOffset = o + hdrSize
  if (bpp <= 8 && colors === 0) colors = 1 << bpp
  if (pixelOffset < 0) pixelOffset = palOffset + (bpp <= 8 ? colors * 4 : compression === 3 && hdrSize === 40 ? 12 : 0)
  const rowSize = Math.ceil((w * bpp) / 32) * 4
  const out = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++) {
    const row = pixelOffset + (topDown ? y : h - 1 - y) * rowSize
    for (let x = 0; x < w; x++) {
      const d = (y * w + x) * 4
      if (bpp === 24 || bpp === 32) {
        const p = row + x * (bpp / 8)
        out[d] = buf[p + 2]
        out[d + 1] = buf[p + 1]
        out[d + 2] = buf[p]
        out[d + 3] = bpp === 32 ? buf[p + 3] : 255
      } else if (bpp === 8 || bpp === 4 || bpp === 1) {
        const bitPos = x * bpp
        const byte = buf[row + (bitPos >> 3)]
        const idx = bpp === 8 ? byte : bpp === 4 ? (byte >> (4 - (bitPos & 7))) & 0xf : (byte >> (7 - (bitPos & 7))) & 1
        const p = palOffset + idx * 4
        out[d] = buf[p + 2]
        out[d + 1] = buf[p + 1]
        out[d + 2] = buf[p]
        out[d + 3] = 255
      } else throw new Error(`${bpp}-bit BMP not supported`)
    }
  }
  // 32-bit BMPs often have an all-zero alpha channel → treat as opaque
  if (bpp === 32) {
    let any = false
    for (let i = 3; i < out.length; i += 4) if (out[i]) { any = true; break }
    if (!any) for (let i = 3; i < out.length; i += 4) out[i] = 255
  }
  return { width: w, height: h, data: out }
}

/** Pick the largest image in an .ico file. Returns PNG bytes or raw RGBA. */
export function decodeIco(buf: Buffer): { png?: Buffer; raw?: RawImage } {
  const count = buf.readUInt16LE(4)
  let best = -1
  let bestSize = -1
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16
    const size = (buf[e] || 256) * (buf[e + 1] || 256)
    if (size > bestSize) {
      bestSize = size
      best = e
    }
  }
  if (best < 0) throw new Error('Empty icon file')
  const len = buf.readUInt32LE(best + 8)
  const off = buf.readUInt32LE(best + 12)
  const slice = buf.subarray(off, off + len)
  if (slice.readUInt32BE(0) === 0x89504e47) return { png: Buffer.from(slice) }
  return { raw: decodeBmp(buf, off, true) }
}
