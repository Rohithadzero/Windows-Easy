import { promises as fs } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { baseOf, findSoffice, run, tempDir, uniquePath } from '../util'
import type { Ctx } from '../types'

/** LibreOffice headless conversion. `filter` e.g. 'docx:"MS Word 2007 XML"'. */
export async function convertWithLibreOffice(input: string, fmt: string, ctx: Ctx, opts: { infilter?: string } = {}): Promise<string[]> {
  const soffice = findSoffice()
  if (!soffice) throw new Error('This conversion needs LibreOffice (free) — install it from libreoffice.org')
  const tmp = await tempDir('wineasy-lo-')
  // private profile so a running LibreOffice window doesn't swallow the job
  const profile = pathToFileURL(path.join(tmp, 'profile')).href
  const outDir = path.join(tmp, 'out')
  await fs.mkdir(outDir)
  try {
    const args = [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--nologo', '--nolockcheck']
    if (opts.infilter) args.push(`--infilter=${opts.infilter}`)
    args.push('--convert-to', fmt, '--outdir', outDir, input)
    ctx.progress(-1)
    await run(soffice, args, { signal: ctx.signal })
    const produced = (await fs.readdir(outDir))[0]
    if (!produced) throw new Error('LibreOffice produced no output')
    const dest = await uniquePath(ctx.outDir ?? path.dirname(input), baseOf(input), fmt.split(':')[0])
    await fs.copyFile(path.join(outDir, produced), dest)
    return [dest]
  } finally {
    fs.rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}
