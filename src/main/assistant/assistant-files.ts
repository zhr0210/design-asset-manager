import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { AssistantPart, AssistantFileReport } from '../../shared/contracts/assistant-models.contract'

type State = AssistantFileReport['state']
interface LocalPart extends Omit<AssistantPart, 'role'> {
  role: string
}
export type PartConsumer = (file: LocalPart, chunk: Uint8Array) => Promise<void>
async function verifyOne(
  root: string,
  file: LocalPart,
  signal: AbortSignal,
  consume?: PartConsumer,
): Promise<State> {
  signal.throwIfAborted()
  if (!/^[\w-]*$/.test(file.folder) || !/^[\w-][\w.-]*$/.test(file.name)) return 'unsafe'
  const parent = join(root, file.folder)
  if (file.folder) {
    const folder = await lstat(parent)
    if (!folder.isDirectory() || folder.isSymbolicLink() || (await realpath(parent)) !== parent) return 'unsafe'
  }
  const path = join(parent, file.name),
    stat = await lstat(path, { bigint: true })
  if (!stat.isFile() || stat.isSymbolicLink() || (await realpath(path)) !== path) return 'unsafe'
  if (Number(stat.size) !== file.bytes) return 'mismatch'
  const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const same = (next: typeof stat) =>
      next.isFile() &&
      next.dev === stat.dev &&
      next.ino === stat.ino &&
      next.size === stat.size &&
      next.ctimeNs === stat.ctimeNs &&
      next.mtimeNs === stat.mtimeNs
    if (!same(await fd.stat({ bigint: true }))) return 'unsafe'
    const digest = createHash('sha256')
    const buffer = Buffer.allocUnsafe(Math.min(2 * 1024 * 1024, file.bytes))
    let position = 0
    while (position < file.bytes) {
      signal.throwIfAborted()
      const { bytesRead } = await fd.read(buffer, 0, Math.min(file.bytes - position, buffer.length), position)
      if (!bytesRead) return 'mismatch'
      const chunk = buffer.subarray(0, bytesRead)
      digest.update(chunk)
      if (consume) await consume(file, chunk)
      position += bytesRead
    }
    if (
      !same(await fd.stat({ bigint: true })) ||
      !same(await lstat(path, { bigint: true })) ||
      (await realpath(path)) !== path
    )
      return 'unsafe'
    return digest.digest('hex') === file.sha256 ? 'verified' : 'mismatch'
  } finally {
    await fd.close()
  }
}
/** Only files named by the Host catalog are opened. No model code is evaluated. */
export async function verifyLocalSet<T extends LocalPart>(
  selected: string,
  files: readonly T[],
  signal: AbortSignal,
  consume?: PartConsumer,
): Promise<{ role: T['role']; state: State }[]> {
  signal.throwIfAborted()
  const info = await lstat(selected)
  if (info.isSymbolicLink() || !info.isDirectory()) throw Error('请选择本机上的实际文件夹。')
  const root = await realpath(selected)
  const results: { role: T['role']; state: State }[] = []
  for (const file of files) {
    let state: State
    try {
      state = await verifyOne(root, file, signal, consume)
    } catch (error) {
      state = (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'missing' : 'unreadable'
    }
    signal.throwIfAborted()
    results.push({ role: file.role, state })
  }
  return results
}
