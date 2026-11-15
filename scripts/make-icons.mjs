// Generates the monochrome app/tray icons (a white droplet on black) with sharp.
import sharp from 'sharp'
import pngToIco from 'png-to-ico'
import { writeFileSync, mkdirSync } from 'node:fs'

const DROP = 'M128 50 C128 50 72 114 72 153 a56 56 0 0 0 112 0 C184 114 128 50 128 50 Z'
const svg = (s, { tray = false } = {}) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 256 256">
<defs>
 <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2a2a"/><stop offset="1" stop-color="#0a0a0a"/></linearGradient>
 <radialGradient id="hi" cx=".36" cy=".34" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>
<rect x="${tray ? 0 : 8}" y="${tray ? 0 : 8}" width="${tray ? 256 : 240}" height="${tray ? 256 : 240}" rx="${tray ? 72 : 60}" fill="url(#bg)"/>
${tray ? '' : '<rect x="8.5" y="8.5" width="239" height="239" rx="59.5" fill="none" stroke="#fff" stroke-opacity=".12"/>'}
<path d="${DROP}" fill="#fff" fill-opacity=".1" stroke="#fff" stroke-width="${tray ? 16 : 9}" stroke-linejoin="round"/>
${tray ? '' : `<path d="${DROP}" fill="url(#hi)"/><ellipse cx="106" cy="150" rx="9" ry="17" fill="#fff" fill-opacity=".9" transform="rotate(18 106 150)"/>`}
</svg>`)

function bmp24(data, w, h, ch) {
  const row = Math.ceil((w * 3) / 4) * 4
  const b = Buffer.alloc(54 + row * h)
  b.write('BM', 0, 'latin1'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14)
  b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((h - 1 - y) * w + x) * ch, o = 54 + y * row + x * 3
    b[o] = data[i + 2]; b[o + 1] = data[i + 1]; b[o + 2] = data[i]
  }
  return b
}

mkdirSync('resources', { recursive: true })
await sharp(svg(512)).png().toFile('resources/icon.png')
await sharp(svg(128, { tray: true })).resize(32, 32).png().toFile('resources/tray.png')
const sizes = await Promise.all([16, 24, 32, 48, 64, 128, 256].map((s) => sharp(svg(s * 2, { tray: s <= 24 })).resize(s, s).png().toBuffer()))
writeFileSync('resources/icon.ico', await pngToIco(sizes))
// installer sidebar (NSIS wants a 24-bit BMP, 164x314), monochrome too
const side = await sharp({ create: { width: 164, height: 314, channels: 3, background: '#0b0b0c' } })
  .composite([{ input: await sharp(svg(220)).resize(96, 96).png().toBuffer(), top: 92, left: 34 }])
  .raw()
  .toBuffer({ resolveWithObject: true })
writeFileSync('resources/installerSidebar.bmp', bmp24(side.data, side.info.width, side.info.height, side.info.channels))
console.log('icons written')
