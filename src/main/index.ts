import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen, shell, Tray } from 'electron'
import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'
import { describeItems, groupOf, groupOptions, isInstant, type Groups } from '@shared/catalog'
import type { Settings, WheelCommit } from '@shared/ipc'
import { GlobalInput } from './input/globalInput'
import { WheelController } from './windows/wheel'
import { baseWebPrefs, isDev, loadPage, lockNavigation } from './windows/common'
import { getSettings, onSettings, setSettings } from './settings'
import { jobs } from './jobs'
import { detect } from './engine/detect'
import { findSoffice } from './engine/util'
import { runShare, shareOptions, type ShareUi } from './share'
import { stopLanServer } from './share/lanServer'
import { runAction } from './actions'

// Dev/test runs use their own ID: unpacked Electron creates a Start-menu shortcut to
// electron.exe for notifications, and sharing the ID would give the installed app's
// taskbar button the Electron icon.
app.setAppUserModelId(app.isPackaged ? 'com.windowseasy.app' : 'com.windowseasy.app.dev')
// automated tests run in their own profile so they never collide with an installed copy
if (process.env.WINEASY_TEST && process.env.WINEASY_PROFILE) app.setPath('userData', process.env.WINEASY_PROFILE)
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

const resource = (name: string) => (app.isPackaged ? path.join(process.resourcesPath, name) : path.join(app.getAppPath(), 'resources', name))
const TEST = !!process.env.WINEASY_TEST

let tray: Tray | null = null
let mainWin: BrowserWindow | null = null
let qrWin: BrowserWindow | null = null
let quitting = false
const input = new GlobalInput()

const caps = () => ({ libreOffice: !!findSoffice() })
const currentShare = () => shareOptions(getSettings().enabledShare)

// ------------------------------------------------------------------ actions

const ui: ShareUi = {
  toast(title, body) {
    if (Notification.isSupported()) new Notification({ title, body, silent: true, icon: resource('icon.png') }).show()
  },
  showQr(info) {
    showQr(info)
  }
}

/** Every group's options for these files, plus a short description for the hub. */
async function groupsFor(paths: string[]): Promise<{ groups: Groups; what: string }> {
  const items = await detect(paths)
  return { groups: groupOptions(items, caps(), currentShare()), what: describeItems(items) }
}

async function execute(c: WheelCommit, reopen?: (g: Groups, what: string, p: string[]) => void) {
  try {
    const group = groupOf(c.optionId)
    if (group === 'share') return await runShare(c.optionId, c.paths, ui)
    // the wheel guessed from the drag; make sure the option fits the real files
    const real = await groupsFor(c.paths)
    const match = real.groups[group]?.find((o) => o.id === c.optionId)
    if (!match || match.disabled) {
      if (match?.disabled) ui.toast(`${match.label} needs LibreOffice`, 'Install the free LibreOffice suite to enable Office conversions.')
      else if (reopen) reopen(real.groups, real.what, c.paths)
      else ui.toast('Not available', `That option doesn't fit ${path.basename(c.paths[0])}`)
      return
    }
    if (isInstant(c.optionId)) return await runAction(c.optionId, c.paths, ui)
    jobs.start(c.optionId, c.paths)
  } catch (e) {
    ui.toast('Something went wrong', (e as Error).message.slice(0, 200))
  }
}

const wheel = new WheelController({
  caps,
  shareOptions: currentShare,
  reduced: () => getSettings().effects === 'reduced',
  onCommit: (c, reopen) => void execute(c, reopen),
  setOpen: (open) => {
    input.wheelOpen = open
    // leftover scroll momentum shouldn't instantly reopen it
    if (!open) input.quiet(450)
  }
})

// ------------------------------------------------------------------ windows

const surface = () => (nativeTheme.shouldUseDarkColors ? { bg: '#0b0b0c', fg: '#f2f2f2' } : { bg: '#fafafa', fg: '#111111' })

function showMain() {
  if (mainWin && !mainWin.isDestroyed()) {
    if (mainWin.isMinimized()) mainWin.restore()
    mainWin.show()
    mainWin.focus()
    return
  }
  const s = surface()
  mainWin = new BrowserWindow({
    width: 1000,
    height: 680,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: 'Windows Easy',
    icon: resource('icon.png'),
    backgroundColor: s.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: s.bg, symbolColor: s.fg, height: 44 },
    webPreferences: baseWebPrefs()
  })
  lockNavigation(mainWin)
  loadPage(mainWin, 'index')
  mainWin.once('ready-to-show', () => mainWin?.show())
  mainWin.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      mainWin?.hide()
    }
  })
}

nativeTheme.on('updated', () => {
  if (!mainWin || mainWin.isDestroyed()) return
  const s = surface()
  mainWin.setBackgroundColor(s.bg)
  mainWin.setTitleBarOverlay({ color: s.bg, symbolColor: s.fg, height: 44 })
})

function showQr(info: { url: string; name: string; expires: number }) {
  const send = async () => {
    const QR = await import('qrcode')
    const qr = await QR.toDataURL(info.url, { margin: 1, width: 560, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#ffffff' } })
    qrWin?.webContents.send('qr:show', { ...info, qr })
  }
  if (qrWin && !qrWin.isDestroyed()) {
    send()
    qrWin.show()
    qrWin.focus()
    return
  }
  const c = screen.getCursorScreenPoint()
  const wa = screen.getDisplayNearestPoint(c).workArea
  const W = 360
  const H = 480
  qrWin = new BrowserWindow({
    width: W,
    height: H,
    x: Math.round(Math.min(Math.max(c.x - W / 2, wa.x + 8), wa.x + wa.width - W - 8)),
    y: Math.round(Math.min(Math.max(c.y - H / 2, wa.y + 8), wa.y + wa.height - H - 8)),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    alwaysOnTop: true,
    show: false,
    title: 'Send to phone',
    icon: resource('icon.png'),
    webPreferences: baseWebPrefs()
  })
  lockNavigation(qrWin)
  loadPage(qrWin, 'qr').then(() => send())
  qrWin.once('ready-to-show', () => qrWin?.show())
}

// ------------------------------------------------------------------ tray

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(resource('tray.png')))
  tray.setToolTip('Windows Easy: drag a file and roll the scroll wheel')
  const refresh = () => {
    const s = getSettings()
    tray!.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Windows Easy', click: showMain },
        { label: 'Choose files…', click: () => pickAndOpen() },
        { type: 'separator' },
        {
          label: 'Scroll while dragging opens the wheel',
          type: 'checkbox',
          checked: s.scrollToOpen,
          click: (m) => setSettings({ scrollToOpen: m.checked })
        },
        { label: 'Start with Windows', type: 'checkbox', checked: s.launchAtLogin, click: (m) => setSettings({ launchAtLogin: m.checked }) },
        { type: 'separator' },
        { label: 'Quit', click: () => quit() }
      ])
    )
  }
  refresh()
  onSettings(refresh)
  tray.on('click', showMain)
}

async function pickAndOpen() {
  const r = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] })
  if (r.canceled || !r.filePaths.length) return
  const g = await groupsFor(r.filePaths)
  wheel.openClick(r.filePaths, g.groups, g.what)
}

// ------------------------------------------------------------------ Send To menu

/** Adds "Windows Easy" to Explorer's right-click → Send to menu (no-drag fallback). */
function installSendTo() {
  const dir = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'SendTo')
  if (!existsSync(dir)) return
  // shortcuts from earlier versions
  for (const old of ['Windows Easy - Convert.lnk', 'Windows Easy - Share.lnk']) rmSync(path.join(dir, old), { force: true })
  const prefix = process.defaultApp ? `"${path.resolve(process.argv[1] ?? '.')}" ` : ''
  shell.writeShortcutLink(path.join(dir, 'Windows Easy.lnk'), 'create', {
    target: process.execPath,
    args: `${prefix}--wheel`,
    icon: app.isPackaged ? process.execPath : resource('icon.ico'),
    iconIndex: 0,
    description: 'Convert or share these files'
  })
}

function filesFromArgv(argv: string[]): { wheel: boolean; files: string[] } {
  const skip = new Set([process.execPath, path.resolve(app.getAppPath())].map((p) => p.toLowerCase()))
  const files = argv.slice(1).filter((a) => !a.startsWith('-') && existsSync(a) && !skip.has(path.resolve(a).toLowerCase()))
  return { wheel: argv.some((a) => a === '--wheel' || a.startsWith('--mode=')), files }
}

async function handleArgv(argv: string[]) {
  const { wheel: asWheel, files } = filesFromArgv(argv)
  if (asWheel && files.length) {
    const g = await groupsFor(files)
    wheel.openClick(files, g.groups, g.what)
  }
  else if (!argv.includes('--hidden')) showMain()
}

// ------------------------------------------------------------------ ipc

function registerIpc() {
  ipcMain.handle('jobs:list', () => jobs.list())
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => setSettings(patch))
  ipcMain.handle('caps:get', () => caps())
  ipcMain.handle('groups:for', (_e, paths: string[]) => groupsFor(paths))
  ipcMain.on('run', (_e, c: WheelCommit) => void execute(c))
  ipcMain.on('open-path', (_e, p: string) => void shell.openPath(p))
  ipcMain.on('reveal-path', (_e, p: string) => shell.showItemInFolder(p))
  ipcMain.handle('choose-folder', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.on('close-self', (e) => BrowserWindow.fromWebContents(e.sender)?.close())
  const broadcast = (channel: string, v: unknown) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, v)
  }
  jobs.on('job', (j) => broadcast('job', j))
  onSettings((s) => broadcast('settings', s))
}

function applySettings(s: Settings) {
  if (app.isPackaged && !TEST) app.setLoginItemSettings({ openAtLogin: s.launchAtLogin, args: ['--hidden'] })
}

function quit() {
  quitting = true
  input.stop()
  jobs.dispose()
  stopLanServer()
  app.quit()
}

// ------------------------------------------------------------------ boot

app.on('second-instance', (_e, argv) => void handleArgv(argv))
app.on('window-all-closed', () => {
  /* tray app: keep running */
})
app.on('before-quit', () => (quitting = true))

app.whenReady().then(async () => {
  registerIpc()
  applySettings(getSettings())
  onSettings(applySettings)
  buildTray()
  wheel.create()

  input.on('trigger', () => {
    if (getSettings().scrollToOpen) void wheel.openDrag()
  })
  input.on('tick', (d) => wheel.tick(d))
  input.on('release', () => wheel.released())
  input.on('escape', () => wheel.close())
  try {
    input.start()
  } catch (e) {
    dialog.showErrorBox('Windows Easy', `Could not start the mouse hook:\n${(e as Error).message}`)
  }

  try {
    if (!TEST) installSendTo()
  } catch {
    /* non-fatal */
  }
  if (isDev) console.log('[windows-easy] ready: drag a file and roll the scroll wheel')
  // automation hook for the Playwright e2e script (never set in normal use)
  if (TEST) Object.assign(globalThis, { __easy: { wheel, input, groupsFor, execute, jobs, showMain } })
  await handleArgv(process.argv)
})
