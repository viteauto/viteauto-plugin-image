import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { build } from 'vite'
import { image } from '../dist/index.js'

async function noisyJpeg(width, height, seed) {
  const raw = Buffer.alloc(width * height * 3)
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = (i * 31 + seed * 17 + ((i / width) | 0)) & 0xff
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .withMetadata({
      exif: { IFD0: { Copyright: 'IntegrationFixture' } },
    })
    .jpeg({ quality: 96 })
    .toBuffer()
}

async function fixture() {
  const base = join(process.cwd(), 'tests', '.tmp')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'build-'))
  await mkdir(join(root, 'public', 'nested'), { recursive: true })
  const source = await noisyJpeg(1200, 800, 3)
  await writeFile(join(root, 'public', 'hero.jpg'), source)
  await writeFile(
    join(root, 'index.html'),
    '<html><body><img src="/hero.jpg" alt="hero"></body></html>',
  )
  await writeFile(
    join(root, 'public', 'nested', 'page.html'),
    '<html><body><img src="../hero.jpg" alt="nested"></body></html>',
  )
  return { root, source }
}

async function runBuild(root, pluginOptions) {
  const lines = []
  const originalLog = console.log
  console.log = (...args) => {
    lines.push(args.join(' '))
  }
  try {
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [image(pluginOptions)],
      build: { emptyOutDir: true },
    })
  } finally {
    console.log = originalLog
  }
  return lines.filter((line) => line.includes('[viteauto-plugin-image]'))
}

const sha = (buffer) => createHash('sha256').update(buffer).digest('hex')

test('zero config compresses in place, strips metadata and writes a hash cache', async () => {
  const { root, source } = await fixture()
  try {
    const logs = await runBuild(root, {})
    const output = await readFile(join(root, 'dist', 'hero.jpg'))
    const metadata = await sharp(output).metadata()

    assert.ok(output.length < source.length, 'output should be smaller than the source')
    assert.equal(metadata.exif, undefined, 'EXIF must be stripped by default')

    const cache = JSON.parse(await readFile(join(root, '.viteauto-image-cache.json'), 'utf8'))
    assert.equal(cache.entries['hero.jpg'].hash, sha(source))
    assert.deepEqual(cache.entries['hero.jpg'].outputs, ['hero.jpg'])
    assert.equal(cache.entries['hero.jpg'].blobs.length, 1)

    assert.ok(logs.some((line) => line.includes('1 optimized')), logs.join('\n'))
    assert.ok(!logs.some((line) => line.includes('error')), logs.join('\n'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('unchanged files are skipped; changed files are reprocessed', async () => {
  const { root } = await fixture()
  try {
    const firstLogs = await runBuild(root, {})
    const firstOutput = await readFile(join(root, 'dist', 'hero.jpg'))
    assert.ok(firstLogs.some((line) => line.includes('1 optimized, 0 unchanged')), firstLogs.join('\n'))

    const secondLogs = await runBuild(root, {})
    const secondOutput = await readFile(join(root, 'dist', 'hero.jpg'))
    assert.equal(sha(firstOutput), sha(secondOutput), 'skipped file must not change on disk')
    assert.ok(secondLogs.some((line) => line.includes('0 optimized, 1 unchanged')), secondLogs.join('\n'))

    await writeFile(join(root, 'public', 'hero.jpg'), await noisyJpeg(1200, 800, 9))
    const thirdLogs = await runBuild(root, {})
    assert.ok(thirdLogs.some((line) => line.includes('1 optimized, 0 unchanged')), thirdLogs.join('\n'))
    assert.notEqual(sha(firstOutput), sha(await readFile(join(root, 'dist', 'hero.jpg'))))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('advanced options emit sidecars, variants, LQIP and rewritten HTML', async () => {
  const { root } = await fixture()
  try {
    await runBuild(root, {
      convert: { to: ['webp', 'avif'] },
      sizes: true,
      lqip: {},
      rewriteHtml: true,
    })

    const files = await readFile(join(root, 'dist', 'hero.jpg.srcset.json'), 'utf8')
    const manifest = JSON.parse(files)
    assert.ok(manifest.lqip.startsWith('data:image/webp;base64,'))
    assert.deepEqual(manifest.widths, [320, 640, 960])
    assert.ok(manifest.sources.webp.includes('hero.jpg.webp 1200w'))
    assert.ok(manifest.sources.avif.includes('hero@320w.avif 320w'))

    const optimized = await readFile(join(root, 'dist', 'hero@320w.webp'))
    assert.equal((await sharp(optimized).metadata()).width, 320)

    const html = await readFile(join(root, 'dist', 'index.html'), 'utf8')
    assert.match(html, /<picture><source type="image\/avif" srcset="[^"]+">/)
    assert.match(html, /<source type="image\/webp" srcset="[^"]+">/)
    assert.match(html, /<img [^>]*src="\/hero\.jpg"[^>]*srcset="[^"]+"[^>]*style="background-image:url\(data:image\/webp;base64,/)
    assert.match(html, /srcset="\/hero\.jpg\.avif 1200w, \/hero@320w\.avif 320w, \/hero@640w\.avif 640w, \/hero@960w\.avif 960w"/)

    const nested = await readFile(join(root, 'dist', 'nested', 'page.html'), 'utf8')
    assert.match(nested, /srcset="\.\.\/hero\.jpg\.avif 1200w/)
    assert.match(nested, /src="\.\.\/hero\.jpg"/)

    const global = JSON.parse(await readFile(join(root, 'dist', 'image-manifest.json'), 'utf8'))
    assert.ok(global['hero.jpg'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
