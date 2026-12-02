import { describe, expect, it } from 'vitest'
import { GROUPS, SHARE_TARGETS, categoryFromExt, cleanLink, convertOptions, describeItems, groupOf, groupOptions, isInstant, isWebLink, itemFromMime, linkGroups, paginate } from '../src/shared/catalog'

const caps = { libreOffice: false }
const share = SHARE_TARGETS.map((t) => ({ id: t.id, label: t.label, icon: t.icon }))
const ids = (items: Parameters<typeof convertOptions>[0], c = caps) => convertOptions(items, c).map((o) => o.id)
const png = [{ ext: 'png', category: 'image' as const }]

describe('catalog', () => {
  it('maps drag MIME types to categories', () => {
    expect(itemFromMime('image/png')).toEqual({ ext: 'png', category: 'image' })
    expect(itemFromMime('video/mp4').category).toBe('video')
    expect(itemFromMime('').category).toBe('unknown')
    expect(itemFromMime('application/x-msdownload').category).toBe('other')
    expect(categoryFromExt('.HEIC')).toBe('image')
  })
  it('image conversions: image formats, minus its own', () => {
    const o = ids(png)
    expect(o).toEqual(expect.arrayContaining(['to:jpg', 'to:jpeg', 'to:webp']))
    expect(o).not.toContain('to:png')
    expect(o).not.toContain('to:mp3')
    expect(o).not.toContain('pack:zip') // packing lives in Compress now
  })
  it('jpg can still become jpeg', () => {
    expect(ids([{ ext: 'jpg', category: 'image' }])).toContain('to:jpeg')
    expect(ids([{ ext: 'jpg', category: 'image' }])).not.toContain('to:jpg')
  })
  it('video conversions include extracting audio', () => {
    const o = ids([{ ext: 'mkv', category: 'video' }])
    expect(o).toEqual(expect.arrayContaining(['to:mp4', 'to:gif', 'to:mp3']))
    expect(o).not.toContain('to:mkv')
  })
  it('several images or PDFs can be combined / merged', () => {
    expect(ids([{ ext: 'png', category: 'image' }, { ext: 'jpg', category: 'image' }])).toContain('combine:pdf')
    expect(ids([{ ext: 'pdf', category: 'pdf' }, { ext: 'pdf', category: 'pdf' }])[0]).toBe('combine:pdf')
  })
  it('LibreOffice-only targets are disabled without it, enabled with it', () => {
    expect(convertOptions([{ ext: 'pptx', category: 'slides' }], caps).every((o) => o.disabled)).toBe(true)
    expect(convertOptions([{ ext: 'pptx', category: 'slides' }], { libreOffice: true }).find((o) => o.id === 'to:pdf')?.disabled).toBeFalsy()
  })
  it('pdf → docx works without LibreOffice', () => {
    const o = convertOptions([{ ext: 'pdf', category: 'pdf' }], caps)
    expect(o.find((x) => x.id === 'to:docx')?.disabled).toBeFalsy()
  })
  it('docx works natively for pdf/html/txt/md', () => {
    const o = convertOptions([{ ext: 'docx', category: 'document' }], caps)
    for (const id of ['to:pdf', 'to:html', 'to:txt', 'to:md']) expect(o.find((x) => x.id === id)?.disabled).toBeFalsy()
  })
})

describe('two-level wheel', () => {
  it('8 groups, one per compass point, Convert north and Share east', () => {
    expect(new Set(GROUPS.map((g) => g.dir))).toEqual(new Set([0, 1, 2, 3, 4, 5, 6, 7]))
    expect(GROUPS.find((g) => g.dir === 0)!.id).toBe('convert')
    expect(GROUPS.find((g) => g.dir === 2)!.id).toBe('share')
  })
  it('every option id belongs to the group it is listed in', () => {
    for (const items of [png, [{ ext: 'mp4', category: 'video' as const }], [{ ext: '', category: 'folder' as const }], [{ ext: 'json', category: 'data' as const }], [{ ext: 'pdf', category: 'pdf' as const }], [{ ext: 'zip', category: 'archive' as const }]]) {
      const g = groupOptions(items, caps, share)
      for (const [group, opts] of Object.entries(g)) for (const o of opts!) expect(groupOf(o.id)).toBe(group)
    }
  })
  it('an image gets every group, with image tools', () => {
    const g = groupOptions(png, caps, share)
    expect(Object.keys(g).sort()).toEqual(['compress', 'convert', 'copy', 'info', 'open', 'organize', 'share', 'tools'])
    expect(g.tools!.map((o) => o.id)).toContain('img:rotate-right')
    expect(g.compress!.map((o) => o.id)).toEqual(['shrink:image', 'pack:zip', 'pack:7z'])
    expect(g.copy!.map((o) => o.id)).toContain('clip:image')
    expect(g.organize!.map((o) => o.id)).toContain('org:pictures')
  })
  it('groups with nothing to offer are left out', () => {
    const exe = groupOptions([{ ext: 'exe', category: 'other' }], caps, share)
    expect(exe.convert).toBeUndefined()
    expect(exe.tools).toBeUndefined()
    expect(exe.compress).toBeDefined()
    expect(exe.open!.map((o) => o.id)).toContain('open:notepad')
  })
  it('folders: batch convert, folder tools, no hashes', () => {
    const g = groupOptions([{ ext: '', category: 'folder' }], caps, share)
    expect(g.convert!.map((o) => o.id)).toContain('batch:image:webp')
    expect(g.tools!.map((o) => o.id)).toEqual(['dir:list', 'dir:dupes', 'dir:flat'])
    expect(g.info!.map((o) => o.id)).not.toContain('info:sha256')
  })
  it('blank-MIME drags only offer what works for both files and folders', () => {
    const g = groupOptions([{ ext: '', category: 'unknown' }], caps, share)
    expect(g.convert).toBeUndefined()
    expect(g.tools).toBeUndefined()
    const all = (x: typeof g) => Object.values(x).flat().map((o) => o!.id)
    const folder = all(groupOptions([{ ext: '', category: 'folder' }], caps, share))
    const exe = all(groupOptions([{ ext: 'exe', category: 'other' }], caps, share))
    for (const id of all(g)) {
      expect(folder).toContain(id)
      expect(exe).toContain(id)
    }
  })
  it('links: only http/https count', () => {
    expect(isWebLink('https://example.com/a')).toBe(true)
    expect(isWebLink('http://example.com')).toBe(true)
    for (const bad of ['javascript:alert(1)', 'file:///C:/x.txt', 'data:text/html,hi', 'just text', '']) expect(isWebLink(bad)).toBe(false)
  })
  it('links: tracking parameters are cleaned, the rest kept', () => {
    expect(cleanLink('https://shop.com/p?id=7&utm_source=x&utm_medium=y&fbclid=abc')).toBe('https://shop.com/p?id=7')
    expect(cleanLink('https://youtu.be/xyz?si=TRACK&t=42')).toBe('https://youtu.be/xyz?t=42')
    expect(cleanLink('https://a.com/?gclid=1')).toBe('https://a.com/')
    expect(cleanLink('https://a.com/page?q=hello')).toBe('https://a.com/page?q=hello')
  })
  it('links: every section has something, every option maps to its section', () => {
    const g = linkGroups({ url: 'https://news.site/story?utm_source=feed', title: 'Big story' })
    expect(Object.keys(g).sort()).toEqual(['convert', 'copy', 'info', 'open', 'organize', 'share', 'tools'])
    for (const [group, opts] of Object.entries(g)) for (const o of opts!) expect(groupOf(o.id)).toBe(group)
    expect(g.copy!.map((o) => o.id)).toEqual(['lcopy:url', 'lcopy:clean', 'lcopy:md', 'lcopy:title'])
    // nothing to clean, no title: those two options are left out
    expect(linkGroups({ url: 'https://a.com/' }).copy!.map((o) => o.id)).toEqual(['lcopy:url', 'lcopy:md'])
  })
  it('archives: extract first', () => {
    expect(groupOptions([{ ext: 'zip', category: 'archive' }], caps, share).compress![0].id).toBe('arc:extract')
  })
  it('data tools depend on the format', () => {
    expect(groupOptions([{ ext: 'json', category: 'data' }], caps, share).tools!.map((o) => o.id)).toEqual(['data:pretty', 'data:minify'])
    expect(groupOptions([{ ext: 'csv', category: 'data' }], caps, share).tools!.map((o) => o.id)).toEqual(['data:dedupe'])
  })
  it('knows which options run instantly', () => {
    expect(isInstant('clip:path')).toBe(true)
    expect(isInstant('share:phone')).toBe(true)
    expect(isInstant('img:bw')).toBe(false)
    expect(isInstant('org:desktop')).toBe(false)
  })
  it('outer pages split evenly', () => {
    expect(paginate(8).map((p) => p.length)).toEqual([8])
    expect(paginate(14).map((p) => p.length)).toEqual([7, 7])
    expect(paginate(0)).toEqual([])
  })
  it('describes the drag for the hub', () => {
    expect(describeItems(png)).toBe('PNG image')
    expect(describeItems([{ ext: '', category: 'folder' }])).toBe('Folder')
    expect(describeItems([...png, ...png])).toBe('2 items')
  })
})
