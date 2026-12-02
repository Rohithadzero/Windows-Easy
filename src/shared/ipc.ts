import type { Caps, Group, Groups, LinkInfo } from './catalog'

/** Which screen edge the dock lives on. */
export type DockEdge = 'right' | 'left' | 'top'

/** Window depth (DIPs, measured from the edge) while a file is being dragged in. */
export const DOCK_DEPTH = 136
/** Extra depth once the files are dropped and a section's options can slide out. */
export const panelDepth = (edge: DockEdge) => (edge === 'top' ? 540 : 340)

export interface DockOpenPayload {
  /** 'drag' = a file is on its way, drop it on the dock; 'choose' = files known, pick an option */
  mode: 'drag' | 'choose'
  edge: DockEdge
  /** choose mode: every section's options for these exact files */
  groups?: Groups
  paths?: string[]
  /** e.g. "PNG image" */
  what?: string
  /** section to open straight away (the file was dropped on its tile) */
  group?: Group
  /** drag → choose in the same window: no slide-in replay */
  inPlace?: boolean
  /** a link dragged from a browser instead of files */
  link?: LinkInfo
  reduced: boolean
}

export interface DockCommit {
  /** '' = files dropped on the dock: switch to choose mode with their real options */
  optionId: string
  paths: string[]
  /** tile the files were dropped on */
  group?: Group
  /** a link dragged from a browser (then `paths` is empty) */
  link?: LinkInfo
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
  /** dragging a file near the dock's edge slides the dock in */
  dockOnDrag: boolean
  dockEdge: DockEdge
}

export interface EasyApi {
  // dock window
  onDockOpen(cb: (p: DockOpenPayload) => void): () => void
  onDockBackdrop(cb: (dataUrl: string) => void): () => void
  onDockClose(cb: () => void): () => void
  /** a file drag started: the bar peeks out of the edge twice */
  onDockPeek(cb: (p: { edge: DockEdge; reduced: boolean }) => void): () => void
  dockCommit(c: DockCommit): void
  dockCancel(): void
  /** the drag left the dock → main hides it after a grace period */
  dockLeft(left: boolean): void
  pathForFile(file: File): string
  // main window
  getJobs(): Promise<JobUpdate[]>
  onJob(cb: (j: JobUpdate) => void): () => void
  getSettings(): Promise<Settings>
  setSettings(s: Partial<Settings>): Promise<Settings>
  onSettings(cb: (s: Settings) => void): () => void
  getCaps(): Promise<Caps>
  groupsFor(paths: string[]): Promise<{ groups: Groups; what: string }>
  run(c: DockCommit): void
  openPath(p: string): void
  revealPath(p: string): void
  chooseFolder(): Promise<string | null>
  // qr window
  onQr(cb: (q: { url: string; qr: string; name: string; expires: number }) => void): () => void
  closeSelf(): void
}
