import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { toPosix } from './utils/glob'

/** Recursively lists regular files as output-root-relative POSIX paths. */
export async function listFiles(root: string): Promise<string[]> {
  const found: string[] = []

  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) found.push(toPosix(relative(root, full)))
    }
  }

  await walk(root)
  return found.sort()
}

export async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

/** Writes JSON through a temporary file so an interrupted build cannot corrupt the cache. */
export async function writeJsonAtomic(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, contents, 'utf8')
  await rename(temporary, path)
}

/** Removes cache blob folders that are no longer referenced by the index. */
export async function pruneDirectories(root: string, keep: Set<string>): Promise<void> {
  try {
    const entries = await readdir(root, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isDirectory() && !keep.has(entry.name)) {
        await rm(join(root, entry.name), { recursive: true, force: true })
      }
    }
  } catch {
    // No cache directory yet, or it was removed externally.
  }
}
