// Job titles for history and notifications. Its own module: the main process
// needs it, but must not load the converters (sharp, xlsx, pdf.js …) to get it.
import path from 'node:path'

/** Human title for history / notifications. */
export function describe(optionId: string, paths: string[]): string {
  const what = paths.length === 1 ? path.basename(paths[0]) : `${paths.length} items`
  const [kind, a, b] = optionId.split(':')
  if (kind === 'to') return `${what} → ${a.toUpperCase()}`
  if (kind === 'combine') return `${what} → one PDF`
  if (kind === 'pack' || (kind === 'arc' && a !== 'extract')) return `${what} → ${a.toUpperCase()}`
  if (kind === 'arc') return `Extract ${what}`
  if (kind === 'batch') return `${what}: all ${a}s → ${b.toUpperCase()}`
  if (kind === 'shrink') return `${what} → smaller`
  if (kind === 'org') return ['duplicate', 'date', 'folder'].includes(a) ? `${what}: ${{ duplicate: 'duplicate', date: 'date prefix', folder: 'into folder' }[a]}` : `${what} → ${a[0].toUpperCase()}${a.slice(1)}`
  const pretty: Record<string, string> = { 'rotate-right': 'rotate right', 'rotate-left': 'rotate left', fit1080: 'fit 1080p', bw: 'black & white', thumb: 'thumbnail', fast: '2× speed', trim: 'trim silence', dupes: 'find duplicates', flat: 'flatten', list: 'list contents', dedupe: 'unique rows' }
  return `${what}: ${pretty[a] ?? a}`
}
