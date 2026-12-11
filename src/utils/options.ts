import type { ImagePluginOptions, ResolvedImageOptions, SidecarFormat } from '../types'

export const DEFAULT_SIZES = [320, 640, 960, 1280] as const
export const SUPPORTED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'] as const

export function resolveOptions(input: ImagePluginOptions): ResolvedImageOptions {
  const convert = input.convert === false || input.convert === undefined
    ? false
    : {
        to: (input.convert.to ?? ['webp']) as SidecarFormat[],
        quality: input.convert.quality ?? input.quality ?? {},
        naming: input.convert.naming ?? 'append',
      }

  const lqip = input.lqip === false || input.lqip === undefined
    ? false
    : {
        width: input.lqip.width ?? 24,
        quality: input.lqip.quality ?? 30,
      }

  return {
    compress: input.compress ?? true,
    cleanMetadata: input.cleanMetadata ?? true,
    quality: input.quality ?? {},
    convert,
    sizes: input.sizes === true ? [...DEFAULT_SIZES] : Array.isArray(input.sizes) ? input.sizes : false,
    lqip,
    rewriteHtml: input.rewriteHtml ?? false,
    include: input.include,
    exclude: input.exclude,
    cacheFile: input.cacheFile === false ? false : input.cacheFile ?? '.viteauto-image-cache.json',
    verbose: input.verbose ?? false,
  }
}
