import { promises as fs } from 'node:fs'
import path from 'node:path'
import { BIN, baseOf, extOf, run, tempDir, uniquePath } from '../util'
import type { Ctx } from '../types'

const SEVEN_ZIP_IN = new Set(['zip', '7z'])

/** "photo.tar.gz" → "photo" */
const archiveBase = (p: string) => baseOf(p).replace(/\.tar$/i, '')

function sevenZipProgress(ctx: Ctx) {
  return (chunk: string) => {
    const m = /(\d+)%/.exec(chunk)
    if (m) ctx.progress(Number(m[1]) / 100)
  }
}

export async function extract(input: string, ctx: Ctx, into?: string): Promise<string[]> {
  const dest = into ?? (await uniquePath(ctx.outDir ?? path.dirname(input), archiveBase(input), ''))
  await fs.mkdir(dest, { recursive: true })
  if (SEVEN_ZIP_IN.has(extOf(input))) {
    await run(BIN.sevenZip, ['x', input, `-o${dest}`, '-y', '-bsp1'], { signal: ctx.signal, onStdout: sevenZipProgress(ctx) })
  } else {
    // rar, tar, gz, tgz, bz2, xz: Windows' bsdtar handles them all
    ctx.progress(-1)
    await run(BIN.tar, ['-xf', input, '-C', dest], { signal: ctx.signal })
  }
  return [dest]
}

export async function pack(inputs: string[], kind: 'zip' | '7z', ctx: Ctx, name?: string): Promise<string[]> {
  const first = inputs[0]
  const dir = ctx.outDir ?? path.dirname(first)
  let base = name
  if (!base) {
    if (inputs.length > 1) base = `${path.basename(path.dirname(first)) || 'Archive'} (${inputs.length} items)`
    else base = (await fs.stat(first)).isDirectory() ? path.basename(first) : baseOf(first)
  }
  const out = await uniquePath(dir, base, kind)
  const args = ['a', `-t${kind}`, out, ...inputs, '-y', '-bsp1']
  if (kind === '7z') args.push('-mx=7')
  await run(BIN.sevenZip, args, { signal: ctx.signal, onStdout: sevenZipProgress(ctx) })
  return [out]
}

/** Re-pack an archive in another format. */
export async function repack(input: string, kind: 'zip' | '7z', ctx: Ctx): Promise<string[]> {
  const tmp = await tempDir()
  try {
    const sub = (p: number) => ctx.progress(p * 0.5)
    await extract(input, { ...ctx, progress: sub }, tmp)
    const entries = (await fs.readdir(tmp)).map((e) => path.join(tmp, e))
    if (!entries.length) throw new Error('Archive is empty')
    const outDir = ctx.outDir ?? path.dirname(input)
    return await pack(entries, kind, { ...ctx, outDir, progress: (p) => ctx.progress(0.5 + p * 0.5) }, archiveBase(input))
  } finally {
    fs.rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}
