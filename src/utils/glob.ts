import type { ImageFilterPattern } from '../types'

export function toPosix(value: string): string {
  return value.replace(/\\/g, '/')
}

function asArray(pattern: ImageFilterPattern | undefined): Array<string | RegExp> {
  if (pattern === undefined) return []
  return Array.isArray(pattern) ? pattern : [pattern]
}

function isNegated(pattern: string | RegExp): boolean {
  return typeof pattern === 'string' && pattern.startsWith('!')
}

function unwrap(pattern: string | RegExp): string | RegExp {
  return isNegated(pattern) ? (pattern as string).slice(1) : pattern
}

function escapeRegex(char: string): string {
  return /[\\^$.+()|[\]{}]/.test(char) ? `\\${char}` : char
}

/** Converts a glob body (no anchors) into a regular-expression source. */
function globBody(glob: string): string {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i]
    if (char === '*') {
      if (glob[i + 1] === '*') {
        while (glob[i + 1] === '*') i += 1
        if (glob[i + 1] === '/') {
          i += 1
          out += '(?:.*/)?'
        } else {
          out += '.*'
        }
      } else {
        out += '[^/]*'
      }
    } else if (char === '?') {
      out += '[^/]'
    } else if (char === '{') {
      const end = glob.indexOf('}', i + 1)
      if (end > i + 1) {
        const choices = glob.slice(i + 1, end).split(',')
        out += `(?:${choices.map(globBody).join('|')})`
        i = end
      } else {
        out += '\\{'
      }
    } else if (char === '[') {
      const end = glob.indexOf(']', i + 1)
      if (end > i + 1) {
        out += glob.slice(i, end + 1)
        i = end
      } else {
        out += '\\['
      }
    } else {
      out += escapeRegex(char)
    }
  }
  return out
}

function matchesOne(path: string, pattern: string | RegExp): boolean {
  if (pattern instanceof RegExp) {
    pattern.lastIndex = 0
    return pattern.test(path)
  }
  const glob = toPosix(pattern)
  const body = globBody(glob.includes('/') ? glob : `**/${glob}`)
  return new RegExp(`^${body}$`).test(path)
}

/**
 * `include`: a positive match admits a file, a negated match rejects it (negatives win).
 * `exclude`: a positive match rejects a file, a negated match re-admits it.
 */
export function createMatcher(include?: ImageFilterPattern, exclude?: ImageFilterPattern) {
  const inc = asArray(include)
  const exc = asArray(exclude)

  return function matches(id: string): boolean {
    const path = toPosix(id)
    if (inc.length > 0) {
      const negatives = inc.filter(isNegated).map(unwrap)
      if (negatives.some((pattern) => matchesOne(path, pattern))) return false
      const positives = inc.filter((pattern) => !isNegated(pattern))
      if (positives.length > 0 && !positives.some((pattern) => matchesOne(path, pattern))) {
        return false
      }
    }
    if (exc.length > 0) {
      const negatives = exc.filter(isNegated).map(unwrap)
      if (negatives.some((pattern) => matchesOne(path, pattern))) return true
      const positives = exc.filter((pattern) => !isNegated(pattern))
      if (positives.some((pattern) => matchesOne(path, pattern))) return false
    }
    return true
  }
}

/** Collapses `.` and `..` segments of an output-root-relative POSIX path. */
export function normalizePosixPath(input: string): string {
  const segments: string[] = []
  for (const part of toPosix(input).split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (segments.length > 0) segments.pop()
      continue
    }
    segments.push(part)
  }
  return segments.join('/')
}

/** Reduces Vite's `base` to a bare path prefix; returns '' for '/', './' and full URLs. */
export function normalizeBasePrefix(base: string | undefined): string {
  if (!base || base === '/' || base === './' || /^[a-z][a-z\d+.-]*:\/\//i.test(base)) return ''
  return toPosix(base).replace(/^\/+|\/+$/g, '')
}

/** Turns an output-root-relative id into a path relative to the HTML file's directory. */
export function relativizeForHtml(
  id: string,
  htmlDir: string,
  absolute: boolean,
  basePrefix = '',
): string {
  if (absolute) return `/${basePrefix ? `${basePrefix}/` : ''}${id}`
  const base = htmlDir ? normalizePosixPath(htmlDir).split('/') : []
  const target = normalizePosixPath(id).split('/')
  while (base.length > 0 && target.length > 0 && base[0] === target[0]) {
    base.shift()
    target.shift()
  }
  const parts = [...base.map(() => '..'), ...target]
  const value = parts.join('/')
  return value.startsWith('.') ? value : `./${value}`
}
