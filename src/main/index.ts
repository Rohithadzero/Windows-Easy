import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen, shell, Tray } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describeItems, groupOf, groupOptions, hostOf, isInstant, linkGroups, type Groups } from '@shared/catalog'
import type { DockCommit, DockEdge, Settings } from '@shared/ipc'
import { GlobalInput } from './input/globalInput'
import { DockController } from './windows/dock'
import { baseWebPrefs, isDev, loadPage, lockNavigation } from './windows/common'
import { getSettings, onSettings, setSettings } from './settings'
import { jobs } from './jobs'
import { detect } from './engine/detect'
import { findSoffice } from './engine/util'
import { runShare, shareOptions, type ShareUi } from './share'
import { stopLanServer } from './share/lanServer'
import { runAction } from './actions'
import { runLink } from './link'
import { optOutOfPowerThrottling } from './input/win32'
import { diag } from './diag'

// Chromium's native occlusion tracking sometimes decides the freshly shown (transparent,
// always-on-top) dock is still hidden and stops painting it until something wakes it,
// so the dock showed up seconds late or not at all. It's a tray app with a few small
// windows: always paint them.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
// Software rendering, in-process: no separate GPU process (it held 85–140 MB doing
// nothing), and measured smoother for the small transparent dock than GPU compositing
// (64 frames in 700 ms, worst 25 ms, vs. 14 frames and a 226 ms hitch).
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('in-process-gpu')

// Dev/test runs use their own ID: unpacked Electron creates a Start-menu shortcut to
// electron.exe for notifications, and sharing the ID would give the installed app's
// taskbar button the Electron icon.
// Automated test runs get their own ID too: Electron rewrites the Start-menu shortcut
// of whatever ID shows a notification, and a test run must never touch the real one.
app.setAppUserModelId(process.env.WINEASY_TEST ? 'com.windowseasy.app.test' : app.isPackaged ? 'com.windowseasy.app' : 'com.windowseasy.app.dev')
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
    // automated tests never pop toasts on the desktop
    if (!TEST && Notification.isSupported()) new Notification({ title, body, silent: true, icon: resource('icon.png') }).show()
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

/** Where things made from a link go: the output folder from Settings, else Downloads. */
function linkOutDir() {
  const s = getSettings()
  return s.outputMode === 'folder' && s.outputFolder ? s.outputFolder : app.getPath('downloads')
}

async function execute(c: DockCommit) {
  try {
    // a link dragged from a browser
    if (c.link) {
      if (!c.optionId) return void dock.openChoose([], linkGroups(c.link), c.link.title || hostOf(c.link.url), c.group, c.link)
      return await runLink(c.optionId, c.link, ui, linkOutDir())
    }
    // files handed over with nothing chosen yet: show every option for exactly these files
    if (!c.optionId) {
      const real = await groupsFor(c.paths)
      return void dock.openChoose(c.paths, real.groups, real.what, c.group)
    }
    const group = groupOf(c.optionId)
    if (group === 'share') return await runShare(c.optionId, c.paths, ui)
    // make sure the option fits the real files (the main window can be out of date)
    const real = await groupsFor(c.paths)
    const match = real.groups[group]?.find((o) => o.id === c.optionId)
    if (!match || match.disabled) {
      if (match?.disabled) ui.toast(`${match.label} needs LibreOffice`, 'Install the free LibreOffice suite to enable Office conversions.')
      else ui.toast('Not available', `That option doesn't fit ${path.basename(c.paths[0])}`)
      return
    }
    if (isInstant(c.optionId)) return await runAction(c.optionId, c.paths, ui)
    jobs.start(c.optionId, c.paths)
  } catch (e) {
    ui.toast('Something went wrong', (e as Error).message.slice(0, 200))
  }
}

const dock = new DockController({
  edge: () => getSettings().dockEdge,
  reduced: () => getSettings().effects === 'reduced',
  resolve: groupsFor,
  onCommit: (c) => void execute(c),
  setOpen: (open) => {
    input.dockOpen = open
  }
})

// ------------------------------------------------------------------ windows

/**
 * Taskbar button icon. Unpacked (npm run dev) the taskbar takes the icon from
 * electron.exe's Start-menu shortcut, so name the icon explicitly on every window.
 */
function taskbarIcon(win: BrowserWindow) {
  if (process.platform !== 'win32') return
  win.setAppDetails({
    appId: app.isPackaged ? 'com.windowseasy.app' : 'com.windowseasy.app.dev',
    appIconPath: app.isPackaged ? process.execPath : resource('icon.ico'),
    appIconIndex: 0,
    relaunchDisplayName: 'Windows Easy'
  })
}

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
  taskbarIcon(mainWin)
  loadPage(mainWin, 'index')
  mainWin.once('ready-to-show', () => mainWin?.show())
  // closing really closes (frees its renderer); the tray keeps running and reopens it
  mainWin.on('closed', () => (mainWin = null))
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
  taskbarIcon(qrWin)
  loadPage(qrWin, 'qr').then(() => send())
  qrWin.once('ready-to-show', () => qrWin?.show())
}

// ------------------------------------------------------------------ tray

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(resource('tray.png')))
  tray.setToolTip('Windows Easy: drag a file to the edge of the screen')
  const refresh = () => {
    const s = getSettings()
    tray!.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Windows Easy', click: showMain },
        { label: 'Choose files…', click: () => pickAndOpen() },
        { type: 'separator' },
        {
          label: 'Show the dock when dragging to the edge',
          type: 'checkbox',
          checked: s.dockOnDrag,
          click: (m) => setSettings({ dockOnDrag: m.checked })
        },
        {
          label: 'Dock edge',
          submenu: (
            [
              ['left', 'Left'],
              ['top', 'Top'],
              ['right', 'Right']
            ] as [DockEdge, string][]
          ).map(([edge, label]) => ({ label, type: 'radio' as const, checked: s.dockEdge === edge, click: () => setSettings({ dockEdge: edge }) }))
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
  void dock.openChoose(r.filePaths, g.groups, g.what)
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
    args: `${prefix}--dock`,
    icon: app.isPackaged ? process.execPath : resource('icon.ico'),
    iconIndex: 0,
    description: 'Convert, share or organize these files'
  })
}

/**
 * Adds "Windows Easy" to the right-click menu of every file, every folder and
 * the background of every folder (per-user, no admin). On Windows 11 it's under
 * "Show more options". One `reg import`, so it's cheap to refresh on each start.
 */
function installContextMenu() {
  // .reg string values escape backslashes and quotes
  const q = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  const script = process.defaultApp ? `"${path.resolve(process.argv[1] ?? '.')}" ` : ''
  const icon = app.isPackaged ? process.execPath : resource('icon.ico')
  const lines = ['Windows Registry Editor Version 5.00', '']
  for (const [cls, arg] of [
    ['*', '%1'],
    ['Directory', '%1'],
    ['Directory\\Background', '%V']
  ]) {
    const key = `HKEY_CURRENT_USER\\Software\\Classes\\${cls}\\shell\\WindowsEasy`
    lines.push(`[${key}]`, `@=${q('Windows Easy')}`, `"Icon"=${q(icon)}`, `"MultiSelectModel"=${q('Player')}`, '')
    lines.push(`[${key}\\command]`, `@=${q(`"${process.execPath}" ${script}--dock "${arg}"`)}`, '')
  }
  // what Windows shows for this app ID in notifications ("Windows Easy", not "Electron")
  const appId = app.isPackaged ? 'com.windowseasy.app' : 'com.windowseasy.app.dev'
  lines.push(`[HKEY_CURRENT_USER\\Software\\Classes\\AppUserModelId\\${appId}]`, `"DisplayName"=${q('Windows Easy')}`, `"IconUri"=${q(resource('icon.png'))}`, '')
  const file = path.join(app.getPath('userData'), 'context-menu.reg')
  writeFileSync(file, '\ufeff' + lines.join('\r\n'), 'utf16le')
  execFile('reg', ['import', file], { windowsHide: true }, () => {})
}

/**
 * Unpacked runs (npm run dev) only: Electron registers its own "Electron.lnk" Start-menu
 * shortcut under our app ID, so notifications say "Electron" and the taskbar shows its
 * icon. Swap it for a "Windows Easy (dev)" shortcut with our name and icon.
 */
function installDevShortcut() {
  if (app.isPackaged || process.platform !== 'win32') return
  const dir = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
  const id = 'com.windowseasy.app.dev'
  const stray = path.join(dir, 'Electron.lnk')
  try {
    if (existsSync(stray) && shell.readShortcutLink(stray).appUserModelId === id) rmSync(stray, { force: true })
  } catch {
    /* not ours or unreadable: leave it */
  }
  shell.writeShortcutLink(path.join(dir, 'Windows Easy (dev).lnk'), 'create', {
    target: process.execPath,
    args: `"${path.resolve(process.argv[1] ?? '.')}"`,
    icon: resource('icon.ico'),
    iconIndex: 0,
    appUserModelId: id,
    description: 'Windows Easy (development build)'
  })
}

/** `--wheel` is the original flag; Send To shortcuts and menu entries from older versions still use it. */
function filesFromArgv(argv: string[]): { dock: boolean; files: string[] } {
  const skip = new Set([process.execPath, path.resolve(app.getAppPath())].map((p) => p.toLowerCase()))
  const files = argv.slice(1).filter((a) => !a.startsWith('-') && existsSync(a) && !skip.has(path.resolve(a).toLowerCase()))
  return { dock: argv.some((a) => a === '--wheel' || a === '--dock' || a.startsWith('--mode=')), files }
}

// Explorer starts one process per selected item for a right-click verb; gather
// the ones that arrive together into a single dock.
let pendingFiles: string[] = []
let pendingTimer: NodeJS.Timeout | null = null

function openDockFor(files: string[]) {
  pendingFiles.push(...files)
  if (pendingTimer) clearTimeout(pendingTimer)
  pendingTimer = setTimeout(async () => {
    const list = [...new Set(pendingFiles)]
    pendingFiles = []
    pendingTimer = null
    const g = await groupsFor(list)
    void dock.openChoose(list, g.groups, g.what)
  }, 150)
}

async function handleArgv(argv: string[]) {
  const { dock: asDock, files } = filesFromArgv(argv)
  if (asDock && files.length) openDockFor(files)
  else if (!argv.includes('--hidden')) showMain()
}

// ------------------------------------------------------------------ ipc

function registerIpc() {
  ipcMain.handle('jobs:list', () => jobs.list())
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => setSettings(patch))
  ipcMain.handle('caps:get', () => caps())
  ipcMain.handle('groups:for', (_e, paths: string[]) => groupsFor(paths))
  ipcMain.on('run', (_e, c: DockCommit) => void execute(c))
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
  dock.dispose()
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
  diag(`start ${app.getVersion()}${optOutOfPowerThrottling() ? ' (power throttling off)' : ''}`)
  registerIpc()
  applySettings(getSettings())
  onSettings(applySettings)
  buildTray()
  // the dock window is built on the first file drag (and torn down again when idle)
  if (TEST) dock.create()
  // moving the dock to another edge while it's showing: just hide it
  let edge = getSettings().dockEdge
  onSettings((s) => {
    if (s.dockEdge !== edge) dock.close()
    edge = s.dockEdge
  })

  input.on('filedrag', () => {
    if (!getSettings().dockOnDrag) return
    dock.rearm()
    dock.warm()
    dock.prepare()
    void dock.peek()
  })
  input.on('dragmove', () => {
    if (getSettings().dockOnDrag) dock.checkEdge(input.testCursor ?? screen.getCursorScreenPoint())
  })
  input.on('release', () => dock.released())
  input.on('escape', () => dock.escape())
  try {
    input.start()
  } catch (e) {
    dialog.showErrorBox('Windows Easy', `Could not start watching for drags:\n${(e as Error).message}`)
  }

  try {
    if (!TEST) installSendTo()
  } catch {
    /* non-fatal */
  }
  try {
    if (!TEST) installContextMenu()
  } catch {
    /* non-fatal */
  }
  try {
    if (!TEST) installDevShortcut()
  } catch {
    /* non-fatal */
  }
  if (isDev) console.log('[windows-easy] ready: drag a file to the edge of the screen')
  // automation hook for the Playwright e2e script (never set in normal use)
  if (TEST) Object.assign(globalThis, { __easy: { dock, input, groupsFor, execute, jobs, showMain } })
  await handleArgv(process.argv)
})
