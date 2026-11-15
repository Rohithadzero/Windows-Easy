// After `npm run dist`: writes SHA256SUMS.txt next to the installer so people
// can verify the download, and prints what to attach to the GitHub release.
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const dist = path.resolve(import.meta.dirname, '..', 'dist')
const { version } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', 'package.json'), 'utf8'))
const files = readdirSync(dist).filter((f) => f === `WindowsEasy-Setup-${version}.exe`)
if (!files.length) {
  console.error(`dist/WindowsEasy-Setup-${version}.exe not found. Run "npm run dist" first.`)
  process.exit(1)
}

const sha = (f) =>
  new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path.join(dist, f)).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject)
  })

const lines = []
for (const f of files) lines.push(`${await sha(f)}  ${f}`)
writeFileSync(path.join(dist, 'SHA256SUMS.txt'), lines.join('\n') + '\n')

console.log(`\nRelease v${version} is ready. Attach these to a new GitHub release (tag v${version}):\n`)
for (const f of [...files, 'SHA256SUMS.txt']) console.log(`  dist/${f}  (${(statSync(path.join(dist, f)).size / 1048576).toFixed(1)} MB)`)
console.log('')
