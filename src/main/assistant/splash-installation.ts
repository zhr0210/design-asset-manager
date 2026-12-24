import { createHash, randomUUID } from 'node:crypto'
import { constants, lstatSync, readFileSync } from 'node:fs'
import { open, lstat, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { isAbsolute, join, normalize } from 'node:path'
import { splashIdentity } from '../../shared/contracts/assistant.contract'

export interface SplashInput {
  repository: string
  quant: string
  model: string
  projector?: string
  draft?: string
}
type Evidence = { maxImages: number; tools: boolean }
type Inventory = { source: SplashInput; stamp: string; fingerprint: string }
export type Deployment = Inventory & Evidence
const manifest = 'splash-vision-v1.json'
export const splashBuild = 'd534b242883f44b1b96f7082a2e9d96c12e51c8a'
const machine = () => [splashBuild, release(), process.arch, cpus()[0]?.model]
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function invalid(): never { throw Error('ASSISTANT_INVALID_DEPLOYMENT') }

function validate(input: SplashInput) {
  const { repository, quant, model, projector, draft } = input
  if (!model || !splashIdentity(repository, quant)) invalid()
  for (const value of [model, projector, draft]) {
    if (value === undefined) continue
    if (typeof value !== 'string' || !isAbsolute(value) || normalize(value) !== value || /[\x00-\x1f]/.test(value)) invalid()
  }
  return { repository, quant, model, projector, draft }
}

export async function inspectModel(input: SplashInput, hash: boolean, signal?: AbortSignal): Promise<Inventory> {
  const source = validate(input)
  const files: string[] = []
  let nodes = 0
  async function visit(file: string, role: 'model' | 'gguf' | 'directory' | 'member', depth = 0) {
    signal?.throwIfAborted()
    if (++nodes > 1024 || depth > 6 || await realpath(file) !== file) invalid()
    const stat = await lstat(file)
    if (stat.isDirectory()) {
      if (role === 'gguf') invalid()
      const children = (await readdir(file)).sort()
      if (!children.length) invalid()
      for (const name of children) await visit(join(file, name), 'member', depth + 1)
    } else {
      if (!stat.isFile() || role === 'directory' || (role !== 'member' && !/\.gguf$/i.test(file))) invalid()
      files.push(file)
    }
  }
  const parts = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(source.model)
  if (parts) {
    const count = Number(parts[2])
    if (parts[1] !== '00001' || count < 1 || count > 128) invalid()
    for (let i = 1; i <= count; i++) {
      await visit(source.model.slice(0, parts.index) + '-' + String(i).padStart(5, '0') + parts[0].slice(6), 'gguf')
    }
  } else await visit(source.model, 'model')
  if (source.projector) await visit(source.projector, 'gguf')
  if (source.draft) await visit(source.draft, 'directory')
  const stats = async (file: string) => {
    const st = await lstat(file, { bigint: true })
    if (!st.isFile() || await realpath(file) !== file) invalid()
    return [st.dev, st.ino, st.ctimeNs, st.mtimeNs, st.size].join(':')
  }
  const stamps = [], hashes = []
  for (const file of files) {
    const start = await stats(file)
    stamps.push([file, start])
    if (hash) {
      const digest = createHash('sha256')
      const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
      const stream = handle.createReadStream({ signal, highWaterMark: 2 ** 21 })
      for await (const chunk of stream) digest.update(chunk)
      if (start !== await stats(file)) invalid()
      hashes.push(digest.digest('hex'))
    }
  }
  const stamp = sha([machine(), source, stamps])
  return { source, stamp, fingerprint: hash ? sha([machine(), source.repository, source.quant, hashes]) : '' }
}

function validateRecord(record: Deployment) {
  if (![1, 2].includes(record.maxImages) || typeof record.tools !== 'boolean' ||
      (record.tools && record.maxImages !== 2) || ![record.stamp, record.fingerprint].every(
        x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x))) invalid()
  return { source: validate(record.source), stamp: record.stamp, fingerprint: record.fingerprint,
    maxImages: record.maxImages, tools: record.tools }
}

export async function writeDeployment(profile: string, inventory: Inventory, evidence: Evidence) {
  const record = validateRecord({ ...inventory, ...evidence })
  if ((await inspectModel(record.source, false)).stamp !== record.stamp) invalid()
  const file = join(profile, manifest)
  const tmp = file + '.' + randomUUID()
  try {
    await writeFile(tmp, JSON.stringify({ record, digest: sha(record) }), { flag: 'wx', mode: 0o600 })
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true })
  }
}

export function readDeployment(profile: string): Deployment | undefined {
  try {
    const file = join(profile, manifest)
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > 32768 || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) return
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    const record = validateRecord(saved.record)
    if (sha(record) === saved.digest) return record
  } catch { return }
}
