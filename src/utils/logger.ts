export interface PluginLogger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
  debug(message: string): void
}

export const LOG_PREFIX = '[viteauto-plugin-image]'

/** Returns a logger whose every line carries the plugin prefix. */
export function createLogger(verbose: boolean): PluginLogger {
  return {
    info(message) {
      console.log(`${LOG_PREFIX} ${message}`)
    },
    warn(message) {
      console.warn(`${LOG_PREFIX} ${message}`)
    },
    error(message) {
      console.error(`${LOG_PREFIX} ${message}`)
    },
    debug(message) {
      if (verbose) console.log(`${LOG_PREFIX} ${message}`)
    },
  }
}
