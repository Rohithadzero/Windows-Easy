import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'
import path from 'node:path'

export const isDev = !!process.env.ELECTRON_RENDERER_URL

export function preload() {
  return path.join(__dirname, '../preload/index.js')
}

export function loadPage(win: BrowserWindow, page: 'index' | 'wheel' | 'qr', query: Record<string, string> = {}) {
  const qs = new URLSearchParams(query).toString()
  if (isDev) return win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${page}.html${qs ? `?${qs}` : ''}`)
  return win.loadFile(path.join(__dirname, `../renderer/${page}.html`), { search: qs })
}

export function baseWebPrefs(): BrowserWindowConstructorOptions['webPreferences'] {
  return {
    preload: preload(),
    sandbox: false,
    contextIsolation: true,
    nodeIntegration: false,
    spellcheck: false
  }
}

/** Keep pages from navigating away when a file is dropped outside a drop zone. */
export function lockNavigation(win: BrowserWindow) {
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
}
