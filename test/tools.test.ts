import { beforeAll, describe, expect, it } from 'vitest'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { runOption } from '../src/main/engine/run'
import { BIN, run } from '../src/main/engine/util'
import { parseDuration } from '../src/main/engine/converters/media'
import type { Ctx } from '../src/main/engine/types'

const TMP = path.join(__dirname, '.tmp-tools')
const F = (n: string) => path.join(TMP, n)
const places = { desktop: F('places/Desktop'), documents: F('places/Documents'), downloads: F('places/Downloads'), pictures: F('places/Pictures'), videos: F('places/Videos'), music: F('places/Music') }
const ctx: Ctx = { outDir: null, progress: () => {}, places, host: { htmlToPdf: async () => Buffer.from('%PDF-1.4') } }

const one = async (id: string, paths: string[]) => {
  const res = await runOption(id, paths, ctx)
  for (const r of res) if (r.error) throw new Error(r.error)
  return res.flatMap((r) => r.outputs)
}
const banner = async (p: string) => {
  let s = ''
  await run(BIN.ffmpeg, ['-hide_banner', '-i', p, '-f', 'null', '-'], { onStderr: (d) => (s += d) })
  return s
}

beforeAll(async () => {
  await fs.rm(TMP, { recursive: true, force: true })
  await fs.mkdir(TMP, { recursive: true })
  // 200×100 image with a red left half, so rotate / mirror are checkable
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="100" height="100" fill="#f00"/><rect x="100" width="100" height="100" fill="#00f"/></svg>'
  await sharp(Buffer.from(svg)).withMetadata({ exif: { IFD0: { Artist: 'secret person' } } }).jpeg().toFile(F('photo.jpg'))
  await sharp(Buffer.from(svg)).png().toFile(F('pic.png'))
  await run(BIN.ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', F('clip.mp4')])
  await run(BIN.ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('silent.mp4')])
  await run(BIN.ffmpeg, ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=0.5', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=1', '-filter_complex', '[0][1]concat=n=2:v=0:a=1', F('tone.wav')])
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const t of ['one', 'two', 'three']) doc.addPage([200, 100]).drawText(t, { x: 20, y: 50, size: 20, font })
  await fs.writeFile(F('doc.pdf'), await doc.save())
  await fs.writeFile(F('data.json'), '{"a":1,"b":[1,2,{"c":true}]}')
  await fs.writeFile(F('rows.csv'), 'name,age\nAsha,31\nRavi,27\nAsha,31\n')
  await fs.mkdir(F('box/inner'), { recursive: true })
  await fs.writeFile(F('box/a.txt'), 'same')
  await fs.writeFile(F('box/inner/b.txt'), 'same')
  await fs.writeFile(F('box/inner/c.txt'), 'different')
})

describe('image tools', () => {
  it('rotate right turns 200×100 into 100×200, keeps JPG', async () => {
    const [out] = await one('img:rotate-right', [F('photo.jpg')])
    expect(path.basename(out)).toBe('photo (rotated).jpg')
    const m = await sharp(out).metadata()
    expect([m.width, m.height]).toEqual([100, 200])
  })
  it('mirror puts the red half on the right', async () => {
    const [out] = await one('img:mirror', [F('pic.png')])
    const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true })
    const right = (190 + 50 * 200) * 3
    expect(data[right]).toBeGreaterThan(200) // red channel on the right side
  })
  it('half, square, fit 1080p, black & white', async () => {
    expect((await sharp((await one('img:half', [F('pic.png')]))[0]).metadata()).width).toBe(100)
    const sq = await sharp((await one('img:square', [F('pic.png')]))[0]).metadata()
    expect([sq.width, sq.height]).toEqual([100, 100])
    expect((await sharp((await one('img:fit1080', [F('pic.png')]))[0]).metadata()).width).toBe(200) // never enlarges
    const bw = await sharp((await one('img:bw', [F('pic.png')]))[0]).raw().toBuffer({ resolveWithObject: true })
    expect(bw.data[0]).toBe(bw.data[1])
  })
  it('clean strips EXIF', async () => {
    expect((await sharp(F('photo.jpg')).metadata()).exif).toBeDefined()
    const [out] = await one('img:clean', [F('photo.jpg')])
    expect((await sharp(out).metadata()).exif).toBeUndefined()
  })
  it('smaller image keeps the format', async () => {
    const [out] = await one('shrink:image', [F('pic.png')])
    expect(path.basename(out)).toBe('pic (small).png')
  })
})

describe('video / audio tools', () => {
  it('mute removes the audio stream', async () => {
    const [out] = await one('vid:mute', [F('clip.mp4')])
    const b = await banner(out)
    expect(b).toContain('Video:')
    expect(b).not.toContain('Audio:')
  })
  it('rotate swaps dimensions; 720p never upscales; thumbnail is a JPG', async () => {
    expect(await banner((await one('vid:rotate-right', [F('clip.mp4')]))[0])).toMatch(/240x320/)
    expect(await banner((await one('vid:720p', [F('clip.mp4')]))[0])).toMatch(/320x240/)
    const [thumb] = await one('vid:thumb', [F('clip.mp4')])
    expect((await sharp(thumb).metadata()).format).toBe('jpeg')
  })
  it('2× speed halves the length, with and without sound', async () => {
    expect(parseDuration(await banner((await one('vid:fast', [F('clip.mp4')]))[0]))).toBeLessThan(1.3)
    expect(existsSync((await one('vid:fast', [F('silent.mp4')]))[0])).toBe(true)
  })
  it('smaller video is an mp4', async () => {
    expect(path.extname((await one('shrink:video', [F('clip.mp4')]))[0])).toBe('.mp4')
  })
  it('trim silence shortens; normalize / louder / mono keep the format', async () => {
    const before = parseDuration(await banner(F('tone.wav')))
    const after = parseDuration(await banner((await one('aud:trim', [F('tone.wav')]))[0]))
    expect(before).toBeGreaterThan(1.4)
    expect(after).toBeLessThan(1.2)
    for (const op of ['normalize', 'louder', 'mono']) expect(path.extname((await one(`aud:${op}`, [F('tone.wav')]))[0])).toBe('.wav')
    expect(await banner((await one('aud:mono', [F('tone.wav')]))[0])).toContain('mono')
  })
})

describe('pdf / data / folder tools', () => {
  it('split, rotate, reverse, cover', async () => {
    const [dir] = await one('pdf:split', [F('doc.pdf')])
    expect(await fs.readdir(dir)).toEqual(['doc-1.pdf', 'doc-2.pdf', 'doc-3.pdf'])
    const rot = await PDFDocument.load(await fs.readFile((await one('pdf:rotate', [F('doc.pdf')]))[0]))
    expect(rot.getPage(0).getRotation().angle).toBe(90)
    const rev = await PDFDocument.load(await fs.readFile((await one('pdf:reverse', [F('doc.pdf')]))[0]))
    expect(rev.getPageCount()).toBe(3)
    expect((await sharp((await one('pdf:cover', [F('doc.pdf')]))[0]).metadata()).width).toBe(400)
  })
  it('json pretty / minify, csv unique rows', async () => {
    expect(await fs.readFile((await one('data:pretty', [F('data.json')]))[0], 'utf8')).toContain('\n  "a": 1')
    expect(await fs.readFile((await one('data:minify', [F('data.json')]))[0], 'utf8')).toBe('{"a":1,"b":[1,2,{"c":true}]}')
    const csv = await fs.readFile((await one('data:dedupe', [F('rows.csv')]))[0], 'utf8')
    expect(csv.trim().split(/\r?\n/)).toEqual(['name,age', 'Asha,31', 'Ravi,27'])
  })
  it('folder list / duplicates / flatten', async () => {
    expect(await fs.readFile((await one('dir:list', [F('box')]))[0], 'utf8')).toContain('3 files')
    const dupes = await fs.readFile((await one('dir:dupes', [F('box')]))[0], 'utf8')
    expect(dupes).toContain('1 groups')
    expect(dupes).toContain('a.txt')
    expect((await fs.readdir((await one('dir:flat', [F('box')]))[0])).sort()).toEqual(['a.txt', 'b.txt', 'c.txt'])
  })
})

describe('organize', () => {
  it('moves into a standard folder without overwriting', async () => {
    await fs.writeFile(F('m1.txt'), 'x')
    await fs.mkdir(places.documents, { recursive: true })
    await fs.writeFile(path.join(places.documents, 'm1.txt'), 'existing')
    const [moved] = await one('org:documents', [F('m1.txt')])
    expect(moved).toBe(path.join(places.documents, 'm1 (1).txt'))
    expect(existsSync(F('m1.txt'))).toBe(false)
    expect(await fs.readFile(path.join(places.documents, 'm1.txt'), 'utf8')).toBe('existing')
  })
  it('duplicate, date prefix, into folder', async () => {
    await fs.writeFile(F('note.txt'), 'n')
    const [dup] = await one('org:duplicate', [F('note.txt')])
    expect(path.basename(dup)).toBe('note copy.txt')
    const [dated] = await one('org:date', [dup])
    expect(path.basename(dated)).toMatch(/^\d{4}-\d{2}-\d{2} note copy\.txt$/)
    const [again] = await one('org:date', [dated])
    expect(again).toBe(dated) // already dated: left alone
    const [dir] = await one('org:folder', [F('note.txt')])
    expect(await fs.readdir(dir)).toEqual(['note.txt'])
  })
})
