import fs from 'node:fs/promises'

/**
 * Owner write access as reported by `lstat`. Windows directories never carry an
 * execute bit (Node reports 0o666), so only the write bit is meaningful there.
 */
export function ownerCanWriteDirectory(
  mode: number | bigint,
  platform: NodeJS.Platform = process.platform
): boolean {
  const required = platform === 'win32' ? 0o200n : 0o300n
  return (BigInt(mode) & required) === required
}

/**
 * Flushes directory entries after a rename or unlink. Windows rejects this for
 * every directory handle (EPERM), so there the entries reach the disk when the
 * filesystem writes them; file contents are still flushed by their own writers.
 */
export async function syncDirectory(
  directory: string,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (platform === 'win32') return
  const handle = await fs.open(directory, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}
