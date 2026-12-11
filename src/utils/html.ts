import type { SidecarFormat, SrcsetManifest } from '../types'
import { normalizePosixPath, relativizeForHtml, toPosix } from './glob'

interface HtmlAttribute {
  name: string
  value: string | null
  quote: '"' | "'" | null
}

export interface RewriteContext {
  /** Output-root-relative directory containing the HTML file, or `''`. */
  htmlDir: string
  manifests: Map<string, SrcsetManifest>
  /** Bare Vite `base` prefix, e.g. `sub` for `base: '/sub/'`. */
  basePrefix?: string
}

const ATTRIBUTE_PATTERN = /([^\s"'=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
const REMOTE_SOURCE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i
const SIDECAR_ORDER: SidecarFormat[] = ['avif', 'webp']

export function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

function parseAttributes(content: string): HtmlAttribute[] {
  const attributes: HtmlAttribute[] = []
  for (const match of content.matchAll(ATTRIBUTE_PATTERN)) {
    const value = match[2] ?? match[3] ?? match[4] ?? null
    const quote =
      match[2] !== undefined ? '"' : match[3] !== undefined ? "'" : match[4] !== undefined ? null : null
    attributes.push({ name: match[1], value, quote })
  }
  return attributes
}

function serializeAttributes(attributes: HtmlAttribute[]): string {
  return attributes
    .map((attribute) => {
      if (attribute.value === null) return attribute.name
      const quote = attribute.quote ?? '"'
      const value =
        quote === '"'
          ? attribute.value.replace(/"/g, '&quot;')
          : attribute.value.replace(/'/g, '&#39;')
      return `${attribute.name}=${quote}${value}${quote}`
    })
    .join(' ')
}

function findTagEnd(html: string, start: number): number {
  let quote = ''
  for (let index = start + 1; index < html.length; index += 1) {
    const char = html[index]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return index
    }
  }
  return html.length - 1
}

function resolveSource(
  src: string,
  htmlDir: string,
  basePrefix: string,
): { id: string; absolute: boolean } | null {
  let clean = toPosix(src).split(/[?#]/, 1)[0]
  if (clean.includes('%')) {
    try {
      clean = decodeURIComponent(clean)
    } catch {
      // Keep the raw value when the URL is not valid percent-encoding.
    }
  }
  if (!clean || REMOTE_SOURCE.test(clean)) return null
  const absolute = clean.startsWith('/')
  let path = absolute ? clean.slice(1) : clean
  if (basePrefix && path.startsWith(`${basePrefix}/`)) path = path.slice(basePrefix.length + 1)
  const id = normalizePosixPath(absolute ? path : `${htmlDir}/${path}`)
  return id ? { id, absolute } : null
}

/** Converts every `path descriptor` candidate from output-root space into HTML space. */
export function relativizeSrcset(
  value: string,
  htmlDir: string,
  absolute: boolean,
  basePrefix = '',
): string {
  return value
    .split(',')
    .map((part) => {
      const candidate = part.trim()
      if (!candidate) return ''
      const separator = candidate.search(/\s/)
      const path = separator === -1 ? candidate : candidate.slice(0, separator)
      const descriptor = separator === -1 ? '' : candidate.slice(separator).trim()
      return `${toPosix(relativizeForHtml(path, htmlDir, absolute, basePrefix))}${descriptor ? ` ${descriptor}` : ''}`
    })
    .filter(Boolean)
    .join(', ')
}

function injectLqip(attributes: HtmlAttribute[], lqip: string): void {
  const style = `background-image:url(${lqip});background-size:cover;background-position:center`
  const existing = attributes.find((attr) => attr.name.toLowerCase() === 'style')
  if (existing) {
    existing.value = `${style};${existing.value ?? ''}`
    existing.quote = '"'
  } else {
    attributes.push({ name: 'style', value: style, quote: '"' })
  }
}

export interface HtmlRewriteResult {
  html: string
  changed: boolean
}

/**
 * Pure HTML transform: replaces matching `<img>` tags with `<picture>` + `srcset`
 * and injects LQIP as an inline background. Comments, `<script>` and `<style>`
 * bodies are copied verbatim.
 */
export function rewriteHtmlImages(html: string, context: RewriteContext): HtmlRewriteResult {
  let output = ''
  let index = 0
  let changed = false
  let pictureDepth = 0
  const pictureInsertAt: number[] = []

  while (index < html.length) {
    if (html.startsWith('<!--', index)) {
      const end = html.indexOf('-->', index + 4)
      const stop = end === -1 ? html.length : end + 3
      output += html.slice(index, stop)
      index = stop
      continue
    }

    const rest = html.slice(index)
    const container = /^<(script|style)\b/i.exec(rest)
    if (container) {
      const openEnd = html.indexOf('>', index)
      if (openEnd === -1) {
        output += rest
        break
      }
      const closePattern = new RegExp(`</${container[1]}\\s*>`, 'gi')
      closePattern.lastIndex = openEnd + 1
      const closeMatch = closePattern.exec(html)
      const stop = closeMatch ? closePattern.lastIndex : html.length
      output += html.slice(index, stop)
      index = stop
      continue
    }

    const pictureOpen = /^<picture(?=[\s/>])[^>]*>/i.exec(rest)
    if (pictureOpen) {
      pictureDepth += 1
      output += pictureOpen[0]
      pictureInsertAt.push(output.length)
      index += pictureOpen[0].length
      continue
    }
    const pictureClose = /^<\/picture\s*>/i.exec(rest)
    if (pictureClose) {
      pictureDepth = Math.max(0, pictureDepth - 1)
      pictureInsertAt.pop()
      output += pictureClose[0]
      index += pictureClose[0].length
      continue
    }

    if (/^<img(?=[\s/>])/i.test(rest)) {
      const end = findTagEnd(html, index)
      const tag = html.slice(index, end + 1)
      const innerEnd = tag.endsWith('/>') ? -2 : -1
      const attributes = parseAttributes(tag.slice(4, innerEnd))
      const source = attributes.find((attr) => attr.name.toLowerCase() === 'src')

      let replacement = tag
      if (source?.value) {
        const resolved = resolveSource(source.value, context.htmlDir, context.basePrefix ?? '')
        const manifest = resolved ? context.manifests.get(resolved.id) : undefined
        if (resolved && manifest) {
          const { absolute } = resolved
          const sourceMarkup = SIDECAR_ORDER.flatMap((format) => {
            const value = manifest.sources[format]
            if (!value) return []
            const srcset = relativizeSrcset(value, context.htmlDir, absolute, context.basePrefix ?? '')
            return [`<source type="image/${format}" srcset="${escapeAttribute(srcset)}">`]
          }).join('')

          const originalSrcset = manifest.sources.original ?? manifest.srcset
          if (originalSrcset) {
            const srcset = relativizeSrcset(originalSrcset, context.htmlDir, absolute, context.basePrefix ?? '')
            const existing = attributes.find((attr) => attr.name.toLowerCase() === 'srcset')
            if (existing) {
              existing.value = srcset
              existing.quote = '"'
            } else {
              attributes.push({ name: 'srcset', value: srcset, quote: '"' })
            }
          }
          if (manifest.lqip) injectLqip(attributes, manifest.lqip)

          const imgTag = `<img ${serializeAttributes(attributes)}>`
          if (sourceMarkup && pictureDepth > 0) {
            // Reuse the author's <picture>: insert our sources before existing ones.
            const insertionPoint = pictureInsertAt[pictureInsertAt.length - 1]
            if (insertionPoint !== undefined) {
              output = `${output.slice(0, insertionPoint)}${sourceMarkup}${output.slice(insertionPoint)}`
              changed = true
            }
            replacement = imgTag
          } else if (sourceMarkup) {
            replacement = `<picture>${sourceMarkup}${imgTag}</picture>`
          } else {
            replacement = imgTag
          }
          if (replacement !== tag) changed = true
        }
      }

      output += replacement
      index = end + 1
      continue
    }

    output += html[index]
    index += 1
  }

  return { html: output, changed }
}
