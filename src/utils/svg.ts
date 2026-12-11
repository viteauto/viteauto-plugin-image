/**
 * Conservative SVG cleanup: comments and redundant whitespace are always removed;
 * `<metadata>` blocks are removed only when metadata cleaning is enabled.
 * Paths, attributes and text content are never rewritten.
 */
export function minifySvg(source: string, cleanMetadata = true): string {
  let output = source.replace(/<!--[\s\S]*?-->/g, '')
  if (cleanMetadata) {
    output = output
      .replace(/<metadata\b[^>]*>[\s\S]*?<\/metadata\s*>/gi, '')
      .replace(/<metadata\b[^>]*\/>/gi, '')
  }
  return output.replace(/\s{2,}/g, ' ').trim()
}
