import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a shared link has a preview: the built page names a picture that is in the build', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'biplanes-'))
  try {
    expect(await Bun.spawn(['sh', 'scripts/build.sh', dir], { cwd: join(import.meta.dir, '..'), stdout: 'ignore', stderr: 'ignore' }).exited).toBe(0)
    const page = await Bun.file(join(dir, 'index.html')).text()
    const tag = (name: string) => new RegExp(`<meta (?:property|name)="${name}" content="([^"]+)"`).exec(page)?.[1]
    for (const name of ['og:title', 'og:description', 'og:type', 'og:url', 'og:site_name', 'og:image:alt', 'twitter:title', 'twitter:description']) expect(tag(name)).toBeTruthy()
    expect(tag('twitter:card')).toBe('summary_large_image')
    const image = new URL(tag('og:image')!)
    expect(image.origin).toBe(new URL(tag('og:url')!).origin)
    expect(tag('twitter:image')).toBe(image.href)

    const png = new DataView(await Bun.file(join(dir, image.pathname)).arrayBuffer())
    expect(png.getUint32(0)).toBe(0x89504e47)
    expect([png.getUint32(16), png.getUint32(20)].map(String)).toEqual([tag('og:image:width')!, tag('og:image:height')!])
    expect(png.byteLength).toBeLessThan(300_000) // some chat apps skip bigger ones
  } finally {
    rmSync(dir, { recursive: true })
  }
})
