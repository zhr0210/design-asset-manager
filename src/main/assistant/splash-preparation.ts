import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readdir, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const receipt = 'splash-preparation-v1.json'
const id = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

async function readSmallFile(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > 1024 ** 2 || stat.uid !== process.getuid?.()) throw Error('SPLASH_PREPARATION')
    return await file.readFile('utf8')
  } finally {
    await file.close()
  }
}

// Splash consults the previous selection's model.json for unchanged file digests.
// Each process still builds its own assembly, tokenizer and runtime state.
export async function restorePreparation(profile: string, home: string, stamp: string) {
  const root = join(home, 'data/models')
  let staging = false
  try {
    const { selection, record, checksum } = JSON.parse(await readSmallFile(join(profile, receipt)))
    if (!id(selection) || typeof record !== 'string' || digest(stamp + selection + record) !== checksum) return false
    const target = join(root, '.resolved', digest(record))
    await mkdir(join(home, 'data'), { recursive: true, mode: 0o700 })
    await mkdir(root, { mode: 0o700 })
    staging = true
    await mkdir(target, { recursive: true, mode: 0o700 })
    await writeFile(join(target, 'model.json'), record, { flag: 'wx', mode: 0o600 })
    await mkdir(join(root, '.selections'))
    await symlink(target, join(root, '.selections', selection), 'dir')
    return true
  } catch {
    if (staging) await rm(root, { recursive: true, force: true })
    return false
  }
}

export async function capturePreparation(profile: string, home: string, stamp: string) {
  const root = join(home, 'data/models')
  const temp = join(profile, receipt + '.' + randomUUID())
  try {
    const links = join(root, '.selections')
    const names = await readdir(links)
    if (names.length !== 1 || !id(names[0])) return
    const selection = names[0]
    const target = await readlink(join(links, selection))
    const folder = join(root, '.resolved')
    if (!target.startsWith(folder + '/') || !id(target.slice(folder.length + 1))) return
    if (await realpath(target) !== target) return
    const record = await readSmallFile(join(target, 'model.json'))
    if (target !== join(folder, digest(record))) return
    const checksum = digest(stamp + selection + record)
    await writeFile(temp, JSON.stringify({ selection, record, checksum }), { flag: 'wx', mode: 0o600 })
    await rename(temp, join(profile, receipt))
  } catch {
    await rm(temp, { force: true }).catch(() => {})
  }
}
