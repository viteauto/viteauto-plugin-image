import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { build } from 'vite'
import { image } from '../dist/index.js'

async function noisyJpeg() {
  const width = 900
  const height = 600
  const raw = Buffer.alloc(width * height * 3)
  for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 17 + 3) & 0xff
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .withMetadata({ exif: { IFD0: { Copyright: 'HashFixture' } } })
    .jpeg({ quality: 96 })
    .toBuffer()
}

async function newRoot() {
  const base = join(process.cwd(), 'tests', '.tmp')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'build-'))
  await mkdir(join(root, 'src'), { recursive: true })
  return root
}

async function runBuild(root, options, viteConfig = {}) {
  const logs = []
  const original = console.log
  console.log = (...args) => logs.push(args.join(' '))
  try {
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [image(options)],
      build: { emptyOutDir: true },
      ...viteConfig,
    })
  } finally {
    console.log = original
  }
  return logs.filter((line) => line.includes('[viteauto-plugin-image]'))
}

test('Vite-hashed asset names survive in-place optimization', async () => {
  const root = await newRoot()
  try {
    await writeFile(join(root, 'src', 'hero.jpg'), await noisyJpeg())
    await writeFile(
      join(root, 'index.html'),
      '<html><body><script type="module" src="/src/main.js"></script></body></html>',
    )
    await writeFile(join(root, 'src', 'main.js'), "import url from './hero.jpg'; console.log(url)")

    await runBuild(root, {})
    const first = (await readdir(join(root, 'dist', 'assets'))).find((name) => name.endsWith('.jpg'))
    assert.match(first, /^hero-[\w-]{8}\.jpg$/)
    const firstBuffer = await readFile(join(root, 'dist', 'assets', first))
    assert.equal((await sharp(firstBuffer).metadata()).exif, undefined)

    await runBuild(root, {})
    const second = (await readdir(join(root, 'dist', 'assets'))).find((name) => name.endsWith('.jpg'))
    assert.equal(second, first, 'Vite hash and file name must not change')
    assert.equal(
      (await readFile(join(root, 'dist', 'assets', second))).toString('base64'),
      firstBuffer.toString('base64'),
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('custom build.outDir is scanned instead of dist', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    const source = await noisyJpeg()
    await writeFile(join(root, 'public', 'hero.jpg'), source)
    await writeFile(join(root, 'index.html'), '<html><body></body></html>')

    const logs = await runBuild(root, {}, { build: { outDir: 'build-out', emptyOutDir: true } })
    assert.ok(logs.some((line) => line.includes('1 optimized')), logs.join('\n'))
    const output = await readFile(join(root, 'build-out', 'hero.jpg'))
    assert.ok(output.length < source.length)
    assert.equal((await sharp(output).metadata()).exif, undefined)
    assert.equal((await import('node:fs')).existsSync(join(root, 'dist')), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('cache hits still rewrite freshly generated HTML', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'public', 'hero.jpg'), await noisyJpeg())
    await writeFile(
      join(root, 'index.html'),
      '<html><body><img src="/hero.jpg" alt="hero"></body></html>',
    )

    const options = { convert: { to: ['webp'] }, rewriteHtml: true }
    await runBuild(root, options)
    const firstHtml = await readFile(join(root, 'dist', 'index.html'), 'utf8')
    assert.match(firstHtml, /<picture>/)

    const logs = await runBuild(root, options)
    assert.ok(logs.some((line) => line.includes('0 optimized, 1 unchanged')), logs.join('\n'))
    assert.ok(logs.some((line) => line.includes('1 HTML rewritten')), logs.join('\n'))
    const secondHtml = await readFile(join(root, 'dist', 'index.html'), 'utf8')
    assert.equal(secondHtml, firstHtml)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('RegExp filters are supported in include and exclude', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public', 'icons'), { recursive: true })
    await writeFile(join(root, 'public', 'hero.jpg'), await noisyJpeg())
    await writeFile(
      join(root, 'public', 'icons', 'icon.png'),
      await sharp({ create: { width: 200, height: 200, channels: 3, background: '#123456' } })
        .png()
        .toBuffer(),
    )
    await writeFile(join(root, 'index.html'), '<html><body></body></html>')

    await runBuild(root, { include: /\.png$/ })
    let cache = JSON.parse(await readFile(join(root, '.viteauto-image-cache.json'), 'utf8'))
    assert.deepEqual(Object.keys(cache.entries), ['icons/icon.png'])

    await runBuild(root, { exclude: /icons/ })
    cache = JSON.parse(await readFile(join(root, '.viteauto-image-cache.json'), 'utf8'))
    assert.deepEqual(Object.keys(cache.entries), ['hero.jpg'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
