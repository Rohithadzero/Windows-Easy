// End-to-end check of the real Electron app: drives the two-level wheel with
// synthetic drag events (compass gesture + scroll), runs real operations and
// screenshots every phase into test/.tmp/shots.
//   npm run e2e                                      (dev build)
//   E2E_EXE="…/Windows Easy.exe" node test/e2e.mjs   (packaged / installed build)
import { _electron as electron } from 'playwright'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { mkdirSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const shots = path.join(root, 'test', '.tmp', 'shots')
const work = path.join(root, 'test', '.tmp', 'e2e')
rmSync(shots, { recursive: true, force: true })
rmSync(work, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
mkdirSync(work, { recursive: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (label, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${extra ? `  (${extra})` : ''}`)
  if (!ok) failures++
}

// a busy grey "desktop" for the wheel to refract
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

const packaged = process.env.E2E_EXE
const app = await electron.launch({
  ...(packaged ? { executablePath: packaged, args: ['--hidden'] } : { args: [path.join(root, 'out', 'main', 'index.js'), '--hidden'] }),
  cwd: root,
  env: { ...process.env, WINEASY_TEST: '1', WINEASY_PROFILE: path.join(root, 'test', '.tmp', 'profile') }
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
const page = await findPage('wheel.html')
page.on('pageerror', (e) => errors.push(e.message))
await page.waitForLoadState('domcontentloaded')

// the real mouse must not hover-select while the test drives the wheel
await app.evaluate(({ BrowserWindow }) => {
  BrowserWindow.getAllWindows()
    .find((x) => x.webContents.getURL().includes('wheel.html'))
    .setIgnoreMouseEvents(true)
})
const toWheel = (channel, v) =>
  app.evaluate(
    ({ BrowserWindow }, [ch, val]) => {
      BrowserWindow.getAllWindows()
        .find((x) => x.webContents.getURL().includes('wheel.html'))
        .webContents.send(ch, val)
    },
    [channel, v]
  )
const shot = async (name) => {
  const buf = await page.screenshot({ omitBackground: true })
  const m = await sharp(buf).metadata()
  await sharp(bgBuf).resize(m.width, m.height).composite([{ input: buf, blend: 'over' }]).png().toFile(path.join(shots, `${name}.png`))
}
const hub = async () => ({
  verb: (await page.locator('.lw-mode').innerText()).toUpperCase(),
  label: (await page.locator('.lw-hub > div:nth-child(2)').innerText()).trim()
})
/** Synthetic drag event at an offset from the wheel centre, carrying a PNG (or text). */
const drag = (type, dx, dy, kind = 'png') =>
  page.evaluate(
    ([type, dx, dy, kind]) => {
      const dt = new DataTransfer()
      if (kind === 'png') dt.items.add(new File(['x'], 'holiday.png', { type: 'image/png' }))
      else dt.setData('text/plain', 'just some text')
      const x = innerWidth / 2 + dx
      const y = innerHeight / 2 + dy
      document.elementFromPoint(x, y)?.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }))
    },
    [type, dx, dy, kind]
  )
const glide = async (dx, dy, steps = 6) => {
  for (let i = 1; i <= steps; i++) {
    await drag('dragover', (dx * i) / steps, (dy * i) / steps)
    await wait(16)
  }
}
const wheelOpen = () => app.evaluate(() => globalThis.__easy.input.wheelOpen)

// ---------------------------------------------------------------- 1) drag flow
await app.evaluate(() => globalThis.__easy.wheel.openDrag())
await wait(80)
await toWheel('wheel:backdrop', bgUrl)
await drag('dragenter', 0, 0)
await wait(800)
await shot('1-inner-compass')
let h = await hub()
check('drag learns the file and shows the compass', h.verb === 'PNG IMAGE' && h.label === 'Move to choose', `${h.verb} / ${h.label}`)

await glide(0, -90) // push north
await wait(130)
await shot('2-outer-pouring')
await wait(700)
await shot('3-convert-ring')
h = await hub()
check('pushing north opens Convert', h.verb === 'CONVERT TO' && h.label === 'JPG', `${h.verb} / ${h.label}`)

for (let i = 0; i < 3; i++) {
  await toWheel('wheel:tick', 1)
  await wait(i === 0 ? 80 : 50)
  if (i === 0) await shot('4-droplet-stretch')
}
await wait(900)
await shot('5-settled')
h = await hub()
check('3 scroll notches → AVIF', h.label === 'AVIF', h.label)

await glide(90, 0, 8) // swing over to east
await wait(900)
await shot('6-share-ring')
h = await hub()
check('pushing east switches to Share', h.verb === 'SHARE TO' && h.label === 'Share', `${h.verb} / ${h.label}`)

await glide(-90, 0, 10) // all the way west
await wait(900)
await shot('7-tools-ring')
h = await hub()
check('pushing west switches to Tools', h.verb === 'TOOLS' && h.label === 'Rotate right', `${h.verb} / ${h.label}`)
await glide(-60, 90, 6) // south-west = Info
await wait(700)
h = await hub()
check('south-west is Info', h.verb === 'INFO', h.verb)
await app.evaluate(() => globalThis.__easy.wheel.close())
await wait(400)

// scrolling before choosing a direction opens the most likely section
await app.evaluate(() => globalThis.__easy.wheel.openDrag())
await drag('dragenter', 0, 0)
await wait(300)
await toWheel('wheel:tick', 1)
await wait(700)
h = await hub()
check('a notch with no direction opens Convert', h.verb === 'CONVERT TO' && h.label === 'JPG', `${h.verb} / ${h.label}`)
await app.evaluate(() => globalThis.__easy.wheel.close())
await wait(400)

// dragging text (not a file) closes the wheel straight away
await app.evaluate(() => globalThis.__easy.wheel.openDrag())
await wait(150)
await drag('dragenter', 0, 0, 'text')
await wait(400)
check('a text drag closes the wheel', (await wheelOpen()) === false)

// ---------------------------------------------------------------- 2) click mode → real job
await app.evaluate(async (_e, p) => {
  const g = globalThis.__easy
  const r = await g.groupsFor([p])
  await g.wheel.openClick([p], r.groups, r.what)
}, png)
await wait(700)
await page.mouse.move(280 - 100, 280) // inner ring, west = Tools
await wait(500)
await page.mouse.move(280 - 201, 282) // outer ring, first tool
await wait(600)
await shot('8-click-tools')
h = await hub()
check('click mode: hover west → Tools → Rotate right', h.verb === 'TOOLS' && h.label === 'Rotate right', `${h.verb} / ${h.label}`)
await page.mouse.click(280 - 201, 282)
const rotated = path.join(work, 'holiday (rotated).png')
for (let i = 0; i < 50 && !existsSync(rotated); i++) await wait(200)
check('clicking runs it: holiday (rotated).png', existsSync(rotated) && (await sharp(rotated).metadata()).width === 200)

// ---------------------------------------------------------------- 3) other operations end to end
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

// ---------------------------------------------------------------- 4) main window
await app.evaluate(() => globalThis.__easy.showMain())
const main = await findPage('index.html')
main.on('pageerror', (e) => errors.push(e.message))
await main.waitForSelector('.dropzone')
await wait(1000)
await main.screenshot({ path: path.join(shots, '9-main-home.png') })
check('home shows the compass legend', (await main.locator('.compass-cell').count()) === 8)
await main.click('.nav:has-text("Activity")')
await wait(900)
await main.screenshot({ path: path.join(shots, '10-main-activity.png') })
check('activity lists the jobs', (await main.locator('.job.done').count()) >= 3)

console.log('files:', readdirSync(work).join(', '))
check('no renderer errors', errors.length === 0, errors.join(' | '))
await app.close()
process.exit(failures ? 1 : 0)
