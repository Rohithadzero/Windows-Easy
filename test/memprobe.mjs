// Memory + smoothness probe for the real app.
//   node test/memprobe.mjs [extra chromium switches…]
// Opens the dock once (drag mode → choose mode with a panel), closes it, waits
// for idle and reports Task Manager memory per process, plus the frame pacing
// of the dock's slide-in animation.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const root = path.resolve(import.meta.dirname, '..')
const tmp = path.join(root, 'test', '.tmp', 'memprobe')
rmSync(tmp, { recursive: true, force: true })
mkdirSync(tmp, { recursive: true })
const png = path.join(tmp, 'pic.png')
await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3a7' } }).png().toFile(png)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const extra = process.argv.slice(2)
const idleMs = Number(process.env.IDLE_MS ?? 8000)

const exe = process.env.E2E_EXE
const app = await electron.launch({
  ...(exe ? { executablePath: exe, args: [...extra, '--hidden'] } : { args: [...extra, path.join(root, 'out', 'main', 'index.js'), '--hidden'] }),
  cwd: root,
  env: { ...process.env, WINEASY_TEST: '1', WINEASY_IDLE_MS: process.env.WINEASY_IDLE_MS ?? '3000', WINEASY_PROFILE: path.join(tmp, 'profile') }
})
for (let i = 0; i < 60 && !(await app.evaluate(() => !!globalThis.__easy)); i++) await wait(200)
const rootPid = app.process().pid

/** Task Manager "Memory" (private working set) for every process of this app instance. */
function memory() {
  const ps = `
Add-Type -Namespace W -Name P -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct C { public uint cb; public uint f; public UIntPtr a,b,c,d,e,g,h,i,priv,pws; public ulong s; }
[DllImport("psapi.dll")] public static extern bool GetProcessMemoryInfo(IntPtr h, out C c, uint cb);
[DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, int p);
'@
$all = Get-CimInstance Win32_Process
$tree = @{ ${rootPid} = $true }
do { $n = $tree.Count; foreach ($p in $all) { if ($tree.ContainsKey([int]$p.ParentProcessId)) { $tree[[int]$p.ProcessId] = $true } } } while ($tree.Count -ne $n)
foreach ($p in $all) { if (-not $tree.ContainsKey([int]$p.ProcessId)) { continue }
  $t = if ($p.CommandLine -match '--type=([\\w-]+)') { $Matches[1] } else { 'main' }
  if ($p.CommandLine -match '--utility-sub-type=([\\w]+)') { $t += ':' + $Matches[1] }
  $h = [W.P]::OpenProcess(0x1000, $false, [int]$p.ProcessId); $c = New-Object W.P+C; $c.cb = [Runtime.InteropServices.Marshal]::SizeOf($c)
  [void][W.P]::GetProcessMemoryInfo($h, [ref]$c, $c.cb)
  '{0}|{1}' -f $t, [math]::Round([double]$c.pws.ToUInt64() / 1MB, 1) }`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' })
  const rows = out.trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('|')).map(([t, mb]) => [t, Number(mb)])
  return { rows, total: Math.round(rows.reduce((a, [, mb]) => a + mb, 0) * 10) / 10 }
}

const page = await (async () => {
  for (let i = 0; i < 60; i++) {
    const w = app.windows().find((p) => p.url().includes('dock.html'))
    if (w) return w
    await wait(100)
  }
})()

// frame pacing of the slide-in: rAF intervals for 700 ms after the dock opens
const watchFrames = () =>
  page.evaluate(() => {
    window.__frames = []
    window.easy.onDockOpen(() => {
      const t0 = performance.now()
      let last = t0
      const f = (now) => {
        window.__frames.push(now - last)
        last = now
        if (now - t0 < 700) requestAnimationFrame(f)
      }
      requestAnimationFrame(f)
    })
  })
await watchFrames()
await app.evaluate(() => globalThis.__easy.dock.openDrag())
await wait(900)
const frames = await page.evaluate(() => window.__frames.slice(2))
const cdp = await page.context().newCDPSession(page)
const b = await page.locator('[data-group="convert"]').boundingBox()
for (const type of ['dragEnter', 'dragOver', 'drop'])
  await cdp.send('Input.dispatchDragEvent', { type, x: b.x + b.width / 2, y: b.y + b.height / 2, data: { items: [], files: [png], dragOperationsMask: 1 } })
await wait(1200)
const active = memory()
await app.evaluate(() => globalThis.__easy.dock.close())
await wait(idleMs)
const idle = memory()

// cold start after the idle teardown: a drag starts, reaches the edge 250 ms later
const cold = await app.evaluate(async ({ BrowserWindow, screen }) => {
  const e = globalThis.__easy
  const wa = screen.getPrimaryDisplay().workArea
  const t0 = performance.now()
  e.dock.rearm()
  e.dock.warm()
  e.dock.prepare()
  void e.dock.peek()
  await new Promise((r) => setTimeout(r, 250))
  const t1 = performance.now()
  e.dock.checkEdge({ x: wa.x + wa.width - 5, y: wa.y + Math.round(wa.height / 2) })
  const dockWin = () => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('dock.html'))
  while (!(dockWin()?.isVisible() && e.dock.isOpen) && performance.now() - t1 < 5000) await new Promise((r) => setTimeout(r, 2))
  return { edgeToVisibleMs: Math.round(performance.now() - t1), sinceDragStartMs: Math.round(performance.now() - t0) }
})
await app.close()

const slow = frames.filter((f) => f > 20).length
const result = {
  switches: extra.join(' ') || '(default)',
  frames: { count: frames.length, slowOver20ms: slow, maxMs: Math.round(Math.max(...frames)), avgMs: Math.round((frames.reduce((a, b) => a + b, 0) / frames.length) * 10) / 10 },
  activeMB: active.total,
  idleMB: idle.total,
  coldStart: cold,
  idle: Object.fromEntries(idle.rows)
}
console.log(JSON.stringify(result, null, 1))
writeFileSync(path.join(tmp, 'result.json'), JSON.stringify(result))
