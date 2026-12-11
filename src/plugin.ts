import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import type { Plugin, ResolvedConfig } from 'vite'
import { listFiles, pruneDirectories, readTextIfExists, writeJsonAtomic } from './fs-utils'
import { createSharpLoader } from './sharp-loader'
import type { SharpFactoryLike } from './sharp-types'
import type {
  ImagePluginOptions,
  ResolvedImageOptions,
  SidecarFormat,
  SrcsetManifest,
} from './types'
import {
  CACHE_VERSION,
  createCacheFingerprint,
  createEmptyCache,
  parseCache,
  serializeCache,
  type CacheBlob,
  type CacheEntry,
} from './utils/cache'
import { describeError, formatBytes } from './utils/format'
import { createMatcher, normalizeBasePrefix, toPosix } from './utils/glob'
import { sha256 } from './utils/hash'
import { rewriteHtmlImages } from './utils/html'
import {
  convertImage,
  createLqip,
  formatForExtension,
  manifestPath,
  readImageMetadata,
  reencodeImage,
  resizeImage,
  sidecarPath,
  variantPath,
} from './utils/image'
import { createLogger, type PluginLogger } from './utils/logger'
import { resolveOptions, SUPPORTED_EXTENSIONS } from './utils/options'
import { minifySvg } from './utils/svg'

interface GeneratedFile {
  path: string
  data: Buffer
}

interface ProcessResult {
  generated: GeneratedFile[]
  manifest?: SrcsetManifest
  saved: number
}

interface SizeCandidate {
  path: string
  width: number
}

async function processImage(
  sharp: SharpFactoryLike,
  id: string,
  source: Buffer,
  options: ResolvedImageOptions,
): Promise<ProcessResult> {
  const extension = extname(id).slice(1).toLowerCase()
  const vector = extension === 'svg'
  const encodeFormat = vector ? 'png' : formatForExtension(extension) ?? 'png'
  const variantExtension = vector ? 'png' : extension
  const generated: GeneratedFile[] = []
  let working = source
  let saved = 0

  if (options.compress) {
    const next = vector
      ? Buffer.from(minifySvg(source.toString('utf8'), options.cleanMetadata), 'utf8')
      : await reencodeImage(sharp, source, {
          cleanMetadata: options.cleanMetadata,
          quality: options.quality,
          format: encodeFormat,
        })
    if (next.length < source.length) {
      generated.push({ path: id, data: next })
      saved = source.length - next.length
      working = next
    }
  }

  const needsDerived = Boolean(options.convert) || Boolean(options.sizes) || Boolean(options.lqip)
  if (!needsDerived) return { generated, saved }

  const metadata = await readImageMetadata(sharp, working)
  if (!metadata.width || !metadata.height) return { generated, saved }

  const naturalWidth = metadata.width
  const widths = options.sizes
    ? options.sizes.filter((width) => Number.isInteger(width) && width > 0 && width < naturalWidth)
    : []
  const sources: Partial<Record<SidecarFormat | 'original', string>> = {}
  const allSidecarVariants: Partial<Record<SidecarFormat, SizeCandidate[]>> = {}
  const originalVariants: SizeCandidate[] = []
  const convert = options.convert
  const possibleFormats: SidecarFormat[] = convert ? convert.to : []
  const derivedQuality = convert ? convert.quality : options.quality

  if (convert) {
    for (const format of possibleFormats) {
      const sidecar = sidecarPath(id, format, convert.naming)
      generated.push({
        path: sidecar,
        data: await convertImage(sharp, working, format, derivedQuality),
      })
      allSidecarVariants[format] = [{ path: sidecar, width: naturalWidth }]
    }
  }

  for (const width of widths) {
    const originalVariant = variantPath(id, width, variantExtension)
    generated.push({
      path: originalVariant,
      data: await resizeImage(sharp, working, width, encodeFormat, options.quality),
    })
    originalVariants.push({ path: originalVariant, width })

    for (const format of possibleFormats) {
      const variant = variantPath(id, width, format)
      generated.push({
        path: variant,
        data: await resizeImage(sharp, working, width, format, derivedQuality),
      })
      allSidecarVariants[format]?.push({ path: variant, width })
    }
  }

  const asSrcset = (candidates: SizeCandidate[]): string =>
    candidates.map((candidate) => `${candidate.path} ${candidate.width}w`).join(', ')

  if (originalVariants.length > 0) sources.original = asSrcset(originalVariants)
  for (const format of possibleFormats) {
    const candidates = allSidecarVariants[format]
    if (candidates?.length) sources[format] = asSrcset(candidates)
  }

  let lqip: string | undefined
  if (options.lqip) {
    lqip = await createLqip(sharp, working, options.lqip.width, options.lqip.quality)
  }

  const hasData = Object.keys(sources).length > 0 || Boolean(lqip)
  if (!hasData) return { generated, saved }

  const manifest: SrcsetManifest = {
    src: id,
    widths,
    srcset: sources.original ?? '',
    sources,
    ...(lqip ? { lqip } : {}),
  }
  generated.push({
    path: manifestPath(id),
    data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'),
  })

  return { generated, manifest, saved }
}

interface OptimizeArgs {
  root: string
  outDir: string
  options: ResolvedImageOptions
  logger: PluginLogger
  sharp: SharpFactoryLike
  basePrefix: string
}

async function optimizeOutput({
  root,
  outDir,
  options,
  logger,
  sharp,
  basePrefix,
}: OptimizeArgs): Promise<void> {
  const supported = new Set<string>(SUPPORTED_EXTENSIONS)
  const matcher = createMatcher(options.include, options.exclude)
  const files = await listFiles(outDir)
  const imageFiles = files.filter(
    (id) => supported.has(extname(id).slice(1).toLowerCase()) && matcher(id),
  )
  const htmlFiles = files.filter((id) => /\.(?:html|htm)$/i.test(id))

  const cachePath = options.cacheFile
    ? isAbsolute(options.cacheFile)
      ? options.cacheFile
      : resolve(root, options.cacheFile)
    : null
  const cacheDir = cachePath
    ? join(dirname(cachePath), basename(cachePath, extname(cachePath)))
    : null
  const fingerprint = createCacheFingerprint(options)
  let cache = createEmptyCache(fingerprint)
  if (cachePath) {
    const cached = parseCache(await readTextIfExists(cachePath))
    if (cached && cached.version === CACHE_VERSION && cached.fingerprint === fingerprint) {
      cache = cached
    } else if (cached) {
      logger.debug('configuration changed; cache invalidated')
    }
  }

  const manifests = new Map<string, SrcsetManifest>()
  const entries: Record<string, CacheEntry> = {}
  let optimized = 0
  let skipped = 0
  let bytesSaved = 0

  for (const id of imageFiles) {
    const absolutePath = join(outDir, id)
    let source: Buffer
    try {
      source = await readFile(absolutePath)
    } catch {
      continue
    }

    const hash = sha256(source)
    const cached = cache.entries[id]

    // A cache hit restores the previously generated bytes. Vite re-copies public
    // assets on every build, so merely skipping would leave an unoptimized file.
    if (cached && cached.hash === hash && cacheDir && Array.isArray(cached.blobs)) {
      try {
        const restored = await Promise.all(
          cached.blobs.map(async (blob) => ({
            path: blob.path,
            data: await readFile(join(cacheDir, blob.name)),
          })),
        )
        for (const file of restored) await writeFile(join(outDir, file.path), file.data)
        skipped += 1
        entries[id] = cached
        if (cached.manifest) manifests.set(id, cached.manifest)
        continue
      } catch {
        logger.debug(`cache blobs missing for ${id}; reprocessing`)
      }
    }

    try {
      const result = await processImage(sharp, id, source, options)
      for (const file of result.generated) await writeFile(join(outDir, file.path), file.data)

      const blobs: CacheBlob[] = []
      if (cacheDir) {
        const folder = join(cacheDir, hash)
        await mkdir(folder, { recursive: true })
        for (const [index, file] of result.generated.entries()) {
          const name = `${index}.bin`
          await writeFile(join(folder, name), file.data)
          blobs.push({ path: file.path, name: `${hash}/${name}` })
        }
      }

      optimized += 1
      bytesSaved += result.saved
      entries[id] = {
        hash,
        outputs: result.generated.map((file) => file.path),
        blobs,
        ...(result.manifest ? { manifest: result.manifest } : {}),
      }
      if (result.manifest) manifests.set(id, result.manifest)
      logger.debug(`${id}: ${formatBytes(result.saved)} saved`)
    } catch (error) {
      logger.warn(`could not optimize ${id}: ${describeError(error)}`)
    }
  }

  if (manifests.size > 0) {
    await writeJsonAtomic(
      join(outDir, 'image-manifest.json'),
      `${JSON.stringify(Object.fromEntries(manifests), null, 2)}\n`,
    )
  }

  let rewritten = 0
  if (options.rewriteHtml) {
    for (const id of htmlFiles) {
      const absolutePath = join(outDir, id)
      const original = await readFile(absolutePath, 'utf8')
      const directory = toPosix(dirname(id))
      const htmlDir = directory === '.' ? '' : directory
      const result = rewriteHtmlImages(original, { htmlDir, manifests, basePrefix })
      if (result.changed) {
        await writeFile(absolutePath, result.html, 'utf8')
        rewritten += 1
      }
    }
  }

  if (cachePath) {
    await writeJsonAtomic(
      cachePath,
      serializeCache({ version: CACHE_VERSION, fingerprint, entries }),
    )
    if (cacheDir) {
      await pruneDirectories(cacheDir, new Set(Object.values(entries).map((entry) => entry.hash)))
    }
  }

  const summary = [`${optimized} optimized`, `${skipped} unchanged`]
  if (bytesSaved > 0) summary.push(`${formatBytes(bytesSaved)} saved`)
  if (rewritten > 0) summary.push(`${rewritten} HTML rewritten`)
  logger.info(imageFiles.length === 0 ? 'no images found in output directory' : summary.join(', '))
}

/** Vite plugin factory. Calling it with no arguments is the safe profile. */
export function image(options: ImagePluginOptions = {}): Plugin {
  const resolved = resolveOptions(options)
  const logger = createLogger(resolved.verbose)
  const loadSharp = createSharpLoader(logger)
  let config: ResolvedConfig | undefined

  return {
    name: 'viteauto-plugin-image',
    apply: 'build',
    enforce: 'post',
    configResolved(resolvedConfig) {
      config = resolvedConfig
    },
    async closeBundle() {
      const root = config?.root ?? process.cwd()
      const configured = config?.build?.outDir ?? 'dist'
      const outDir = isAbsolute(configured) ? configured : resolve(root, configured)
      if (!existsSync(outDir)) {
        logger.debug(`output directory does not exist: ${outDir}`)
        return
      }

      const sharp = await loadSharp()
      if (!sharp) return

      try {
        await optimizeOutput({
          root,
          outDir,
          options: resolved,
          logger,
          sharp,
          basePrefix: normalizeBasePrefix(config?.base),
        })
      } catch (error) {
        logger.error(`unexpected failure: ${describeError(error)}`)
      }
    },
  }
}
