import type { PluginLogger } from './utils/logger'
import type { SharpFactoryLike, SharpModuleLike } from './sharp-types'

/**
 * Lazily imports sharp and memoises the result in a closure.
 * A missing optional dependency produces exactly one warning and resolves to `null`.
 */
export function createSharpLoader(logger: PluginLogger): () => Promise<SharpFactoryLike | null> {
  let pending: Promise<SharpFactoryLike | null> | undefined
  let warned = false

  return function loadSharp(): Promise<SharpFactoryLike | null> {
    if (!pending) {
      pending = import('sharp')
        .then((module) => {
          const candidate =
            (module as SharpModuleLike).default ?? (module as unknown as SharpFactoryLike)
          if (typeof candidate !== 'function') {
            throw new Error('module has no callable default export')
          }
          return candidate
        })
        .catch((error: unknown) => {
          if (!warned) {
            warned = true
            const reason = error instanceof Error ? error.message : String(error)
            logger.warn(
              `sharp is unavailable (${reason}). Image optimization is skipped; the build will continue.`,
            )
          }
          return null
        })
    }
    return pending
  }
}
