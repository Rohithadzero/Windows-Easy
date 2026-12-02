// A small rolling diagnostics log (last 400 lines) in the app's data folder:
// %APPDATA%\Windows Easy\diagnostics.log. Records the drag pipeline's decisions
// (hook (re)starts, file drags seen, dock opened or not, crashes) so an
// intermittent "nothing happened" leaves a trace. No file names or contents.
import { app } from 'electron'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'

const MAX = 400
const lines: string[] = []
let timer: NodeJS.Timeout | null = null

export function diag(msg: string) {
  lines.push(`${new Date().toISOString()} ${msg}`)
  if (lines.length > MAX) lines.splice(0, lines.length - MAX)
  timer ??= setTimeout(flush, 2000)
}

function flush() {
  timer = null
  try {
    void writeFile(path.join(app.getPath('userData'), 'diagnostics.log'), lines.join('\r\n') + '\r\n').catch(() => {})
  } catch {
    /* app not ready / read-only profile */
  }
}
