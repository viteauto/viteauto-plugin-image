import type { QualityMap, SidecarFormat } from '../types'
import type { SharpFactoryLike, SharpMetadataLike, SharpPipelineLike } from '../sharp-types'

const FORMATS: Record<string, string> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  gif: 'gif',
  svg: 'svg',
  webp: 'webp',
  avif: 'avif',
}

const DEFAULT_QUALITY: Record<string, number> = {
  png: 100,
  jpeg: 82,
  gif: 100,
  webp: 82,
  avif: 60,
}

export function formatForExtension(extension: string): string | null {
  return FORMATS[extension.toLowerCase()] ?? null
}

export function normalizeFormat(format: string | undefined): string | null {
  if (!format) return null
  return formatForExtension(format.toLowerCase())
}

function clampQuality(value: number): number {
  if (!Number.isFinite(value)) return 82
  return Math.min(100, Math.max(1, Math.round(value)))
}

export function resolveQuality(quality: number | QualityMap | undefined, format: string): number {
  if (typeof quality === 'number') return clampQuality(quality)
  const map = (quality ?? {}) as Record<string, number | undefined>
  const alias = format === 'jpeg' ? 'jpg' : format
  return clampQuality(map[format] ?? map[alias] ?? DEFAULT_QUALITY[format] ?? 82)
}

function formatOptions(format: string, quality: number): Record<string, unknown> {
  switch (format) {
    case 'jpeg':
      return { quality, mozjpeg: true, progressive: true, optimizeCoding: true }
    case 'png':
      return quality < 100
        ? { compressionLevel: 9, palette: true, quality }
        : { compressionLevel: 9 }
    case 'webp':
      return { quality, effort: 4, smartSubsample: true }
    case 'avif':
      return { quality, effort: 4 }
    default:
      return {}
  }
}

function preserveMetadata(pipeline: SharpPipelineLike): SharpPipelineLike {
  if (typeof pipeline.keepMetadata === 'function') return pipeline.keepMetadata()
  if (typeof pipeline.withMetadata === 'function') return pipeline.withMetadata()
  return pipeline
}

export async function readImageMetadata(
  sharp: SharpFactoryLike,
  input: Buffer,
): Promise<SharpMetadataLike> {
  return sharp(input, { animated: true }).metadata()
}

/** Re-encodes in the same format. sharp's default output path strips EXIF, GPS and ICC. */
export async function reencodeImage(
  sharp: SharpFactoryLike,
  input: Buffer,
  options: { cleanMetadata: boolean; quality: number | QualityMap; format?: string },
): Promise<Buffer> {
  const probe = await readImageMetadata(sharp, input)
  const format = normalizeFormat(options.format ?? probe.format) ?? 'png'
  let pipeline = sharp(input, { animated: true })
  if (!options.cleanMetadata) pipeline = preserveMetadata(pipeline)
  pipeline = pipeline.toFormat(format, formatOptions(format, resolveQuality(options.quality, format)))
  return pipeline.toBuffer()
}

export async function convertImage(
  sharp: SharpFactoryLike,
  input: Buffer,
  format: SidecarFormat,
  quality: number | QualityMap,
): Promise<Buffer> {
  let pipeline = sharp(input, { animated: true })
  pipeline = pipeline.toFormat(format, formatOptions(format, resolveQuality(quality, format)))
  return pipeline.toBuffer()
}

export async function resizeImage(
  sharp: SharpFactoryLike,
  input: Buffer,
  width: number,
  format: string,
  quality: number | QualityMap,
): Promise<Buffer> {
  let pipeline = sharp(input, { animated: true })
  pipeline = pipeline
    .resize({ width, withoutEnlargement: true, fastShrinkOnLoad: true })
    .toFormat(format, formatOptions(format, resolveQuality(quality, format)))
  return pipeline.toBuffer()
}

export async function createLqip(
  sharp: SharpFactoryLike,
  input: Buffer,
  width: number,
  quality: number,
): Promise<string> {
  const buffer = await sharp(input)
    .resize({ width: Math.max(1, width), withoutEnlargement: true })
    .toFormat('webp', { quality: clampQuality(quality), effort: 3 })
    .toBuffer()
  return `data:image/webp;base64,${buffer.toString('base64')}`
}

export function sidecarPath(
  id: string,
  format: SidecarFormat,
  naming: 'append' | 'replace',
): string {
  if (naming === 'replace') {
    const dot = id.lastIndexOf('.')
    return `${dot > 0 ? id.slice(0, dot) : id}.${format}`
  }
  return `${id}.${format}`
}

export function variantPath(id: string, width: number, format?: string): string {
  const dot = dotIndex(id)
  const base = dot > 0 ? id.slice(0, dot) : id
  const extension = format ?? (dot > 0 ? id.slice(dot + 1) : 'png')
  return `${base}@${width}w.${extension}`
}

export function manifestPath(id: string): string {
  return `${id}.srcset.json`
}

function dotIndex(id: string): number {
  const slash = id.lastIndexOf('/')
  const dot = id.lastIndexOf('.')
  return dot > slash ? dot : -1
}
