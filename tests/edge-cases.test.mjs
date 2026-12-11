import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { build } from 'vite'
import { image } from '../dist/index.js'

async function newRoot() {
  const base = join(process.cwd(), 'tests', '.tmp')
  await mkdir(base, { recursive: true })
  return mkdtemp(join(base, 'edge-'))
}

async function jpegWithExif(seed = 3) {
  const width = 800
  const height = 500
  const raw = Buffer.alloc(width * height * 3)
  for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 7 + seed * 13) & 0xff
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .withMetadata({ exif: { IFD0: { Copyright: 'EdgeFixture' } } })
    .jpeg({ quality: 95 })
    .toBuffer()
}

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80">\n' +
  '  <!-- generator comment -->\n' +
  '  <metadata>  internal author data  </metadata>\n' +
  '  <rect width="80" height="80" fill="#336699"/>\n' +
  '</svg>\n'

// Minimal but valid two-frame GIF89a: 1x1 pixels, global palette, Netscape loop block.
function twoFrameGif() {
  const frame = (lzw) =>
    Buffer.concat([
      Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00]),
      Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00]),
      Buffer.from([2, 1, lzw, 0]),
    ])
  return Buffer.concat([
    Buffer.from('GIF89a'),
    Buffer.from([1, 0, 1, 0, 0x80, 0, 0]),
    Buffer.from([0, 0, 0, 255, 255, 255]),
    Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0, 0, 0]),
    frame(0x4c),
    frame(0x04),
    Buffer.from([0x3b]),
  ])
}

async function runBuild(root, options) {
  const lines = []
  const original = console.log
  console.log = (...args) => {
    lines.push(args.join(' '))
  }
  try {
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [image(options)],
      build: { emptyOutDir: true },
    })
  } finally {
    console.log = original
  }
  return lines.filter((line) => line.includes('[viteauto-plugin-image]'))
}

async function cacheEntries(root) {
  return JSON.parse(await readFile(join(root, '.viteauto-image-cache.json'), 'utf8')).entries
}

test('include and exclude filters select only matching images', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public', 'icons'), { recursive: true })
    await writeFile(join(root, 'index.html'), '<html></html>')
    await writeFile(join(root, 'public', 'hero.jpg'), await jpegWithExif())
    await writeFile(join(root, 'public', 'icons', 'icon.png'), await sharp({
      create: { width: 200, height: 200, channels: 3, background: '#4488cc' },
    }).png().toBuffer())

    await runBuild(root, { include: ['**/*.png'] })
    const included = await cacheEntries(root)
    assert.deepEqual(Object.keys(included), ['icons/icon.png'])

    await runBuild(root, { exclude: ['**/icons/**'] })
    const excluded = await cacheEntries(root)
    assert.deepEqual(Object.keys(excluded), ['hero.jpg'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('cleanMetadata:false preserves EXIF, default strips it', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'index.html'), '<html></html>')
    await writeFile(join(root, 'public', 'hero.jpg'), await jpegWithExif())

    await runBuild(root, { cleanMetadata: false })
    assert.ok((await sharp(await readFile(join(root, 'dist', 'hero.jpg'))).metadata()).exif)

    await runBuild(root, {})
    assert.equal((await sharp(await readFile(join(root, 'dist', 'hero.jpg'))).metadata()).exif, undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('SVG metadata removal follows cleanMetadata and comments are always dropped', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'index.html'), '<html></html>')
    await writeFile(join(root, 'public', 'logo.svg'), SVG)

    await runBuild(root, {})
    const cleaned = await readFile(join(root, 'dist', 'logo.svg'), 'utf8')
    assert.ok(!cleaned.includes('<metadata'))
    assert.ok(!cleaned.includes('generator comment'))

    await runBuild(root, { cleanMetadata: false })
    const kept = await readFile(join(root, 'dist', 'logo.svg'), 'utf8')
    assert.ok(kept.includes('<metadata> internal author data </metadata>'))
    assert.ok(!kept.includes('generator comment'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('changing configuration invalidates the cache; cacheFile:false writes no index', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'index.html'), '<html></html>')
    await writeFile(join(root, 'public', 'hero.jpg'), await jpegWithExif())

    await runBuild(root, {})
    const firstLogs = await runBuild(root, {})
    assert.ok(firstLogs.some((line) => line.includes('0 optimized, 1 unchanged')), firstLogs.join('\n'))

    const changedLogs = await runBuild(root, { convert: { to: ['webp'] } })
    assert.ok(changedLogs.some((line) => line.includes('1 optimized, 0 unchanged')), changedLogs.join('\n'))
    assert.ok((await readFile(join(root, 'dist', 'hero.jpg.webp'))).length > 0)

    const noCacheLogs = await runBuild(root, { cacheFile: false })
    assert.ok(noCacheLogs.some((line) => line.includes('1 optimized, 0 unchanged')), noCacheLogs.join('\n'))
    await rm(join(root, '.viteauto-image-cache.json'), { force: true })
    const again = await runBuild(root, { cacheFile: false })
    assert.ok(again.some((line) => line.includes('1 optimized, 0 unchanged')), again.join('\n'))
    assert.equal((await import('node:fs')).existsSync(join(root, '.viteauto-image-cache.json')), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('animated GIF keeps every frame through re-encoding', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'index.html'), '<html></html>')
    const gif = twoFrameGif()
    await writeFile(join(root, 'public', 'anim.gif'), gif)

    assert.equal((await sharp(gif, { animated: true }).metadata()).pages, 2)
    const warnings = []
    const originalWarn = console.warn
    console.warn = (...args) => {
      warnings.push(args.join(' '))
      originalWarn(...args)
    }
    try {
      await runBuild(root, {})
    } finally {
      console.warn = originalWarn
    }
    assert.ok(
      !warnings.some((line) => line.includes('could not optimize anim.gif')),
      warnings.join('\n'),
    )
    const output = await readFile(join(root, 'dist', 'anim.gif'))
    assert.equal((await sharp(output, { animated: true }).metadata()).pages, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an existing picture is enhanced in place instead of being nested', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'public', 'hero.jpg'), await jpegWithExif())
    await writeFile(
      join(root, 'index.html'),
      '<html><body><picture><source srcset="/hero.jpg" type="image/jpeg"><img src="/hero.jpg" alt="hero"></picture></body></html>',
    )

    await runBuild(root, { convert: { to: ['webp'] }, rewriteHtml: true })
    const html = await readFile(join(root, 'dist', 'index.html'), 'utf8')
    assert.equal((html.match(/<picture>/g) ?? []).length, 1)
    assert.equal((html.match(/<\/picture>/g) ?? []).length, 1)
    assert.ok(
      html.includes(
        '<picture><source type="image/webp" srcset="/hero.jpg.webp 800w"><source srcset="/hero.jpg" type="image/jpeg">',
      ),
      html,
    )
    assert.ok(html.includes('<img src="/hero.jpg" alt="hero">'), html)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
