import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { build } from 'vite'
import { image } from '../dist/index.js'

async function newRoot(html) {
  const base = join(process.cwd(), 'tests', '.tmp')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'base-'))
  await mkdir(join(root, 'public'), { recursive: true })
  const raw = Buffer.alloc(800 * 500 * 3)
  for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 11 + 5) & 0xff
  await writeFile(
    join(root, 'public', 'hero.jpg'),
    await sharp(raw, { raw: { width: 800, height: 500, channels: 3 } })
      .jpeg({ quality: 95 })
      .toBuffer(),
  )
  await writeFile(join(root, 'index.html'), html)
  return root
}

async function runBuild(root, options, viteConfig = {}) {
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
      ...viteConfig,
    })
  } finally {
    console.log = original
  }
  return lines.filter((line) => line.includes('[viteauto-plugin-image]'))
}

test('Vite base prefix is stripped for matching and restored in generated srcset', async () => {
  const root = await newRoot('<html><body><img src="/hero.jpg" alt="hero"></body></html>')
  try {
    const logs = await runBuild(
      root,
      { convert: { to: ['webp', 'avif'] }, sizes: [320], rewriteHtml: true },
      { base: '/sub/' },
    )
    assert.ok(logs.some((line) => line.includes('1 HTML rewritten')), logs.join('\n'))
    const html = await readFile(join(root, 'dist', 'index.html'), 'utf8')
    assert.match(html, /src="\/sub\/hero\.jpg"/)
    assert.match(html, /<picture><source type="image\/avif" srcset="\/sub\/hero\.jpg\.avif 800w/)
    assert.ok(html.includes('/sub/hero@320w.webp 320w'), html)
    assert.match(html, /srcset="\/sub\/hero@320w\.jpg 320w"/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('comments, script bodies and unusual attribute syntax are handled safely', async () => {
  const html = `<html><body>
<!-- <img src="/hero.jpg" alt="comment"> -->
<script>const s = '<img src="/hero.jpg" alt="script">';</script>
<img src='/hero.jpg' alt='single' />
<img src=/hero.jpg alt=unquoted>
</body></html>`
  const root = await newRoot(html)
  try {
    await runBuild(root, { convert: { to: ['webp'] }, rewriteHtml: true })
    const output = await readFile(join(root, 'dist', 'index.html'), 'utf8')
    assert.equal((output.match(/<picture>/g) ?? []).length, 2)
    assert.ok(output.includes('<img src="/hero.jpg" alt="comment">'), output)
    assert.ok(output.includes('<img src="/hero.jpg" alt="script">'), output)
    assert.match(output, /<picture><source type="image\/webp" srcset="\/hero\.jpg\.webp 800w"><img src='\/hero\.jpg' alt='single'>/)
    assert.match(output, /<picture><source type="image\/webp" srcset="\/hero\.jpg\.webp 800w"><img src="\/hero\.jpg" alt="unquoted">/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('LQIP alone enhances the img without adding a picture wrapper', async () => {
  const root = await newRoot('<html><body><img src="/hero.jpg" alt="hero"></body></html>')
  try {
    await runBuild(root, { lqip: { width: 16 }, rewriteHtml: true })
    const html = await readFile(join(root, 'dist', 'index.html'), 'utf8')
    assert.ok(!html.includes('<picture>'), html)
    assert.match(html, /<img [^>]*style="background-image:url\(data:image\/webp;base64,/)
    const manifest = JSON.parse(await readFile(join(root, 'dist', 'hero.jpg.srcset.json'), 'utf8'))
    assert.ok(manifest.lqip.startsWith('data:image/webp;base64,'))
    assert.deepEqual(manifest.widths, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
