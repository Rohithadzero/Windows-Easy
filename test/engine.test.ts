import { beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import * as XLSX from 'xlsx'
import { runOption } from '../src/main/engine/run'
import { detect } from '../src/main/engine/detect'
import { BIN, run } from '../src/main/engine/util'
import type { Ctx } from '../src/main/engine/types'
import { decodeBmp, encodeBmp } from '../src/main/engine/converters/bmp'
import { parseDuration } from '../src/main/engine/converters/media'
import mammoth from 'mammoth'

const TMP = path.join(__dirname, '.tmp')
const F = (n: string) => path.join(TMP, n)

const ctx: Ctx = {
  outDir: null,
  progress: () => {},
  host: {
    // the real host prints via Chromium; here we just prove the HTML arrives
    async htmlToPdf(req) {
      const doc = await PDFDocument.create()
      const page = doc.addPage()
      const font = await doc.embedFont(StandardFonts.Helvetica)
      page.drawText((req.html ?? req.file ?? '').slice(0, 40).replace(/[^\x20-\x7e]/g, ''), { x: 20, y: 700, size: 10, font })
      return Buffer.from(await doc.save())
    }
  }
}

async function magic(p: string, n = 12) {
  const fh = await fs.open(p, 'r')
  const b = Buffer.alloc(n)
  await fh.read(b, 0, n, 0)
  await fh.close()
  return b
}

const one = async (id: string, paths: string[]) => {
  const res = await runOption(id, paths, ctx)
  for (const r of res) if (r.error) throw new Error(r.error)
  return res.flatMap((r) => r.outputs)
}

beforeAll(async () => {
  await fs.rm(TMP, { recursive: true, force: true })
  await fs.mkdir(TMP, { recursive: true })
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#0a84ff"/><circle cx="60" cy="40" r="30" fill="#fff" fill-opacity=".6"/></svg>'
  )
  await sharp(svg).png().toFile(F('pic.png'))
  await sharp(svg).jpeg().toFile(F('photo.jpg'))
  await fs.writeFile(F('vector.svg'), svg)
  // 2 s test video with audio + a tone
  await run(BIN.ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', F('clip.mp4')])
  await run(BIN.ffmpeg, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1', F('tone.wav')])
  // PDF with 2 pages of text
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const t of ['Hello page one', 'Second page']) doc.addPage([300, 200]).drawText(t, { x: 20, y: 100, size: 18, font })
  await fs.writeFile(F('doc.pdf'), await doc.save())
  // a report: big title, a paragraph wrapped over two lines, a second page
  const rep = await PDFDocument.create()
  const reg = await rep.embedFont(StandardFonts.Helvetica)
  const p1 = rep.addPage([420, 300])
  p1.drawText('Quarterly Report', { x: 30, y: 250, size: 24, font: reg })
  p1.drawText('Sales grew strongly this quarter across', { x: 30, y: 210, size: 11, font: reg })
  p1.drawText('every region we operate in.', { x: 30, y: 196, size: 11, font: reg })
  p1.drawText('A separate closing paragraph.', { x: 30, y: 160, size: 11, font: reg })
  rep.addPage([420, 300]).drawText('Appendix page two', { x: 30, y: 250, size: 11, font: reg })
  await fs.writeFile(F('report.pdf'), await rep.save())
  // a "scanned" PDF: a picture of text, no text layer
  const scanSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="420"><rect width="100%" height="100%" fill="#fff"/><text x="60" y="170" font-size="72" font-family="Arial">Scanned invoice 2026</text><text x="60" y="300" font-size="56" font-family="Arial">Total amount 4250</text></svg>`
  const scan = await PDFDocument.create()
  scan.addPage([600, 210]).drawImage(await scan.embedPng(await sharp(Buffer.from(scanSvg)).png().toBuffer()), { x: 0, y: 0, width: 600, height: 210 })
  await fs.writeFile(F('scan.pdf'), await scan.save())
  // data
  await fs.writeFile(F('people.csv'), 'name,age,city\nAsha,31,Pune\nRavi,27,Delhi\n')
  await fs.writeFile(F('config.json'), JSON.stringify({ app: { name: 'x', port: 8080 }, users: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ a: 1, b: 'two' }]), 'Data')
  await fs.writeFile(F('book.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
  // docs
  await fs.writeFile(F('notes.md'), '# Title\n\nSome **bold** text.\n\n- one\n- two\n')
  await fs.writeFile(F('page.html'), '<html><body><h1>Hi</h1><p>Para &amp; more</p></body></html>')
  // folder
  await fs.mkdir(F('album/sub'), { recursive: true })
  await fs.copyFile(F('pic.png'), F('album/a.png'))
  await fs.copyFile(F('photo.jpg'), F('album/sub/b.jpg'))
})

describe('detect', () => {
  it('categorises by extension, folder and magic bytes', async () => {
    await fs.copyFile(F('pic.png'), F('noext'))
    const d = await detect([F('pic.png'), F('clip.mp4'), F('album'), F('noext'), F('people.csv')])
    expect(d.map((x) => x.category)).toEqual(['image', 'video', 'folder', 'image', 'data'])
  })
})

describe('images', () => {
  const sig: Record<string, (b: Buffer) => boolean> = {
    jpg: (b) => b[0] === 0xff && b[1] === 0xd8,
    jpeg: (b) => b[0] === 0xff && b[1] === 0xd8,
    png: (b) => b.readUInt32BE(0) === 0x89504e47,
    webp: (b) => b.toString('latin1', 8, 12) === 'WEBP',
    avif: (b) => b.toString('latin1', 4, 12).startsWith('ftypavif'),
    gif: (b) => b.toString('latin1', 0, 3) === 'GIF',
    tiff: (b) => b.toString('latin1', 0, 2) === 'II' || b.toString('latin1', 0, 2) === 'MM',
    bmp: (b) => b.toString('latin1', 0, 2) === 'BM',
    ico: (b) => b.readUInt32LE(0) === 0x00010000,
    pdf: (b) => b.toString('latin1', 0, 4) === '%PDF'
  }
  for (const fmt of Object.keys(sig)) {
    it(`png → ${fmt}`, async () => {
      const [out] = await one(`to:${fmt}`, [F('pic.png')])
      expect(path.extname(out)).toBe(`.${fmt}`)
      expect(sig[fmt](await magic(out))).toBe(true)
    })
  }
  it('bmp round-trips and reads back', async () => {
    const [bmp] = await one('to:bmp', [F('photo.jpg')])
    const raw = decodeBmp(await fs.readFile(bmp))
    expect([raw.width, raw.height]).toEqual([120, 80])
    expect(encodeBmp(raw).length).toBeGreaterThan(1000)
    const [png] = await one('to:png', [bmp])
    expect((await sharp(png).metadata()).width).toBe(120)
  })
  it('svg → png, never overwrites', async () => {
    const [a] = await one('to:png', [F('vector.svg')])
    const [b] = await one('to:png', [F('vector.svg')])
    expect(a).not.toBe(b)
    expect(path.basename(b)).toBe('vector (1).png')
  })
  it('images → one PDF', async () => {
    const [out] = await one('combine:pdf', [F('pic.png'), F('photo.jpg')])
    const doc = await PDFDocument.load(await fs.readFile(out))
    expect(doc.getPageCount()).toBe(2)
  })
})

describe('media', () => {
  it('mp4 → webm / gif / mp3', async () => {
    const [webm] = await one('to:webm', [F('clip.mp4')])
    expect((await magic(webm)).readUInt32BE(0)).toBe(0x1a45dfa3)
    const [gif] = await one('to:gif', [F('clip.mp4')])
    expect((await magic(gif)).toString('latin1', 0, 3)).toBe('GIF')
    const [mp3] = await one('to:mp3', [F('clip.mp4')])
    expect((await fs.stat(mp3)).size).toBeGreaterThan(1000)
  })
  for (const fmt of ['mp3', 'aac', 'm4a', 'flac', 'ogg', 'opus']) {
    it(`wav → ${fmt}`, async () => {
      const [out] = await one(`to:${fmt}`, [F('tone.wav')])
      // decode the whole output; ffmpeg's banner reports its duration
      let banner = ''
      await run(BIN.ffmpeg, ['-hide_banner', '-i', out, '-f', 'null', '-'], { onStderr: (d) => (banner += d) })
      expect(parseDuration(banner)).toBeGreaterThan(0.8)
    })
  }
  it('reports progress', async () => {
    const seen: number[] = []
    await runOption('to:mkv', [F('clip.mp4')], { ...ctx, progress: (p) => seen.push(p) })
    expect(seen.at(-1)).toBe(1)
  })
})

describe('pdf', () => {
  it('pdf → png pages into a folder', async () => {
    const [dir] = await one('to:png', [F('doc.pdf')])
    const files = await fs.readdir(dir)
    expect(files).toEqual(['doc-1.png', 'doc-2.png'])
    expect((await sharp(path.join(dir, files[0])).metadata()).width).toBe(600)
  })
  it('pdf → txt', async () => {
    const [txt] = await one('to:txt', [F('doc.pdf')])
    const s = await fs.readFile(txt, 'utf8')
    expect(s).toContain('Hello page one')
    expect(s).toContain('Second page')
  })
  it('pdf → docx without LibreOffice: headings, joined paragraphs, page breaks', async () => {
    const [docx] = await one('to:docx', [F('report.pdf')])
    expect(path.basename(docx)).toBe('report.docx')
    expect((await magic(docx, 2)).toString('latin1')).toBe('PK')
    const { value: html } = await mammoth.convertToHtml({ path: docx })
    expect(html).toContain('<h1>Quarterly Report</h1>')
    // the two wrapped lines come back as one paragraph
    expect(html).toContain('<p>Sales grew strongly this quarter across every region we operate in.</p>')
    expect(html).toContain('<p>A separate closing paragraph.</p>')
    expect(html).toContain('Appendix page two')
  })
  it.runIf(process.platform === 'win32')('scanned pdf → txt reads the page with Windows OCR', async () => {
    const [txt] = await one('to:txt', [F('scan.pdf')])
    const s = await fs.readFile(txt, 'utf8')
    expect(s).toContain('Scanned invoice 2026')
    expect(s).toContain('4250')
  })
  it.runIf(process.platform === 'win32')('scanned pdf → docx has the OCR text, editable', async () => {
    const [docx] = await one('to:docx', [F('scan.pdf')])
    const { value } = await mammoth.extractRawText({ path: docx })
    expect(value).toContain('Scanned invoice 2026')
  })
  it('merge pdfs', async () => {
    const [out] = await one('combine:pdf', [F('doc.pdf'), F('doc.pdf')])
    expect((await PDFDocument.load(await fs.readFile(out))).getPageCount()).toBe(4)
  })
})

describe('data', () => {
  it('csv → json / xlsx / yaml / xml / tsv', async () => {
    const [json] = await one('to:json', [F('people.csv')])
    expect(JSON.parse(await fs.readFile(json, 'utf8'))).toEqual([
      { name: 'Asha', age: 31, city: 'Pune' },
      { name: 'Ravi', age: 27, city: 'Delhi' }
    ])
    const [xlsx] = await one('to:xlsx', [F('people.csv')])
    expect(XLSX.utils.sheet_to_json(XLSX.read(await fs.readFile(xlsx)).Sheets.Sheet1)).toHaveLength(2)
    const [yml] = await one('to:yaml', [F('people.csv')])
    expect(await fs.readFile(yml, 'utf8')).toContain('city: Pune')
    const [xml] = await one('to:xml', [F('people.csv')])
    expect(await fs.readFile(xml, 'utf8')).toContain('<city>Pune</city>')
    const [tsv] = await one('to:tsv', [F('people.csv')])
    expect(await fs.readFile(tsv, 'utf8')).toContain('Asha\t31\tPune')
  })
  it('nested json → csv picks the record array; → yaml keeps structure', async () => {
    const [csv] = await one('to:csv', [F('config.json')])
    expect(await fs.readFile(csv, 'utf8')).toContain('id,name')
    const [yml] = await one('to:yaml', [F('config.json')])
    expect(await fs.readFile(yml, 'utf8')).toContain('port: 8080')
  })
  it('xlsx → csv', async () => {
    const [csv] = await one('to:csv', [F('book.xlsx')])
    expect(await fs.readFile(csv, 'utf8')).toContain('1,two')
  })
})

describe('documents', () => {
  it('md → html / txt / pdf', async () => {
    const [html] = await one('to:html', [F('notes.md')])
    expect(await fs.readFile(html, 'utf8')).toContain('<strong>bold</strong>')
    const [txt] = await one('to:txt', [F('notes.md')])
    expect(await fs.readFile(txt, 'utf8')).toContain('• one')
    const [pdf] = await one('to:pdf', [F('notes.md')])
    expect((await magic(pdf)).toString('latin1', 0, 4)).toBe('%PDF')
  })
  it('html → txt', async () => {
    const [txt] = await one('to:txt', [F('page.html')])
    expect(await fs.readFile(txt, 'utf8')).toBe('Hi\n\nPara & more')
  })
})

describe('archives + folders', () => {
  it('folder → zip → extract → 7z', async () => {
    const [zip] = await one('pack:zip', [F('album')])
    expect(path.basename(zip)).toBe('album.zip')
    const [dir] = await one('arc:extract', [zip])
    expect((await fs.readdir(path.join(dir, 'album'))).sort()).toEqual(['a.png', 'sub'])
    const [sz] = await one('arc:7z', [zip])
    expect((await magic(sz)).toString('latin1', 0, 2)).toBe('7z')
  })
  it('tar.gz extracts via Windows tar', async () => {
    await run(BIN.tar, ['-czf', F('bundle.tar.gz'), '-C', TMP, 'people.csv'])
    const [dir] = await one('arc:extract', [F('bundle.tar.gz')])
    expect(path.basename(dir)).toBe('bundle')
    expect(await fs.readdir(dir)).toEqual(['people.csv'])
  })
  it('batch: every image in a folder → webp, mirrored tree', async () => {
    const [root] = await one('batch:image:webp', [F('album')])
    expect(path.basename(root)).toBe('album (webp)')
    expect(await fs.readdir(path.join(root, 'sub'))).toEqual(['b.webp'])
  })
})
