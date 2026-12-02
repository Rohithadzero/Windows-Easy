// End-to-end check of the real Electron app: drives the edge dock with
// synthetic drag events and real clicks/keys, runs real operations and
// screenshots every phase into test/.tmp/shots.
//   npm run e2e                                      (dev build)
//   E2E_EXE="…/Windows Easy.exe" node test/e2e.mjs   (packaged / installed build)
import { _electron as electron } from 'playwright'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { mkdirSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import mammoth from 'mammoth'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'

const root = path.resolve(import.meta.dirname, '..')
const shots = path.join(root, 'test', '.tmp', 'shots')
const work = path.join(root, 'test', '.tmp', 'e2e')
rmSync(shots, { recursive: true, force: true })
rmSync(work, { recursive: true, force: true })
// fresh settings every run (an aborted run must not leave the dock on another edge)
rmSync(path.join(root, 'test', '.tmp', 'profile'), { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
mkdirSync(work, { recursive: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (label, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${extra ? `  (${extra})` : ''}`)
  if (!ok) failures++
}

// a busy grey "desktop" for the glass to frost
const W = 1120
const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${W}">
<rect width="100%" height="100%" fill="#d9d9d9"/>
${Array.from({ length: 18 }, (_, i) => `<rect x="${(i * 97) % 1000}" y="${(i * 173) % 1050}" width="170" height="18" rx="9" fill="#${i % 2 ? '222' : 'fff'}" opacity=".7"/>`).join('')}
<text x="70" y="330" font-size="110" font-family="Segoe UI" font-weight="700" fill="#111">Desktop</text>
<circle cx="820" cy="790" r="160" fill="#111" opacity=".85"/></svg>`
const bgBuf = await sharp(Buffer.from(bgSvg)).jpeg().toBuffer()
const bgUrl = `data:image/jpeg;base64,${bgBuf.toString('base64')}`

const png = path.join(work, 'holiday.png')
await sharp(Buffer.from(bgSvg)).resize(300, 200).png().toFile(png)
// PDFs for the in-app engine: one with text, one scanned (picture only)
const reportPdf = path.join(work, 'report.pdf')
{
  const d = await PDFDocument.create()
  const f = await d.embedFont(StandardFonts.Helvetica)
  const pg = d.addPage([420, 300])
  pg.drawText('Quarterly Report', { x: 30, y: 250, size: 24, font: f })
  pg.drawText('Sales grew strongly this quarter.', { x: 30, y: 210, size: 11, font: f })
  writeFileSync(reportPdf, await d.save())
}
const scanPdf = path.join(work, 'scan.pdf')
{
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="420"><rect width="100%" height="100%" fill="#fff"/><text x="60" y="170" font-size="72" font-family="Arial">Scanned invoice 2026</text></svg>`
  const d = await PDFDocument.create()
  d.addPage([600, 210]).drawImage(await d.embedPng(await sharp(Buffer.from(svg)).png().toBuffer()), { x: 0, y: 0, width: 600, height: 210 })
  writeFileSync(scanPdf, await d.save())
}

// a tiny local web server for the link tests (no internet needed)
const site = http.createServer((req, res) => {
  if (req.url === '/report.pdf') {
    res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': readFileSync(reportPdf).length })
    return res.end(readFileSync(reportPdf))
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end('<!doctype html><title>Local news</title><h1>Local news page</h1><p>Printed by Windows Easy.</p>')
})
await new Promise((r) => site.listen(0, '127.0.0.1', r))
const siteUrl = `http://127.0.0.1:${site.address().port}`

const packaged = process.env.E2E_EXE
const app = await electron.launch({
  ...(packaged ? { executablePath: packaged, args: ['--hidden'] } : { args: [path.join(root, 'out', 'main', 'index.js'), '--hidden'] }),
  cwd: root,
  // the dock is torn down when idle; keep it for the whole run (memprobe.mjs covers teardown)
  env: { ...process.env, WINEASY_TEST: '1', WINEASY_IDLE_MS: '600000', WINEASY_PROFILE: path.join(root, 'test', '.tmp', 'profile') }
})
const errors = []
app.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
for (let i = 0; i < 60 && !(await app.evaluate(() => !!globalThis.__easy)); i++) await wait(200)

const findPage = async (part) => {
  for (let i = 0; i < 60; i++) {
    const w = app.windows().find((p) => p.url().includes(part))
    if (w) return w
    await wait(200)
  }
  throw new Error(`${part} window not found`)
}
const page = await findPage('dock.html')
page.on('pageerror', (e) => errors.push(e.message))
await page.waitForLoadState('domcontentloaded')

// the real mouse must not hover the dock while the test drives it
await app.evaluate(({ BrowserWindow }) => {
  BrowserWindow.getAllWindows()
    .find((x) => x.webContents.getURL().includes('dock.html'))
    .setIgnoreMouseEvents(true)
})
const toDock = (channel, v) =>
  app.evaluate(
    ({ BrowserWindow }, [ch, val]) => {
      BrowserWindow.getAllWindows()
        .find((x) => x.webContents.getURL().includes('dock.html'))
        .webContents.send(ch, val)
    },
    [channel, v]
  )
/** dock window bounds + the work area of the display it's on */
const geometry = () =>
  app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('dock.html'))
    const b = w.getBounds()
    return { b, wa: screen.getDisplayMatching(b).workArea, visible: w.isVisible() }
  })
const shot = async (name) => {
  const buf = await page.screenshot({ omitBackground: true })
  const m = await sharp(buf).metadata()
  await sharp(bgBuf).resize(m.width, m.height, { fit: 'cover' }).composite([{ input: buf, blend: 'over' }]).png().toFile(path.join(shots, `${name}.png`))
}
const dockOpen = () => app.evaluate(() => globalThis.__easy.dock.isOpen)
/** Synthetic drag event over an element (or the window centre), carrying a PNG (or text). */
const drag = (type, selector, kind = 'png') =>
  page.evaluate(
    ([type, selector, kind]) => {
      const dt = new DataTransfer()
      if (kind === 'png') dt.items.add(new File(['x'], 'holiday.png', { type: 'image/png' }))
      else dt.setData('text/plain', 'just some text')
      const el = selector ? document.querySelector(selector) : document.elementFromPoint(innerWidth / 2, innerHeight / 2)
      const r = el.getBoundingClientRect()
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, dataTransfer: dt }))
    },
    [type, selector, kind]
  )
const cdp = await page.context().newCDPSession(page)
/** A real drag (through Chromium's drag-and-drop pipeline) of real files onto a point in the dock window. */
const realDrag = async (type, x, y, files = [png]) =>
  cdp.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files, dragOperationsMask: 1 } })
const centreOf = async (selector) => {
  const b = await page.locator(selector).boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
const panelHead = async () => ({
  verb: (await page.locator('.panel-verb').innerText()).toUpperCase(),
  first: (await page.locator('.opt b').first().innerText()).trim()
})
const setSettings = (patch) => page.evaluate((p) => window.easy.setSettings(p), patch)

// ---------------------------------------------------------------- 0) responsiveness
// a file drag starting must not stall the main process (that's where the drag hook lands)
const stall = await app.evaluate(async () => {
  let max = 0
  let last = Date.now()
  const iv = setInterval(() => {
    const n = Date.now()
    max = Math.max(max, n - last - 5)
    last = n
  }, 5)
  globalThis.__easy.dock.prepare()
  await new Promise((r) => setTimeout(r, 1200))
  clearInterval(iv)
  return max
})
check('drag start (desktop snapshot) never stalls the main process', stall < 60, `max stall ${stall} ms`)
// the drag reaching the edge → dock window visible and sliding
const t0edge = Date.now()
const showMs = await app.evaluate(async ({ BrowserWindow, screen }) => {
  const e = globalThis.__easy
  const wa = screen.getPrimaryDisplay().workArea
  const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('dock.html'))
  e.dock.rearm()
  const t = performance.now()
  e.dock.checkEdge({ x: wa.x + wa.width - 5, y: wa.y + Math.round(wa.height / 2) })
  while (!w.isVisible() && performance.now() - t < 3000) await new Promise((r) => setTimeout(r, 1))
  return Math.round(performance.now() - t)
})
await page.waitForSelector('.dock.is-in', { timeout: 3000 })
const slideMs = Date.now() - t0edge
check('edge → dock window visible', showMs < 50, `${showMs} ms`)
check('edge → dock sliding in (renderer)', slideMs < 250, `${slideMs} ms incl. test overhead`)
await page.waitForSelector('.dock.has-bg', { timeout: 1500 }).catch(() => {})
const glass = await page.evaluate(() => document.querySelector('.dock')?.classList.contains('has-bg'))
await shot('0-dock-glass-real-desktop')
check('frosted glass gets the real desktop (off-thread snapshot)', !!glass)
await app.evaluate(() => globalThis.__easy.dock.close())
await wait(500)

// a real drag start: another process shows a "SysDragImage" window (as Explorer
// does at drag start); the app notices it with no hook of any kind
const dragsBefore = await app.evaluate(({ screen }) => {
  const wa = screen.getPrimaryDisplay().workArea
  // mid-screen, so the real cursor's position can't open the dock during this check
  globalThis.__easy.input.testCursor = { x: wa.x + Math.round(wa.width / 2), y: wa.y + Math.round(wa.height / 2) }
  globalThis.__easy.input.assumeButtonHeld = true
  return globalThis.__easy.input.drags
})
const fake = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'test', 'fake-drag-image.ps1'), '-Ms', '3000'], { stdio: 'ignore' })
let seen = null
for (let i = 0; i < 160 && !seen; i++) {
  seen = await app.evaluate(() => (globalThis.__easy.input.isDragging ? { via: globalThis.__easy.input.lastVia, drags: globalThis.__easy.input.drags } : null))
  if (!seen) await wait(50)
}
check("drag start seen from another process's drag image (no hook)", !!seen && seen.via === 'poll' && seen.drags === dragsBefore + 1, JSON.stringify(seen))
await wait(250)
check('…and the bar peeks', (await geometry()).visible && (await page.locator('.peek i').count()) === 1)
await app.evaluate(() => {
  globalThis.__easy.input.assumeButtonHeld = false
  globalThis.__easy.input.testCursor = null
})
await wait(150)
check('letting go ends the drag', !(await app.evaluate(() => globalThis.__easy.input.isDragging)))
await new Promise((r) => (fake.exitCode !== null ? r() : fake.on('exit', r)))
await wait(1400)

// a file drag starting anywhere: the bar peeks out of the edge twice, then hides again
await app.evaluate(() => globalThis.__easy.dock.peek())
await wait(300)
await shot('0b-peek')
const peekShown = await geometry()
const peekEl = await page.evaluate(() => {
  const i = document.querySelector('.peek i')
  return i ? { anim: getComputedStyle(i).animationName, opacity: Number(getComputedStyle(i).opacity) } : null
})
check('drag start: the bar peeks out of the edge', peekShown.visible && peekEl?.anim === 'peek-twice' && peekEl.opacity > 0.3 && !(await dockOpen()), JSON.stringify(peekEl))
await wait(1300)
check('…twice, then hides again', !(await geometry()).visible && !(await dockOpen()))
// a peek running into the edge turns into the dock
await app.evaluate(() => globalThis.__easy.dock.peek())
await wait(200)
await app.evaluate(({ screen }) => {
  const wa = screen.getPrimaryDisplay().workArea
  globalThis.__easy.dock.rearm()
  globalThis.__easy.dock.checkEdge({ x: wa.x + wa.width - 5, y: wa.y + Math.round(wa.height / 2) })
})
await wait(700)
check('peek → edge: the dock takes over', (await dockOpen()) && (await geometry()).visible && (await page.locator('.dock.is-in').count()) === 1)
await app.evaluate(() => globalThis.__easy.dock.close())
await wait(500)

// ---------------------------------------------------------------- 1) drag to the edge
await app.evaluate(() => globalThis.__easy.dock.openDrag())
await wait(60)
await toDock('dock:backdrop', bgUrl)
await drag('dragenter', '.strip')
await wait(1100)
await shot('1-dock-drag-right')
let g = await geometry()
check('dock slides in on the right edge, flush with it', g.visible && g.b.x + g.b.width === g.wa.x + g.wa.width && g.b.width === 136 + 340 && g.b.height === g.wa.height, JSON.stringify(g.b))
check('8 sections and "Drop here"', (await page.locator('.tile').count()) === 8 && (await page.locator('.hdr-tx').innerText()).includes('Drop here'))

await drag('dragover', '[data-group="convert"]')
await wait(500)
const scale = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('[data-group="convert"]')).transform).a)
await shot('2-dock-magnify')
check('dragging over a tile highlights and magnifies it', (await page.locator('[data-group="convert"].hot').count()) === 1 && scale > 1.3, `scale ${scale.toFixed(2)}`)

// a real file dropped just beside the Convert tile: the nearest section opens with the real options
const [cx, cy] = await centreOf('[data-group="convert"]')
await realDrag('dragEnter', cx + 4, cy + 30)
await realDrag('dragOver', cx + 4, cy + 30)
await realDrag('drop', cx + 4, cy + 30)
const t0 = Date.now()
for (let i = 0; i < 40 && !(await page.locator('.panel-verb').count()); i++) await wait(25)
const panelMs = Date.now() - t0
await wait(450)
await shot('3-dock-choose-convert')
let h = await panelHead()
g = await geometry()
check('a real drop opens the nearest section (Convert) with the real options', h.verb === 'CONVERT TO' && h.first === 'JPG' && (await page.locator('.panel-what').innerText()) === 'PNG image', `${h.verb} / ${h.first}`)
check('its options appear right after the drop', panelMs < 400, `${panelMs} ms`)
check('dropping never resizes the window', g.b.width === 136 + 340 && g.b.x + g.b.width === g.wa.x + g.wa.width, JSON.stringify(g.b))

await page.keyboard.press('ArrowDown')
await wait(150)
check('arrow keys move through the options', (await page.evaluate(() => document.activeElement?.textContent ?? '')).includes('JPEG'))

await page.hover('[data-group="tools"]')
await wait(700)
await shot('4-dock-tools')
h = await panelHead()
check('hovering Tools slides out its options', h.verb === 'TOOLS' && h.first === 'Rotate right', `${h.verb} / ${h.first}`)
await page.click('.opt:has-text("Rotate right")')
await wait(250)
await shot('5-dock-launch')
const rotated = path.join(work, 'holiday (rotated).png')
for (let i = 0; i < 50 && !existsSync(rotated); i++) await wait(200)
check('clicking an option runs it: holiday (rotated).png', existsSync(rotated) && (await sharp(rotated).metadata()).width === 200)
await wait(600)
check('the dock slides away after running', (await dockOpen()) === false)
await wait(400)

// a drag that wanders past the strip (toward the screen centre) counts as leaving
await app.evaluate(() => globalThis.__easy.dock.openDrag())
await wait(600)
const [sx, sy] = await centreOf('[data-group="share"]')
await realDrag('dragEnter', sx, sy)
await realDrag('dragOver', sx, sy)
await wait(100)
await realDrag('dragOver', sx - 250, sy)
await wait(600)
check('dragging past the strip slides the dock away', (await dockOpen()) === false)
await realDrag('dragCancel', sx - 250, sy).catch(() => {})
await wait(400)

// dragging text (not a file) closes the dock straight away
await app.evaluate(() => globalThis.__easy.dock.openDrag())
await wait(150)
await drag('dragenter', '.strip', 'text')
await wait(400)
check('a text drag closes the dock', (await dockOpen()) === false)
await wait(400)

// Esc closes it in choose mode
await app.evaluate(async (_e, p) => {
  const e = globalThis.__easy
  const r = await e.groupsFor([p])
  await e.dock.openChoose([p], r.groups, r.what)
}, png)
await wait(700)
await page.keyboard.press('Escape')
await wait(300)
check('Esc closes the dock', (await dockOpen()) === false)
await wait(400)

// ---------------------------------------------------------------- 2) other edges
for (const edge of ['left', 'top']) {
  await setSettings({ dockEdge: edge })
  await wait(100)
  await app.evaluate(() => globalThis.__easy.dock.openDrag())
  await wait(60)
  await toDock('dock:backdrop', bgUrl)
  await wait(1100)
  g = await geometry()
  const hugs = edge === 'left' ? g.b.x === g.wa.x && g.b.width === 136 + 340 : g.b.y === g.wa.y && g.b.height === 136 + 540 && g.b.width === g.wa.width
  await shot(`6-dock-drag-${edge}`)
  check(`dock hugs the ${edge} edge`, hugs, JSON.stringify(g.b))
  await page.evaluate((p) => window.easy.dockCommit({ optionId: '', paths: [p], group: 'share' }), png)
  await wait(1000)
  await shot(`7-dock-choose-${edge}`)
  h = await panelHead()
  check(`${edge}: dropped on Share opens Share`, h.verb === 'SHARE TO', h.verb)
  await app.evaluate(() => globalThis.__easy.dock.close())
  await wait(500)
}
await setSettings({ dockEdge: 'right' })

// ---------------------------------------------------------------- 2b) a link dragged from a browser
await setSettings({ outputMode: 'folder', outputFolder: work })
await app.evaluate(() => globalThis.__easy.dock.openDrag())
await wait(600)
const linkUrl = `${siteUrl}/story?id=7&utm_source=feed&fbclid=xyz`
/** what Chrome/Edge put on a link drag: the address and the link as HTML */
const linkItems = [
  { mimeType: 'text/uri-list', data: linkUrl },
  { mimeType: 'text/plain', data: linkUrl },
  { mimeType: 'text/html', data: `<a href="${linkUrl}">Local news page</a>` }
]
const [lx, ly] = await centreOf('[data-group="copy"]')
for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: lx, y: ly, data: { items: linkItems, dragOperationsMask: 1 } })
for (let i = 0; i < 40 && !(await page.locator('.panel-verb').count()); i++) await wait(25)
await wait(450)
await shot('8-dock-link-copy')
h = await panelHead()
check('a link drag is accepted and opens with link options', (await dockOpen()) && h.verb === 'COPY' && h.first === 'Link', `${h.verb} / ${h.first}`)
check('the dock shows the link title', (await page.locator('.hdr-tx').innerText()) === 'Local news page')
await page.click('.opt:has-text("Clean link")')
await wait(400)
check('Copy → Clean link drops the tracking', (await app.evaluate(({ clipboard }) => clipboard.readText())) === `${siteUrl}/story?id=7`)
await wait(500)
const runLink = (optionId, url = linkUrl, title = 'Local news page') => app.evaluate((_e, a) => globalThis.__easy.execute({ optionId: a.optionId, paths: [], link: { url: a.url, title: a.title } }), { optionId, url, title })
await runLink('ltool:qr')
check('Tools → QR code saves an image', existsSync(path.join(work, 'Local news page (QR).png')))
await runLink('lconv:pdf')
const pagePdf = path.join(work, 'Local news page.pdf')
check('Convert → PDF prints the web page', existsSync(pagePdf) && readFileSync(pagePdf).toString('latin1', 0, 4) === '%PDF')
await runLink('lorg:download', `${siteUrl}/report.pdf`, 'Report')
check('Organize → Download saves the linked file', existsSync(path.join(work, 'report.pdf')) || readdirSync(work).some((f) => /^report \(\d\)\.pdf$/.test(f)))
await setSettings({ outputMode: 'beside' })

// ---------------------------------------------------------------- 3) PDFs inside the real engine process
const runJob = async (optionId, file, titled = optionId.split(':')[1].toUpperCase()) => {
  const before = (await app.evaluate(() => globalThis.__easy.jobs.list())).length
  await app.evaluate((_e, a) => globalThis.__easy.execute({ optionId: a.optionId, paths: [a.file] }), { optionId, file })
  for (let i = 0; i < 120; i++) {
    const list = await app.evaluate(() => globalThis.__easy.jobs.list())
    const j = list.length > before ? list.find((x) => x.inputs[0] === file && x.state !== 'running' && x.title.includes(titled)) : null
    if (j) return j
    await wait(250)
  }
  return null
}
let job = await runJob('to:txt', reportPdf)
check('PDF → TXT works in the app', job?.state === 'done' && readFileSync(job.outputs[0], 'utf8').includes('Quarterly Report'), job?.error ?? '')
job = await runJob('to:docx', reportPdf)
const docxHtml = job?.state === 'done' ? (await mammoth.convertToHtml({ path: job.outputs[0] })).value : ''
check('PDF → Word (DOCX) works in the app, no LibreOffice', docxHtml.includes('<h1>Quarterly Report</h1>'), job?.error ?? docxHtml.slice(0, 80))
job = await runJob('to:txt', scanPdf)
check('scanned PDF → TXT is read with Windows OCR', job?.state === 'done' && readFileSync(job.outputs[0], 'utf8').includes('Scanned invoice'), job?.error ?? '')
job = await runJob('to:png', reportPdf)
check('PDF → PNG renders in the app', job?.state === 'done' && existsSync(job.outputs[0]) && (await sharp(job.outputs[0]).metadata()).width === 840, job?.error ?? '')
job = await runJob('pdf:cover', reportPdf, 'cover')
check('PDF → Cover renders in the app', job?.state === 'done' && existsSync(job.outputs[0]), job?.error ?? '')

// ---------------------------------------------------------------- 4) other operations end to end
await app.evaluate(async (_e, p) => globalThis.__easy.execute({ optionId: 'to:webp', paths: [p] }), png)
await app.evaluate(async (_e, p) => globalThis.__easy.execute({ optionId: 'shrink:image', paths: [p] }), png)
for (let i = 0; i < 50 && !(existsSync(path.join(work, 'holiday.webp')) && existsSync(path.join(work, 'holiday (small).png'))); i++) await wait(200)
check('convert → webp and compress → smaller', existsSync(path.join(work, 'holiday.webp')) && existsSync(path.join(work, 'holiday (small).png')))

await app.evaluate(async (_e, p) => globalThis.__easy.execute({ optionId: 'clip:path', paths: [p] }), png)
check('Copy → Path puts the path on the clipboard', (await app.evaluate(({ clipboard }) => clipboard.readText())) === png)
await app.evaluate(async (_e, p) => globalThis.__easy.execute({ optionId: 'info:sha256', paths: [p] }), png)
const sha = createHash('sha256').update(readFileSync(png)).digest('hex')
check('Info → SHA-256 copies the checksum', (await app.evaluate(({ clipboard }) => clipboard.readText())) === sha)
await app.evaluate(async (_e, p) => globalThis.__easy.execute({ optionId: 'clip:image', paths: [p] }), png)
const types = await app.evaluate(async ({ clipboard }) => (await clipboard.read()).flatMap((i) => i.types))
check('Copy → Image puts a bitmap on the clipboard', types.some((t) => t.startsWith('image/')), types.join(','))

// ---------------------------------------------------------------- 5) main window
await app.evaluate(() => globalThis.__easy.showMain())
const main = await findPage('index.html')
main.on('pageerror', (e) => errors.push(e.message))
await main.waitForSelector('.dropzone')
await wait(1000)
await main.screenshot({ path: path.join(shots, '9-main-home.png') })
const legend = await main.locator('.legend-tile').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))
check('home shows the dock legend on one row', legend.length === 8 && Math.max(...legend) - Math.min(...legend) < 16, legend.join(','))
// drop a real file on the home page: the inline dock appears, fitted to the window
const mcdp = await main.context().newCDPSession(main)
const zone = await main.locator('.dropzone').boundingBox()
for (const type of ['dragEnter', 'dragOver', 'drop'])
  await mcdp.send('Input.dispatchDragEvent', { type, x: zone.x + zone.width / 2, y: zone.y + 120, data: { items: [], files: [png], dragOperationsMask: 1 } })
await wait(1200)
await main.hover('.dock.inline [data-group="tools"]')
await wait(700)
await main.screenshot({ path: path.join(shots, '9b-main-inline-dock.png') })

const fits = await main.evaluate(() => {
  const s = document.querySelector('.dock.inline .strip').getBoundingClientRect()
  const z = document.querySelector('.dropzone').getBoundingClientRect()
  return s.left >= z.left && s.right <= z.right
})
check('home: dropping a file shows the inline dock, inside the window', fits && (await main.locator('.dock.inline .panel-verb').innerText()).toUpperCase() === 'TOOLS')
// and a link dropped on the home page
await main.click('.icon-btn[title="Clear"]')
await wait(300)
const zone2 = await main.locator('.dropzone').boundingBox()
for (const type of ['dragEnter', 'dragOver', 'drop'])
  await mcdp.send('Input.dispatchDragEvent', { type, x: zone2.x + zone2.width / 2, y: zone2.y + 120, data: { items: linkItems, dragOperationsMask: 1 } })
await wait(900)
check('home: a dropped link gets the link dock', (await main.locator('.files span').innerText()) === 'Local news page' && (await main.locator('.dock.inline [data-group="convert"]').count()) === 1)
await main.click('.nav:has-text("Activity")')
await wait(900)
await main.screenshot({ path: path.join(shots, '10-main-activity.png') })
check('activity lists the jobs', (await main.locator('.job.done').count()) >= 3)

console.log('files:', readdirSync(work).join(', '))
check('no renderer errors', errors.length === 0, errors.join(' | '))
await app.close()
site.close()
process.exit(failures ? 1 : 0)
