// Phone sharing without the internet: a tiny HTTP server on the local network.
// Each share gets an unguessable token URL that expires.
import http from 'node:http'
import { createReadStream, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { escapeHtml } from '../engine/util'

interface Share {
  token: string
  files: { name: string; path: string; size: number }[]
  expires: number
  downloadsLeft: number
}

const shares = new Map<string, Share>()
let server: http.Server | null = null
let port = 0

const TTL_MS = 15 * 60 * 1000
const MAX_DOWNLOADS = 20

/** Best LAN IPv4: skip loopback, virtual switches, VPN-ish adapters. */
export function lanAddress(): string {
  const ifs = os.networkInterfaces()
  const scored: { ip: string; score: number }[] = []
  for (const [name, addrs] of Object.entries(ifs)) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue
      let score = 0
      if (/^192\.168\./.test(a.address)) score += 3
      else if (/^10\./.test(a.address)) score += 2
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) score += 1
      else if (/^169\.254\./.test(a.address)) score -= 5
      if (/wi-?fi|wlan|wireless/i.test(name)) score += 2
      if (/ethernet/i.test(name) && !/vethernet/i.test(name)) score += 1
      if (/vethernet|virtual|vmware|vbox|hyper-v|wsl|tailscale|zerotier|vpn|loopback/i.test(name)) score -= 4
      scored.push({ ip: a.address, score })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  return scored[0]?.ip ?? '127.0.0.1'
}

const fmtSize = (n: number) =>
  n > 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`

function page(s: Share): string {
  const items = s.files
    .map(
      (f, i) =>
        `<a class="f" href="/s/${s.token}/${i}" download><span class="n">${escapeHtml(f.name)}</span><span class="z">${fmtSize(f.size)}</span><span class="d">↓</span></a>`
    )
    .join('')
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Windows Easy · ${s.files.length} file${s.files.length > 1 ? 's' : ''}</title><style>
:root{color-scheme:light dark;--bg:#fafafa;--card:#fff;--line:#e4e4e4;--row:#f2f2f2;--text:#111;--soft:#666;--fill:#111;--on:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0b0b0c;--card:#151516;--line:#29292b;--row:#1c1c1e;--text:#f2f2f2;--soft:#a1a1a6;--fill:#f2f2f2;--on:#111}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;font:16px/1.4 -apple-system,"Segoe UI",system-ui,sans-serif;color:var(--text);
background:var(--bg);display:flex;align-items:center;justify-content:center;padding:20px}
.card{width:100%;max-width:440px;padding:20px;border-radius:24px;background:var(--card);border:1px solid var(--line)}
h1{font-size:19px;margin:2px 4px 14px;font-weight:600}p{color:var(--soft);font-size:13px;margin:14px 4px 0}
.f{display:flex;align-items:center;gap:10px;padding:13px 14px;margin:6px 0;border-radius:16px;color:var(--text);text-decoration:none;
background:var(--row);transition:transform .4s cubic-bezier(.32,1.45,.5,1)}.f:active{transform:scale(.97);transition-duration:.1s}
.n{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.z{color:var(--soft);font-size:13px}.d{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:var(--fill);color:var(--on)}
</style></head><body><div class="card"><h1>Shared from your PC</h1>${items}<p>Link works on this Wi-Fi for 15 minutes.</p></div></body></html>`
}

function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  const m = /^\/s\/([A-Za-z0-9_-]{16,})(?:\/(\d+))?\/?$/.exec(req.url?.split('?')[0] ?? '')
  const s = m ? shares.get(m[1]) : undefined
  if (!s || s.expires < Date.now() || s.downloadsLeft <= 0) {
    if (s) shares.delete(s.token)
    res.writeHead(404, { 'content-type': 'text/plain' })
    return res.end('This link has expired.')
  }
  const idx = m![2]
  if (idx === undefined) {
    // single file: straight download; otherwise a list
    if (s.files.length > 1) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(page(s))
    }
  }
  const f = s.files[Number(idx ?? 0)]
  if (!f) {
    res.writeHead(404)
    return res.end()
  }
  s.downloadsLeft--
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': f.size,
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    'cache-control': 'no-store'
  })
  createReadStream(f.path).pipe(res)
}

async function ensureServer(): Promise<number> {
  if (server && port) return port
  server = http.createServer(handle)
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject)
    server!.listen(0, '0.0.0.0', () => resolve())
  })
  port = (server.address() as { port: number }).port
  return port
}

/** Register files (already zipped if they were folders) and get a phone URL. */
export async function shareOnLan(files: string[], host = lanAddress()): Promise<{ url: string; expires: number }> {
  const p = await ensureServer()
  const token = randomBytes(18).toString('base64url')
  const list = await Promise.all(files.map(async (f) => ({ name: path.basename(f), path: f, size: (await fs.stat(f)).size })))
  const expires = Date.now() + TTL_MS
  shares.set(token, { token, files: list, expires, downloadsLeft: MAX_DOWNLOADS })
  setTimeout(() => shares.delete(token), TTL_MS + 1000).unref()
  return { url: `http://${host}:${p}/s/${token}`, expires }
}

export function stopLanServer() {
  server?.close()
  server = null
  port = 0
  shares.clear()
}
