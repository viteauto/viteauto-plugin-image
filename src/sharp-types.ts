/**
 * Minimal structural typings for the part of sharp used by this plugin.
 * Kept local on purpose: `sharp` is optional and must not be needed at type-check time.
 */
export interface SharpMetadataLike {
  format?: string
  width?: number
  height?: number
  pages?: number
}

export interface SharpPipelineLike {
  metadata(): Promise<SharpMetadataLike>
  toFormat(format: string, options?: Record<string, unknown>): SharpPipelineLike
  resize(options: Record<string, unknown>): SharpPipelineLike
  keepMetadata?(): SharpPipelineLike
  withMetadata?(options?: Record<string, unknown>): SharpPipelineLike
  toBuffer(): Promise<Buffer>
}

export interface SharpFactoryOptions {
  animated?: boolean
  density?: number
}

export type SharpFactoryLike = (
  input: Buffer | string,
  options?: SharpFactoryOptions,
) => SharpPipelineLike

export interface SharpModuleLike {
  default?: SharpFactoryLike
}
