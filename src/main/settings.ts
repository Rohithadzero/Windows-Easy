import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Settings } from '@shared/ipc'
import { SHARE_TARGETS } from '@shared/catalog'

const DEFAULTS: Settings = {
  outputMode: 'beside',
  outputFolder: '',
  enabledShare: SHARE_TARGETS.map((t) => t.id),
  effects: 'full',
  launchAtLogin: true,
  dockOnDrag: true,
  dockEdge: 'right'
}

const file = () => path.join(app.getPath('userData'), 'settings.json')
let current: Settings | null = null

export function getSettings(): Settings {
  if (!current) {
    try {
      const saved = JSON.parse(readFileSync(file(), 'utf8'))
      // 1.1 and earlier: "scroll while dragging opens the wheel"
      if (saved.dockOnDrag === undefined && saved.scrollToOpen === false) saved.dockOnDrag = false
      delete saved.scrollToOpen
      if (!['right', 'left', 'top'].includes(saved.dockEdge)) delete saved.dockEdge
      current = { ...DEFAULTS, ...saved }
    } catch {
      current = { ...DEFAULTS, outputFolder: app.getPath('downloads') }
    }
  }
  return current!
}

const listeners = new Set<(s: Settings) => void>()
export const onSettings = (cb: (s: Settings) => void) => listeners.add(cb)

export function setSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch }
  current = next
  try {
    writeFileSync(file(), JSON.stringify(next, null, 2))
  } catch {
    /* read-only profile; keep in memory */
  }
  listeners.forEach((l) => l(next))
  return next
}
