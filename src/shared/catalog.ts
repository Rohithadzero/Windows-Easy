// Shared between main + renderer: file categories, MIME guessing and the
// list of operations the wheel offers for a given selection.

export type Category =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'document'
  | 'slides'
  | 'data'
  | 'archive'
  | 'folder'
  | 'other'
  /** a drag whose MIME type is blank: a folder or a file type the browser doesn't know */
  | 'unknown'

export type WheelMode = 'convert' | 'share'

export interface WheelOption {
  id: string
  label: string
  /** icon key, see renderer/shared/icons.ts */
  icon: string
  /** short secondary text shown in the hub */
  sub?: string
  disabled?: boolean
  hint?: string
}

/** Capabilities that depend on the machine (detected in main). */
export interface Caps {
  libreOffice: boolean
}

/** What the renderer/main knows about one dragged item. */
export interface ItemInfo {
  ext: string // lowercase, no dot ('' for folders/unknown)
  category: Category
}

const EXT: Record<string, Category> = {}
const reg = (cat: Category, exts: string) => exts.split(' ').forEach((e) => (EXT[e] = cat))
reg('image', 'jpg jpeg jfif png webp avif gif tif tiff bmp svg heic heif ico')
reg('video', 'mp4 m4v mkv mov avi webm wmv flv mpg mpeg 3gp ts mts')
reg('audio', 'mp3 wav aac m4a flac ogg oga opus wma aiff aif amr')
reg('pdf', 'pdf')
reg('document', 'md markdown txt html htm docx doc odt rtf')
reg('slides', 'pptx ppt odp')
reg('data', 'csv tsv json xlsx xls ods yaml yml xml')
reg('archive', 'zip 7z rar tar gz tgz bz2 xz')

export function categoryFromExt(ext: string): Category {
  return EXT[ext.toLowerCase().replace(/^\./, '')] ?? 'other'
}

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/tiff': 'tiff',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'video/mp4': 'mp4',
  'video/x-matroska': 'mkv',
  'video/quicktime': 'mov',
  'video/x-msvideo': 'avi',
  'video/avi': 'avi',
  'video/webm': 'webm',
  'video/x-ms-wmv': 'wmv',
  'video/x-flv': 'flv',
  'video/mpeg': 'mpg',
  'video/3gpp': '3gp',
  'video/mp2t': 'ts',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/aac': 'aac',
  'audio/x-m4a': 'm4a',
  'audio/mp4': 'm4a',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/x-ms-wma': 'wma',
  'audio/aiff': 'aiff',
  'audio/x-aiff': 'aiff',
  'application/pdf': 'pdf',
  'text/markdown': 'md',
  'text/x-markdown': 'md',
  'text/plain': 'txt',
  'text/html': 'html',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.oasis.opendocument.presentation': 'odp',
  'text/csv': 'csv',
  'application/vnd.ms-excel': 'xls',
  'text/tab-separated-values': 'tsv',
  'application/json': 'json',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'application/x-yaml': 'yaml',
  'application/yaml': 'yaml',
  'text/yaml': 'yaml',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/x-7z-compressed': '7z',
  'application/x-rar-compressed': 'rar',
  'application/vnd.rar': 'rar',
  'application/x-tar': 'tar',
  'application/gzip': 'gz',
  'application/x-gzip': 'gz'
}

export function itemFromMime(mime: string): ItemInfo {
  const m = mime.toLowerCase()
  let ext = MIME_EXT[m] ?? ''
  if (!ext) {
    const [top, sub] = m.split('/')
    if (top === 'image' || top === 'video' || top === 'audio') ext = sub.replace(/^x-/, '')
  }
  // A blank type is a folder *or* a file with an extension Chromium doesn't know
  // (mkv, 7z, md, psd…). Offer only what works for both until the drop reveals it.
  const category = ext ? categoryFromExt(ext) : m ? 'other' : 'unknown'
  return { ext, category }
}

// ---------------------------------------------------------------------------
// Operation catalog

interface Fmt {
  ext: string
  label: string
  icon: string
  sub: string
  needsLO?: boolean
}

const f = (ext: string, sub: string, icon = 'file', needsLO = false): Fmt => ({
  ext,
  label: ext.toUpperCase(),
  icon,
  sub,
  needsLO
})

export const TARGETS: Record<Exclude<Category, 'folder' | 'other' | 'archive' | 'unknown'>, Fmt[]> = {
  image: [
    f('jpg', 'Photo, small', 'image'),
    f('jpeg', 'Photo, small', 'image'),
    f('png', 'Lossless', 'image'),
    f('webp', 'Web, tiny', 'image'),
    f('avif', 'Next-gen, tiniest', 'image'),
    f('gif', 'Animated / classic', 'image'),
    f('tiff', 'Print / archive', 'image'),
    f('bmp', 'Bitmap', 'image'),
    f('ico', 'Windows icon', 'icon'),
    f('pdf', 'Document', 'pdf')
  ],
  video: [
    f('mp4', 'Plays everywhere', 'video'),
    f('webm', 'Web video', 'video'),
    f('mkv', 'Matroska', 'video'),
    f('mov', 'QuickTime', 'video'),
    f('avi', 'Legacy', 'video'),
    f('gif', 'Animated clip', 'image'),
    f('mp3', 'Extract audio', 'audio'),
    f('wav', 'Extract audio', 'audio')
  ],
  audio: [
    f('mp3', 'Universal', 'audio'),
    f('wav', 'Uncompressed', 'audio'),
    f('aac', 'Efficient', 'audio'),
    f('m4a', 'Apple / AAC', 'audio'),
    f('flac', 'Lossless', 'audio'),
    f('ogg', 'Vorbis', 'audio'),
    f('opus', 'Voice / tiny', 'audio')
  ],
  pdf: [
    f('png', 'Each page', 'image'),
    f('jpg', 'Each page', 'image'),
    f('txt', 'Extract text (scans too)', 'text'),
    f('docx', 'Editable Word document', 'doc')
  ],
  document: [
    f('pdf', 'Printable', 'pdf'),
    f('html', 'Web page', 'web'),
    f('txt', 'Plain text', 'text'),
    f('md', 'Markdown', 'text'),
    f('docx', 'Word', 'doc', true),
    f('odt', 'OpenDocument', 'doc', true)
  ],
  slides: [f('pdf', 'Handout', 'pdf', true), f('pptx', 'PowerPoint', 'slides', true), f('odp', 'OpenDocument', 'slides', true)],
  data: [
    f('csv', 'Comma separated', 'table'),
    f('xlsx', 'Excel', 'table'),
    f('json', 'Structured', 'code'),
    f('tsv', 'Tab separated', 'table'),
    f('yaml', 'Config-friendly', 'code'),
    f('xml', 'Markup', 'code'),
    f('pdf', 'Printable (LibreOffice)', 'pdf', true)
  ]
}

/** What a document of a given extension can become without LibreOffice. */
const DOC_NATIVE: Record<string, string[]> = {
  md: ['pdf', 'html', 'txt'],
  markdown: ['pdf', 'html', 'txt'],
  txt: ['pdf', 'html', 'md'],
  html: ['pdf', 'txt'],
  htm: ['pdf', 'txt'],
  docx: ['pdf', 'html', 'txt', 'md'],
  doc: [],
  odt: [],
  rtf: []
}

const sameExt = (a: string, b: string) => a === b || (isJpeg(a) && isJpeg(b)) || (isTiff(a) && isTiff(b)) || (isYaml(a) && isYaml(b))
const isJpeg = (e: string) => e === 'jpg' || e === 'jpeg' || e === 'jfif'
const isTiff = (e: string) => e === 'tif' || e === 'tiff'
const isYaml = (e: string) => e === 'yaml' || e === 'yml'

function targetAllowed(cat: Category, srcExt: string, t: Fmt, caps: Caps): { ok: boolean; disabled?: boolean; hint?: string } {
  if (srcExt && sameExt(srcExt, t.ext)) {
    // same format is pointless, except jpg <-> jpeg which people do ask for
    if (!(isJpeg(srcExt) && isJpeg(t.ext) && srcExt !== t.ext)) return { ok: false }
  }
  if (cat === 'document') {
    if ((DOC_NATIVE[srcExt] ?? []).includes(t.ext)) return { ok: true }
    const officeSrc = ['docx', 'doc', 'odt', 'rtf'].includes(srcExt)
    if (officeSrc && ['pdf', 'docx', 'odt', 'txt', 'html'].includes(t.ext))
      return caps.libreOffice ? { ok: true } : { ok: true, disabled: true, hint: 'Install LibreOffice' }
    if (!srcExt) return { ok: !t.needsLO }
    return { ok: false }
  }
  if (cat === 'data' && t.ext === 'pdf' && !['xlsx', 'xls', 'ods', 'csv'].includes(srcExt) && srcExt) return { ok: false }
  if (t.needsLO && !caps.libreOffice) return { ok: true, disabled: true, hint: 'Install LibreOffice' }
  return { ok: true }
}

function fmtOptions(cat: Category, srcExt: string, caps: Caps): WheelOption[] {
  const list = (TARGETS as Record<string, Fmt[]>)[cat] ?? []
  const out: WheelOption[] = []
  for (const t of list) {
    const a = targetAllowed(cat, srcExt, t, caps)
    if (!a.ok) continue
    out.push({ id: `to:${t.ext}`, label: t.label, icon: t.icon, sub: a.hint ?? t.sub, disabled: a.disabled, hint: a.hint })
  }
  // animated GIF → video
  if (cat === 'image' && srcExt === 'gif') {
    out.push({ id: 'to:mp4', label: 'MP4', icon: 'video', sub: 'GIF to video' })
  }
  return out
}


const o = (id: string, label: string, icon: string, sub: string): WheelOption => ({ id, label, icon, sub })

const FOLDER_BATCH: WheelOption[] = [
  o('batch:image:jpg', 'All → JPG', 'image', 'Images inside'),
  o('batch:image:png', 'All → PNG', 'image', 'Images inside'),
  o('batch:image:webp', 'All → WEBP', 'image', 'Images inside'),
  o('batch:video:mp4', 'All → MP4', 'video', 'Videos inside'),
  o('batch:audio:mp3', 'All → MP3', 'audio', 'Audio inside'),
  o('batch:document:pdf', 'All → PDF', 'pdf', 'Docs inside')
]

/** One category for the whole selection, or null when it's mixed. */
function soleCategory(items: ItemInfo[]): Category | null {
  const cats = new Set(items.map((i) => i.category))
  return cats.size === 1 ? items[0].category : null
}

/**
 * Format conversions. `items` may come from MIME guesses (renderer, before
 * drop) or from real paths (main, after drop).
 */
export function convertOptions(items: ItemInfo[], caps: Caps): WheelOption[] {
  if (items.length === 0) return []
  const cat = soleCategory(items)
  if (cat === 'folder') return items.length === 1 ? [...FOLDER_BATCH] : []
  if (cat === 'archive' || cat === 'other' || cat === 'unknown') return []
  if (cat) {
    const exts = new Set(items.map((i) => i.ext))
    // intersect option lists across extensions so every file can do it
    let opts: WheelOption[] | null = null
    for (const e of exts) {
      const list = fmtOptions(cat, e, caps)
      opts = opts === null ? list : opts.filter((x) => list.some((y) => y.id === x.id))
    }
    const res = opts ?? []
    if (items.length > 1 && cat === 'image') res.push(o('combine:pdf', 'One PDF', 'pdf', 'Combine images'))
    if (items.length > 1 && cat === 'pdf') res.unshift(o('combine:pdf', 'Merge', 'pdf', 'Merge PDFs'))
    return res
  }
  // mixed selection
  const cats = new Set(items.map((i) => i.category))
  return [...cats].every((c) => c === 'image' || c === 'pdf') ? [o('combine:pdf', 'One PDF', 'pdf', 'Combine all')] : []
}

// ---------------------------------------------------------------------------
// Share catalog

export interface ShareTargetInfo {
  id: string
  label: string
  icon: string
  sub: string
}

export const SHARE_TARGETS: ShareTargetInfo[] = [
  { id: 'share:sheet', label: 'Share', icon: 'share', sub: 'Windows share' },
  { id: 'share:phone', label: 'Phone', icon: 'phone', sub: 'Scan QR on Wi-Fi' },
  { id: 'share:whatsapp', label: 'WhatsApp', icon: 'whatsapp', sub: 'Paste with Ctrl+V' },
  { id: 'share:telegram', label: 'Telegram', icon: 'telegram', sub: 'Paste with Ctrl+V' },
  { id: 'share:discord', label: 'Discord', icon: 'discord', sub: 'Paste with Ctrl+V' },
  { id: 'share:email', label: 'Email', icon: 'mail', sub: 'Attach to mail' },
  { id: 'share:bluetooth', label: 'Bluetooth', icon: 'bluetooth', sub: 'Send to device' },
  { id: 'share:onedrive', label: 'OneDrive', icon: 'cloud', sub: 'Copy to OneDrive' },
  { id: 'share:gdrive', label: 'Google Drive', icon: 'cloud', sub: 'Copy to Drive' },
  { id: 'share:dropbox', label: 'Dropbox', icon: 'cloud', sub: 'Copy to Dropbox' }
]

// ---------------------------------------------------------------------------
// The two-level wheel: 8 groups at fixed compass points, each with its options

export type Group = 'convert' | 'compress' | 'share' | 'copy' | 'organize' | 'info' | 'tools' | 'open'
export type Groups = Partial<Record<Group, WheelOption[]>>

export interface GroupInfo {
  id: Group
  label: string
  /** shown above the selected option in the hub */
  verb: string
  icon: string
  /** compass slot: 0 = north, clockwise in 45° steps */
  dir: number
}

export const GROUPS: GroupInfo[] = [
  { id: 'convert', label: 'Convert', verb: 'Convert to', icon: 'convert', dir: 0 },
  { id: 'compress', label: 'Compress', verb: 'Compress', icon: 'zip', dir: 1 },
  { id: 'share', label: 'Share', verb: 'Share to', icon: 'share', dir: 2 },
  { id: 'copy', label: 'Copy', verb: 'Copy', icon: 'copy', dir: 3 },
  { id: 'organize', label: 'Organize', verb: 'Organize', icon: 'folder', dir: 4 },
  { id: 'info', label: 'Info', verb: 'Info', icon: 'info', dir: 5 },
  { id: 'tools', label: 'Tools', verb: 'Tools', icon: 'tools', dir: 6 },
  { id: 'open', label: 'Open', verb: 'Open', icon: 'open', dir: 7 }
]

const PREFIX_GROUP: Record<string, Group> = {
  to: 'convert',
  combine: 'convert',
  batch: 'convert',
  pack: 'compress',
  arc: 'compress',
  shrink: 'compress',
  share: 'share',
  clip: 'copy',
  org: 'organize',
  info: 'info',
  img: 'tools',
  vid: 'tools',
  aud: 'tools',
  pdf: 'tools',
  data: 'tools',
  dir: 'tools',
  open: 'open',
  // links dragged from a browser
  lconv: 'convert',
  lshare: 'share',
  lcopy: 'copy',
  lorg: 'organize',
  linfo: 'info',
  ltool: 'tools',
  lopen: 'open'
}

export const groupOf = (id: string): Group => PREFIX_GROUP[id.split(':')[0]] ?? 'convert'

/** Operations that run instantly in the main process (no background job). */
export const isInstant = (id: string) => ['share', 'copy', 'info', 'open'].includes(groupOf(id))

const TOOLS: Partial<Record<Category, WheelOption[]>> = {
  image: [
    o('img:rotate-right', 'Rotate right', 'rotate', '90° clockwise'),
    o('img:rotate-left', 'Rotate left', 'rotate-left', '90° counter-clockwise'),
    o('img:mirror', 'Mirror', 'mirror', 'Flip left and right'),
    o('img:half', 'Half size', 'resize', '50% dimensions'),
    o('img:fit1080', 'Fit 1080p', 'resize', 'Max 1920×1080'),
    o('img:square', 'Square', 'crop', 'Centre crop'),
    o('img:bw', 'Black & white', 'contrast', 'Grayscale'),
    o('img:clean', 'Clean', 'shield', 'Strip GPS & metadata')
  ],
  video: [
    o('vid:mute', 'Mute', 'mute', 'Remove sound'),
    o('vid:rotate-right', 'Rotate right', 'rotate', '90° clockwise'),
    o('vid:rotate-left', 'Rotate left', 'rotate-left', '90° counter-clockwise'),
    o('vid:720p', '720p', 'resize', 'Smaller resolution'),
    o('vid:thumb', 'Thumbnail', 'image', 'Best frame as JPG'),
    o('vid:fast', '2× speed', 'speed', 'Time-lapse')
  ],
  audio: [
    o('aud:normalize', 'Normalize', 'volume', 'Even loudness'),
    o('aud:louder', 'Louder', 'volume', '+6 dB'),
    o('aud:mono', 'Mono', 'audio', 'Mix to one channel'),
    o('aud:trim', 'Trim silence', 'trim', 'Start and end')
  ],
  pdf: [
    o('pdf:split', 'Split', 'split', 'One PDF per page'),
    o('pdf:rotate', 'Rotate', 'rotate', 'All pages clockwise'),
    o('pdf:reverse', 'Reverse', 'reverse', 'Page order'),
    o('pdf:cover', 'Cover', 'image', 'First page as PNG')
  ],
  folder: [
    o('dir:list', 'List', 'text', 'Contents to TXT'),
    o('dir:dupes', 'Duplicates', 'copy', 'Find identical files'),
    o('dir:flat', 'Flatten', 'flat', 'All files in one folder')
  ]
}

function toolOptions(items: ItemInfo[]): WheelOption[] {
  const cat = soleCategory(items)
  if (!cat) return []
  if (cat === 'data') {
    const exts = new Set(items.map((i) => (i.ext === 'yml' ? 'yaml' : i.ext)))
    if (exts.size !== 1) return []
    const e = [...exts][0]
    if (e === 'json') return [o('data:pretty', 'Pretty', 'code', 'Indent nicely'), o('data:minify', 'Minify', 'code', 'One line, smallest')]
    if (e === 'yaml' || e === 'xml') return [o('data:pretty', 'Pretty', 'code', 'Indent nicely')]
    if (e === 'csv' || e === 'tsv') return [o('data:dedupe', 'Unique rows', 'table', 'Remove duplicates')]
    return []
  }
  if (cat === 'folder' && items.length > 1) return []
  return [...(TOOLS[cat] ?? [])]
}

function compressOptions(items: ItemInfo[]): WheelOption[] {
  const cat = soleCategory(items)
  const res: WheelOption[] = []
  if (cat === 'image') res.push(o('shrink:image', 'Smaller', 'resize', 'Lighter, same look'))
  if (cat === 'video') res.push(o('shrink:video', 'Smaller', 'resize', '720p, lighter file'))
  if (cat === 'audio') res.push(o('shrink:audio', 'Smaller', 'resize', 'MP3 96 kbps'))
  if (cat === 'archive') {
    res.push(o('arc:extract', 'Extract', 'unzip', 'Unpack here'))
    if (items.length === 1) res.push(o('arc:zip', 'As ZIP', 'zip', 'Re-pack as zip'), o('arc:7z', 'As 7Z', 'zip', 'Re-pack, smaller'))
    return res
  }
  res.push(o('pack:zip', 'ZIP', 'zip', 'Compress'), o('pack:7z', '7Z', 'zip', 'Compress more'))
  return res
}

const TEXTY = new Set(['md', 'markdown', 'txt', 'html', 'htm', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml'])

function copyOptions(items: ItemInfo[]): WheelOption[] {
  const one = items.length === 1 ? items[0] : null
  const res = [o('clip:file', items.length > 1 ? 'Files' : 'File', 'copy', 'Paste anywhere'), o('clip:path', 'Path', 'link', 'Full location'), o('clip:name', 'Name', 'text', 'File name only')]
  if (one?.category === 'image') res.splice(1, 0, o('clip:image', 'Image', 'image', 'Paste into chats & docs'))
  if (one && TEXTY.has(one.ext)) res.splice(1, 0, o('clip:text', 'Text', 'text', 'Contents as text'))
  if (one && one.category !== 'folder' && one.category !== 'unknown') res.push(o('clip:base64', 'Base64', 'code', 'Data URI'))
  return res
}

function organizeOptions(items: ItemInfo[]): WheelOption[] {
  const cat = soleCategory(items)
  const res = [o('org:desktop', 'Desktop', 'desktop', 'Move there'), o('org:documents', 'Documents', 'doc', 'Move there'), o('org:downloads', 'Downloads', 'download', 'Move there')]
  if (cat === 'image') res.push(o('org:pictures', 'Pictures', 'image', 'Move there'))
  if (cat === 'video') res.push(o('org:videos', 'Videos', 'video', 'Move there'))
  if (cat === 'audio') res.push(o('org:music', 'Music', 'audio', 'Move there'))
  res.push(o('org:duplicate', 'Duplicate', 'copy', 'Copy beside it'), o('org:date', 'Date name', 'calendar', 'Prefix YYYY-MM-DD'), o('org:folder', 'Into folder', 'folder', 'New folder around it'))
  return res
}

function infoOptions(items: ItemInfo[]): WheelOption[] {
  const res = [o('info:details', 'Details', 'info', 'Size, dimensions, length')]
  if (items.every((i) => i.category !== 'folder' && i.category !== 'unknown')) res.push(o('info:sha256', 'SHA-256', 'hash', 'Copy checksum'), o('info:md5', 'MD5', 'hash', 'Copy checksum'))
  res.push(o('info:properties', 'Properties', 'settings', 'Windows dialog'))
  return res
}

function openOptions(items: ItemInfo[]): WheelOption[] {
  const one = items.length === 1 ? items[0] : null
  const folder = one?.category === 'folder'
  const known = !!one && !folder && one.category !== 'unknown'
  const res = [o('open:default', 'Open', 'open', folder ? 'In Explorer' : 'Default app')]
  if (known) res.push(o('open:with', 'Open with…', 'open', 'Pick an app'))
  res.push(o('open:reveal', 'Explorer', 'folder', 'Show in folder'), o('open:terminal', 'Terminal', 'terminal', folder ? 'In this folder' : 'In its folder'))
  if (known && (TEXTY.has(one.ext) || one.category === 'other')) res.push(o('open:notepad', 'Notepad', 'text', 'Edit as text'))
  if (one && ['image', 'pdf', 'document'].includes(one.category)) res.push(o('open:print', 'Print', 'print', 'Send to printer'))
  return res
}

/** Every group's options for this selection. Groups with nothing to offer are left out. */
export function groupOptions(items: ItemInfo[], caps: Caps, share: WheelOption[]): Groups {
  const has = items.length > 0
  const g: Groups = {
    convert: convertOptions(items, caps),
    compress: has ? compressOptions(items) : [],
    share,
    copy: has ? copyOptions(items) : [],
    organize: has ? organizeOptions(items) : [],
    info: has ? infoOptions(items) : [],
    tools: toolOptions(items),
    open: has ? openOptions(items) : []
  }
  for (const k of Object.keys(g) as Group[]) if (!g[k]?.length) delete g[k]
  return g
}

// ---------------------------------------------------------------------------
// Links dragged from a browser (no file, just a URL)

export interface LinkInfo {
  url: string
  /** the link's text, if the browser sent it */
  title?: string
}

/** Only real web links: no javascript:, file:, data: … */
export function isWebLink(s: string): boolean {
  try {
    const u = new URL(s.trim())
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Query parameters that only track where a click came from. */
const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|igsh|yclid|_hsenc|_hsmi|mkt_tok|vero_id|oly_anon_id|oly_enc_id|rb_clickid|s_cid|ref_src|ref_url)$/i

/** The same link without tracking parameters (utm_*, fbclid, gclid …). */
export function cleanLink(url: string): string {
  try {
    const u = new URL(url)
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k)
    // YouTube share links: "si" is a tracking id
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(u.hostname)) u.searchParams.delete('si')
    return u.toString().replace(/\?$/, '')
  } catch {
    return url
  }
}

/** Every section's options for a dragged link. */
export function linkGroups(link: LinkInfo): Groups {
  const tracked = cleanLink(link.url) !== link.url
  const copy = [o('lcopy:url', 'Link', 'link', 'The address')]
  if (tracked) copy.push(o('lcopy:clean', 'Clean link', 'shield', 'Without tracking'))
  copy.push(o('lcopy:md', 'Markdown', 'code', '[title](link)'))
  if (link.title) copy.push(o('lcopy:title', 'Title', 'text', 'The link text'))
  return {
    convert: [o('lconv:pdf', 'PDF', 'pdf', 'Save the page as PDF')],
    share: [
      o('lshare:phone', 'Phone', 'phone', 'Scan to open it there'),
      o('lshare:whatsapp', 'WhatsApp', 'whatsapp', 'Send the link'),
      o('lshare:telegram', 'Telegram', 'telegram', 'Send the link'),
      o('lshare:email', 'Email', 'mail', 'Link in a new mail'),
      o('lshare:discord', 'Discord', 'discord', 'Paste with Ctrl+V')
    ],
    copy,
    organize: [
      o('lorg:download', 'Download', 'download', 'Save what it points to'),
      o('lorg:desktop', 'Desktop', 'desktop', 'Shortcut there'),
      o('lorg:documents', 'Documents', 'doc', 'Shortcut there')
    ],
    info: [o('linfo:details', 'Details', 'info', 'Type, size, site')],
    tools: [o('ltool:qr', 'QR code', 'icon', 'Image, copied + saved')],
    open: [o('lopen:browser', 'Open', 'open', 'Default browser')]
  }
}

/** Outer-ring pages: at most PAGE_SIZE per page, split evenly (14 → 7 + 7). */
export const PAGE_SIZE = 12
export function paginate(n: number): number[][] {
  if (!n) return []
  const count = Math.ceil(n / PAGE_SIZE)
  const size = Math.ceil(n / count)
  const pages: number[][] = []
  for (let k = 0; k < n; k += size) pages.push(Array.from({ length: Math.min(size, n - k) }, (_, x) => k + x))
  return pages
}

/** Short description of what's being dragged, for the hub. */
export function describeItems(items: ItemInfo[]): string {
  if (!items.length) return 'Files'
  if (items.length > 1) return `${items.length} items`
  const i = items[0]
  if (i.category === 'folder') return 'Folder'
  if (i.category === 'unknown') return 'Item'
  const noun: Partial<Record<Category, string>> = { image: 'image', video: 'video', audio: 'audio', pdf: 'document', document: 'document', slides: 'slides', data: 'data', archive: 'archive' }
  return i.ext ? `${i.ext.toUpperCase()} ${noun[i.category] ?? 'file'}` : 'File'
}
