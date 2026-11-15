import type { Caps, Groups, WheelOption } from './catalog'

export interface WheelOpenPayload {
  /** 'drag' = release the drag on the wheel; 'click' = files already known, click/Enter */
  interaction: 'drag' | 'click'
  caps: Caps
  shareOptions: WheelOption[]
  /** set in click mode (files known up front) */
  groups?: Groups
  paths?: string[]
  /** hub text for click mode, e.g. "PNG image" */
  what?: string
  reduced: boolean
}

export interface WheelCommit {
  optionId: string
  paths: string[]
}

export interface JobUpdate {
  id: string
  title: string
  inputs: string[]
  state: 'running' | 'done' | 'error'
  progress: number // 0..1, -1 = indeterminate
  outputs: string[]
  error?: string
  startedAt: number
  finishedAt?: number
}

export interface Settings {
  outputMode: 'beside' | 'folder'
  outputFolder: string
  enabledShare: string[]
  effects: 'full' | 'reduced'
  launchAtLogin: boolean
  /** roll the scroll wheel while dragging a file to open the wheel */
  scrollToOpen: boolean
}

export interface EasyApi {
  // wheel window
  onWheelOpen(cb: (p: WheelOpenPayload) => void): () => void
  onWheelTick(cb: (delta: number) => void): () => void
  onWheelBackdrop(cb: (dataUrl: string) => void): () => void
  onWheelClose(cb: () => void): () => void
  wheelCommit(c: WheelCommit): void
  wheelCancel(): void
  /** the drag left the wheel → main closes it after a grace period */
  wheelLeft(left: boolean): void
  pathForFile(file: File): string
  // main window
  getJobs(): Promise<JobUpdate[]>
  onJob(cb: (j: JobUpdate) => void): () => void
  getSettings(): Promise<Settings>
  setSettings(s: Partial<Settings>): Promise<Settings>
  onSettings(cb: (s: Settings) => void): () => void
  getCaps(): Promise<Caps>
  groupsFor(paths: string[]): Promise<{ groups: Groups; what: string }>
  run(c: WheelCommit): void
  openPath(p: string): void
  revealPath(p: string): void
  chooseFolder(): Promise<string | null>
  // qr window
  onQr(cb: (q: { url: string; qr: string; name: string; expires: number }) => void): () => void
  closeSelf(): void
}
