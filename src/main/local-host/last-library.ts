import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export interface LastLibrary {
  directory(): string | undefined
  /** False after the owner closed the library on purpose: the next start then waits for a choice. */
  opensAtStart(): boolean
  opened(directory: string): void
  closed(): void
}

/** The folder stays in Main. A lost or damaged file only means the next start asks again. */
export function createLastLibrary(file: string): LastLibrary {
  let value: { directory: string; open: boolean } | undefined
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (typeof saved?.directory === 'string' && path.isAbsolute(saved.directory)) value = { directory: saved.directory, open: saved.open === true }
  } catch { /* first start */ }
  const save = (next: { directory: string; open: boolean }) => {
    if (value?.directory === next.directory && value.open === next.open) return
    value = next
    const temporary = `${file}.${randomUUID()}.tmp`
    try {
      fs.writeFileSync(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temporary, file)
    } catch {
      fs.rmSync(temporary, { force: true })
    }
  }
  return {
    directory: () => value?.directory,
    opensAtStart: () => value?.open === true,
    opened: directory => save({ directory, open: true }),
    closed: () => { if (value) save({ ...value, open: false }) },
  }
}
