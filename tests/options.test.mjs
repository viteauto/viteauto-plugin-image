import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { build } from 'vite'
import { image } from '../dist/index.js'

async function newRoot() {
  const base = join(process.cwd(), 'tests', '.tmp')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'opts-'))
  await mkdir(join(root, 'public'), { recursive: true })
  const raw = Buffer.alloc(600 * 400 * 3)
  for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 29 + 7) & 0xff
  await writeFile(
    join(root, 'public', 'hero.jpg'),
    await sharp(raw, { raw: { width: 600, height: 400, channels: 3 } })
      .jpeg({ quality: 96 })
      .toBuffer(),
  )
  await writeFile(join(root, 'index.html'), '<html><body></body></html>')
  return root
}

async function runBuild(root, options) {
  const logs = []
  const warnings = []
  const originalLog = console.log
  const originalWarn = console.warn
  console.log = (...args) => logs.push(args.join(' '))
  console.warn = (...args) => warnings.push(args.join(' '))
  try {
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [image(options)],
      build: { emptyOutDir: true },
    })
  } finally {
    console.log = originalLog
    console.warn = originalWarn
  }
  return {
    logs: logs.filter((line) => line.includes('[viteauto-plugin-image]')),
    warnings: warnings.filter((line) => line.includes('[viteauto-plugin-image]')),
  }
}

test('convert.naming=replace swaps the extension instead of appending', async () => {
  const root = await newRoot()
  try {
    await runBuild(root, { convert: { to: ['webp'], naming: 'replace' } })
    const files = await readdir(join(root, 'dist'))
    assert.ok(files.includes('hero.webp'), files.join(','))
    assert.ok(!files.includes('hero.jpg.webp'), files.join(','))
    const manifest = JSON.parse(await readFile(join(root, 'dist', 'hero.jpg.srcset.json'), 'utf8'))
    assert.ok(manifest.sources.webp.startsWith('hero.webp 600w'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('convert.quality overrides the sidecar encoder quality', async () => {
  const root = await newRoot()
  try {
    await runBuild(root, { cacheFile: false, convert: { to: ['webp'], quality: 95 } })
    const high = (await readFile(join(root, 'dist', 'hero.jpg.webp'))).length
    await runBuild(root, { cacheFile: false, convert: { to: ['webp'], quality: 15 } })
    const low = (await readFile(join(root, 'dist', 'hero.jpg.webp'))).length
    assert.ok(low < high, `quality 15 (${low}B) should be smaller than quality 95 (${high}B)`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('verbose logs per-file detail without changing the summary prefix', async () => {
  const root = await newRoot()
  try {
    const { logs } = await runBuild(root, { verbose: true })
    assert.ok(logs.some((line) => line.includes('hero.jpg:')), logs.join('\n'))
    assert.ok(logs.some((line) => line.includes('1 optimized, 0 unchanged')), logs.join('\n'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a corrupt image warns but leaves the build intact and out of the cache', async () => {
  const root = await newRoot()
  try {
    const broken = Buffer.from('this is definitely not a png')
    await writeFile(join(root, 'public', 'broken.png'), broken)
    const { logs, warnings } = await runBuild(root, {})
    assert.ok(warnings.some((line) => line.includes('could not optimize broken.png')), warnings.join('\n'))
    assert.ok(logs.some((line) => line.includes('1 optimized')), logs.join('\n'))
    assert.deepEqual(await readFile(join(root, 'dist', 'broken.png')), broken)
    const cache = JSON.parse(await readFile(join(root, '.viteauto-image-cache.json'), 'utf8'))
    assert.equal(cache.entries['broken.png'], undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('stale cache blobs are pruned when the source image changes', async () => {
  const root = await newRoot()
  try {
    const options = { convert: { to: ['webp'] }, sizes: [320] }
    await runBuild(root, options)
    const cacheDir = join(root, '.viteauto-image-cache')
    const before = await readdir(cacheDir)
    assert.equal(before.length, 1)

    const raw = Buffer.alloc(600 * 400 * 3)
    for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 31 + 19) & 0xff
    await writeFile(
      join(root, 'public', 'hero.jpg'),
      await sharp(raw, { raw: { width: 600, height: 400, channels: 3 } })
        .jpeg({ quality: 96 })
        .toBuffer(),
    )
    await runBuild(root, options)
    const after = await readdir(cacheDir)
    assert.equal(after.length, 1)
    assert.ok(!after.includes(before[0]))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
