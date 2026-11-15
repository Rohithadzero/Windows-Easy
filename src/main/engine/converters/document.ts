import { promises as fs } from 'node:fs'
import path from 'node:path'
import { baseOf, escapeHtml, extOf, findSoffice, uniquePath } from '../util'
import type { Ctx } from '../types'
import { convertWithLibreOffice } from './office'

const CSS = `
  :root { color-scheme: light; }
  body { font: 15px/1.6 "Segoe UI", system-ui, sans-serif; color: #1d1d1f; max-width: 820px; margin: 40px auto; padding: 0 28px; }
  h1, h2, h3 { line-height: 1.25; margin-top: 1.6em; }
  h1 { font-size: 2em; } h2 { font-size: 1.5em; border-bottom: 1px solid #e5e5ea; padding-bottom: .2em; }
  pre, code { font-family: "Cascadia Code", Consolas, monospace; font-size: 13px; }
  pre { background: #f5f5f7; padding: 14px 16px; border-radius: 10px; overflow: auto; white-space: pre-wrap; }
  code { background: #f5f5f7; padding: 1px 5px; border-radius: 5px; }
  pre code { background: none; padding: 0; }
  blockquote { border-left: 3px solid #0a84ff; margin: 0; padding: 2px 16px; color: #555; }
  table { border-collapse: collapse; } td, th { border: 1px solid #d2d2d7; padding: 6px 10px; }
  img { max-width: 100%; }
  a { color: #0a63d1; }
  @page { margin: 18mm 16mm; }
  @media print { body { margin: 0 auto; } }
`

export const wrapHtml = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`

const decodeEntities = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre|section|article|header|footer|table)>/gi, '\n\n')
      .replace(/<\/t[dh]>/gi, '\t')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function markdownToHtmlBody(md: string): Promise<string> {
  const { marked } = await import('marked')
  return marked.parse(md, { gfm: true }) as string
}

async function readDocxHtml(input: string): Promise<string> {
  const mammoth = await import('mammoth')
  const res = await mammoth.convertToHtml({ path: input })
  return res.value
}

export async function convertDocument(input: string, fmt: string, ctx: Ctx): Promise<string[]> {
  const src = extOf(input)
  const dir = ctx.outDir ?? path.dirname(input)
  const name = baseOf(input)
  const write = async (ext: string, data: string | Uint8Array) => {
    const out = await uniquePath(dir, name, ext)
    await fs.writeFile(out, data)
    return [out]
  }

  // formats only LibreOffice understands
  if (['doc', 'odt', 'rtf'].includes(src) || ['docx', 'odt'].includes(fmt)) return convertWithLibreOffice(input, fmt, ctx)

  if (src === 'docx') {
    if (fmt === 'pdf' && findSoffice()) return convertWithLibreOffice(input, 'pdf', ctx)
    const mammoth = await import('mammoth')
    if (fmt === 'txt') return write('txt', (await mammoth.extractRawText({ path: input })).value)
    if (fmt === 'md') {
      const m = mammoth as unknown as { convertToMarkdown(o: { path: string }): Promise<{ value: string }> }
      return write('md', (await m.convertToMarkdown({ path: input })).value)
    }
    const html = wrapHtml(name, await readDocxHtml(input))
    if (fmt === 'html') return write('html', html)
    if (fmt === 'pdf') return write('pdf', await ctx.host.htmlToPdf({ html }))
  }

  const text = await fs.readFile(input, 'utf8')
  if (src === 'md' || src === 'markdown') {
    const body = await markdownToHtmlBody(text)
    if (fmt === 'html') return write('html', wrapHtml(name, body))
    if (fmt === 'txt') return write('txt', htmlToText(body))
    if (fmt === 'pdf') return write('pdf', await ctx.host.htmlToPdf({ html: wrapHtml(name, body) }))
  }
  if (src === 'txt') {
    if (fmt === 'md') return write('md', text)
    const html = wrapHtml(name, `<pre style="background:none;padding:0">${escapeHtml(text)}</pre>`)
    if (fmt === 'html') return write('html', html)
    if (fmt === 'pdf') return write('pdf', await ctx.host.htmlToPdf({ html }))
  }
  if (src === 'html' || src === 'htm') {
    if (fmt === 'txt') return write('txt', htmlToText(text))
    if (fmt === 'md') return write('md', htmlToText(text))
    if (fmt === 'pdf') return write('pdf', await ctx.host.htmlToPdf({ file: input }))
  }
  throw new Error(`Can't convert .${src} to .${fmt}`)
}
