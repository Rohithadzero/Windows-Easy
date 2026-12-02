import { isWebLink, type LinkInfo } from '@shared/catalog'

/** Does this drag carry files or a link (as opposed to plain selected text)? (types are readable mid-drag) */
export function dragHasFilesOrLink(dt: DataTransfer): boolean {
  const t = dt.types
  return t.includes('Files') || t.includes('text/uri-list') || t.includes('text/x-moz-url')
}

/** The web link in a drop from a browser, with its text as the title. Only readable on drop. */
export function linkFrom(dt: DataTransfer): LinkInfo | null {
  const listed = dt
    .getData('text/uri-list')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s && !s.startsWith('#'))
  const moz = dt.getData('text/x-moz-url').split(/\r?\n/)
  const url = [listed, moz[0]?.trim(), dt.getData('text/plain').trim()].find((s) => s && isWebLink(s))
  if (!url) return null
  let title = moz[1]?.trim() ?? ''
  const html = dt.getData('text/html')
  if (!title && html) {
    // DOMParser documents are inert: nothing in the markup runs
    const doc = new DOMParser().parseFromString(html, 'text/html')
    title = (doc.querySelector('a')?.textContent ?? doc.body.textContent ?? '').trim()
  }
  title = title.replace(/\s+/g, ' ').slice(0, 200)
  return { url, title: title && title !== url ? title : undefined }
}

/**
 * Treat the drop as a link when there's a link and no real files. Browsers may also
 * hand over a virtual "Page title.url" shortcut file for a link; that still counts as a link.
 */
export function linkDrop(dt: DataTransfer, files: File[]): LinkInfo | null {
  const link = linkFrom(dt)
  if (!link) return null
  return files.every((f) => /\.url$/i.test(f.name)) ? link : null
}
