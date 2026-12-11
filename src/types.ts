/** A glob string (picomatch-like: `*`, `**`, `?`, `[abc]`, `{a,b}`), a RegExp, or a list of both. */
export type ImageFilterPattern = string | RegExp | Array<string | RegExp>

/** Raster/vector extensions scanned inside the build output directory. */
export type ImageFileExtension = 'png' | 'jpg' | 'jpeg' | 'gif' | 'svg' | 'webp'

/** Formats that can be emitted as sidecar files. */
export type SidecarFormat = 'webp' | 'avif'

/** Encoder quality, keyed by input format. `avif` is accepted for generated AVIF files. */
export type QualityMap = Partial<Record<ImageFileExtension | 'avif', number>>

export interface ConvertOptions {
  /** Sidecar formats to emit. Default: `['webp']`. */
  to?: SidecarFormat[]
  /** Quality override for sidecars. A number applies to every format. */
  quality?: number | QualityMap
  /**
   * `append` keeps the original name and adds a second extension (`logo.png.webp`).
   * `replace` swaps the extension (`logo.webp`). Default: `append`.
   */
  naming?: 'append' | 'replace'
}

export interface LqipOptions {
  /** Placeholder width in pixels. Default: `24`. */
  width?: number
  /** WebP quality of the placeholder (0-100). Default: `30`. */
  quality?: number
}

/** Per-image descriptor written to `<image>.srcset.json` and used by the HTML rewriter. */
export interface SrcsetManifest {
  /** Output-root-relative path of the (optimized) original image. */
  src: string
  /** Widths for which a variant was actually generated. */
  widths: number[]
  /** `srcset` string for the original format, or `''` when no variants exist. */
  srcset: string
  /** `srcset` strings by format. `original` is the source format. */
  sources: Partial<Record<SidecarFormat | 'original', string>>
  /** `data:image/webp;base64,...` placeholder, when LQIP is enabled. */
  lqip?: string
}

export interface ImagePluginOptions {
  /** Re-encode raster images in place and minify SVGs. Default: `true`. */
  compress?: boolean
  /**
   * Strip EXIF (including GPS), XMP, IPTC and ICC on output. Default: `true`.
   * Set to `false` to keep the input metadata (requires `compress: true`).
   */
  cleanMetadata?: boolean
  /**
   * Encoder quality, either one number for every lossy format or a per-format map.
   * Default: `png: 100` (lossless), `gif: 100`, `jpeg: 82`, `webp: 82`, `avif: 60`.
   */
  quality?: number | QualityMap
  /** Generate `.webp` / `.avif` sidecar files next to each image. Default: `false`. */
  convert?: ConvertOptions | false
  /**
   * Generate width variants. `true` means `[320, 640, 960, 1280]`;
   * an array supplies custom widths. Default: `false`.
   */
  sizes?: number[] | boolean
  /** Generate base64 LQIP placeholders. Default: `false`. */
  lqip?: LqipOptions | false
  /** Rewrite HTML `<img>` into `<picture>` + `srcset` and inject LQIP. Default: `false`. */
  rewriteHtml?: boolean
  /** Output-root-relative paths to process. Default: all supported images. */
  include?: ImageFilterPattern
  /** Output-root-relative paths to leave untouched. Default: none. */
  exclude?: ImageFilterPattern
  /**
   * Content-hash cache location, absolute or relative to the Vite root.
   * `false` disables caching. Default: `.viteauto-image-cache.json`.
   */
  cacheFile?: string | false
  /** Print per-file progress lines. Default: `false`. */
  verbose?: boolean
}

/** Options after defaults have been applied. */
export interface ResolvedImageOptions {
  compress: boolean
  cleanMetadata: boolean
  quality: number | QualityMap
  convert: false | Required<ConvertOptions>
  sizes: number[] | false
  lqip: false | Required<LqipOptions>
  rewriteHtml: boolean
  include?: ImageFilterPattern
  exclude?: ImageFilterPattern
  cacheFile: string | false
  verbose: boolean
}
