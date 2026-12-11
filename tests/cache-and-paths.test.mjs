import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { build } from 'vite'
import { image } from '../dist/index.js'

async function newRoot() {
  const base = join(process.cwd(), 'tests', '.tmp')
  await mkdir(base, { recursive: true })
  return mkdtemp(join(base, 'cachepaths-'))
}

async function jpeg() {
  const raw = Buffer.alloc(500 * 300 * 3)
  for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 19 + 11) & 0xff
  return sharp(raw, { raw: { width: 500, height: 300, channels: 3 } })
    .jpeg({ quality: 95 })
    .toBuffer()
}

async function runBuild(root, options) {
  const lines = []
  const original = console.log
  console.log = (...args) => lines.push(args.join(' '))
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

const fingerprintOf = async (root) =>
  JSON.parse(await readFile(join(root, '.viteauto-image-cache.json'), 'utf8')).fingerprint

test('include/exclude changes invalidate the cache fingerprint', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'public', 'hero.jpg'), await jpeg())
    await writeFile(join(root, 'index.html'), '<html></html>')

    await runBuild(root, {})
    const base = await fingerprintOf(root)
    await runBuild(root, { include: ['**/*.jpg'] })
    const included = await fingerprintOf(root)
    assert.notEqual(included, base)
    await runBuild(root, { exclude: /never-matches/ })
    const excluded = await fingerprintOf(root)
    assert.notEqual(excluded, base)
    assert.notEqual(excluded, included)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('percent-encoded src in a verbatim public HTML file is matched', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'public', 'my image.jpg'), await jpeg())
    await writeFile(join(root, 'index.html'), '<html></html>')
    await writeFile(
      join(root, 'public', 'encoded.html'),
      '<html><body><img src="/my%20image.jpg" alt="x"></body></html>',
    )

    await runBuild(root, { convert: { to: ['webp'] }, rewriteHtml: true })
    const html = await readFile(join(root, 'dist', 'encoded.html'), 'utf8')
    assert.match(html, /<picture><source type="image\/webp" srcset="\/my image\.jpg\.webp 500w">/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('empty output logs a clear message instead of failing', async () => {
  const root = await newRoot()
  try {
    await writeFile(join(root, 'index.html'), '<html><body>no images</body></html>')
    const logs = await runBuild(root, {})
    assert.ok(logs.some((line) => line.includes('no images found in output directory')), logs.join('\n'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('custom cacheFile location is honoured for index and blobs', async () => {
  const root = await newRoot()
  try {
    await mkdir(join(root, 'public'), { recursive: true })
    await writeFile(join(root, 'public', 'hero.jpg'), await jpeg())
    await writeFile(join(root, 'index.html'), '<html></html>')

    await runBuild(root, { cacheFile: '.cache/img-index.json' })
    const indexPath = join(root, '.cache', 'img-index.json')
    const blobDir = join(root, '.cache', 'img-index')
    assert.ok(existsSync(indexPath))
    assert.ok(existsSync(blobDir))
    const cache = JSON.parse(await readFile(indexPath, 'utf8'))
    assert.equal(Object.keys(cache.entries).length, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
