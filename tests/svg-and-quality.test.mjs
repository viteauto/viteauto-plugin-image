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
  const root = await mkdtemp(join(base, 'svg-'))
  await mkdir(join(root, 'public'), { recursive: true })
  await writeFile(join(root, 'index.html'), '<html><body></body></html>')
  return root
}

async function runBuild(root, options) {
  const warnings = []
  const originalLog = console.log
  const originalWarn = console.warn
  console.log = () => {}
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
  return warnings.filter((line) => line.includes('[viteauto-plugin-image]'))
}

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
  <rect width="800" height="600" fill="#2255aa"/>
  <circle cx="400" cy="300" r="180" fill="#ffcc44"/>
</svg>`

test('SVG can produce raster sidecars, variants and LQIP', async () => {
  const root = await newRoot()
  try {
    await writeFile(join(root, 'public', 'logo.svg'), SVG)
    await writeFile(
      join(root, 'index.html'),
      '<html><body><img src="/logo.svg" alt="logo"></body></html>',
    )
    const warnings = await runBuild(root, {
      convert: { to: ['webp'] },
      sizes: [320, 640],
      lqip: {},
      rewriteHtml: true,
    })
    assert.deepEqual(warnings, [], warnings.join('\n'))

    const webp = await readFile(join(root, 'dist', 'logo.svg.webp'))
    assert.equal((await sharp(webp).metadata()).width, 800)
    const variant = await readFile(join(root, 'dist', 'logo@320w.png'))
    assert.equal((await sharp(variant).metadata()).width, 320)

    const manifest = JSON.parse(await readFile(join(root, 'dist', 'logo.svg.srcset.json'), 'utf8'))
    assert.ok(manifest.lqip.startsWith('data:image/webp;base64,'))
    assert.deepEqual(manifest.widths, [320, 640])

    const html = await readFile(join(root, 'dist', 'index.html'), 'utf8')
    assert.match(html, /<picture><source type="image\/webp" srcset="\/logo\.svg\.webp 800w/)
    assert.match(html, /srcset="\/logo@320w\.png 320w, \/logo@640w\.png 640w"/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('global numeric quality changes encoder output size', async () => {
  const root = await newRoot()
  try {
    const raw = Buffer.alloc(600 * 400 * 3)
    for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 13 + 9) & 0xff
    const source = await sharp(raw, { raw: { width: 600, height: 400, channels: 3 } })
      .jpeg({ quality: 98 })
      .toBuffer()
    await writeFile(join(root, 'public', 'hero.jpg'), source)

    await runBuild(root, { cacheFile: false, quality: 90 })
    const high = (await readFile(join(root, 'dist', 'hero.jpg'))).length
    await runBuild(root, { cacheFile: false, quality: 20 })
    const low = (await readFile(join(root, 'dist', 'hero.jpg'))).length
    assert.ok(low < high, `quality 20 (${low}B) should be smaller than quality 90 (${high}B)`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
