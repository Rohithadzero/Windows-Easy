import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { EasyApi } from '@shared/ipc'

function on<T>(channel: string, cb: (v: T) => void) {
  const h = (_e: IpcRendererEvent, v: T) => cb(v)
  ipcRenderer.on(channel, h)
  return () => void ipcRenderer.removeListener(channel, h)
}

const api: EasyApi = {
  onWheelOpen: (cb) => on('wheel:open', cb),
  onWheelTick: (cb) => on('wheel:tick', cb),
  onWheelBackdrop: (cb) => on('wheel:backdrop', cb),
  onWheelClose: (cb) => on('wheel:close', () => cb()),
  wheelCommit: (c) => ipcRenderer.send('wheel:commit', c),
  wheelCancel: () => ipcRenderer.send('wheel:cancel'),
  wheelLeft: (left) => ipcRenderer.send('wheel:left', left),
  pathForFile: (file) => webUtils.getPathForFile(file),

  getJobs: () => ipcRenderer.invoke('jobs:list'),
  onJob: (cb) => on('job', cb),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  onSettings: (cb) => on('settings', cb),
  getCaps: () => ipcRenderer.invoke('caps:get'),
  groupsFor: (paths) => ipcRenderer.invoke('groups:for', paths),
  run: (c) => ipcRenderer.send('run', c),
  openPath: (p) => ipcRenderer.send('open-path', p),
  revealPath: (p) => ipcRenderer.send('reveal-path', p),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),

  onQr: (cb) => on('qr:show', cb),
  closeSelf: () => ipcRenderer.send('close-self')
}

contextBridge.exposeInMainWorld('easy', api)
