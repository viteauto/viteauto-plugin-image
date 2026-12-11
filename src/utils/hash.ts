import { createHash } from 'node:crypto'

export function sha256(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex')
}

/** Short, stable fingerprint used in cache keys and option signatures. */
export function shortHash(input: string | Buffer): string {
  return sha256(input).slice(0, 12)
}
