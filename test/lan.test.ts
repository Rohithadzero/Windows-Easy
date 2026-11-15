import { afterAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { lanAddress, shareOnLan, stopLanServer } from '../src/main/share/lanServer'

afterAll(() => stopLanServer())

describe('phone share server', () => {
  it('serves a single file by token, 404s on a wrong token', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lan-'))
    const f = path.join(dir, 'hello world.txt')
    await fs.writeFile(f, 'hi phone')
    const { url } = await shareOnLan([f], '127.0.0.1')
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/s\/[\w-]{20,}$/)
    const res = await fetch(url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toContain("filename*=UTF-8''hello%20world.txt")
    expect(await res.text()).toBe('hi phone')
    const bad = await fetch(url.replace(/\/s\/.+$/, '/s/AAAAAAAAAAAAAAAAAAAAAAAA'))
    expect(bad.status).toBe(404)
    expect((await fetch(url.replace(/\/s\/.+$/, '/etc/passwd'))).status).toBe(404)
  })

  it('lists multiple files on a landing page', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lan-'))
    const a = path.join(dir, 'a.txt')
    const b = path.join(dir, 'b & c.txt')
    await fs.writeFile(a, 'A')
    await fs.writeFile(b, 'B')
    const { url } = await shareOnLan([a, b], '127.0.0.1')
    const html = await (await fetch(url)).text()
    expect(html).toContain('a.txt')
    expect(html).toContain('b &amp; c.txt') // escaped
    expect(await (await fetch(`${url}/1`)).text()).toBe('B')
  })

  it('picks a private LAN IPv4', () => {
    expect(lanAddress()).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
  })
})
