import { execFile } from 'node:child_process'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type Database from 'better-sqlite3'
import { createGateway, type Gateway } from '../../../host-inference/gateway.mjs'
import type { LocalInferenceStatus } from '../../shared/contracts/local-inference.contract'
import type { InferenceHost } from '../inference-host/inference-host'
import { CHINA_MODEL_MIRROR, openChinaMirrorFile } from '../model-library-workspace/china-model-mirror'
import type { PublicModelFetch } from '../model-library-workspace/huggingface-model-source'
import { transferModelFile } from '../model-library-workspace/model-file-transfer'
import type { ManagedGgufPackages } from '../services/ai-runtime/managed-gguf-packages'
import { writeHalfFloats } from './half-floats'
import { HALF_FLOATS_FILE, LOCAL_MODEL_FILES, localModels, type LocalModelFile } from './local-models'

interface LocalRecord {
  state: 'installing' | 'paused' | 'failed' | 'ready'
  error: string | null
  port: number
  keySha256: string
  processor: boolean
  /** The host in use when the owner asked for the install. Connecting to a different one meanwhile is their later choice. */
  replaces: string | null
  /** Size and time of each verified file, so a start need not read three gigabytes again. */
  files: Record<string, string>
}
const SPARE_BYTES = 1.5 * 1024 ** 3
const known = /^(MODEL|NATIVE|LOCAL)_[A-Z_]+$/
const code = (error: unknown) => error instanceof Error && known.test(error.message) ? error.message : 'MODEL_SOURCE_UNAVAILABLE'

/** Installs and runs the two required models on this computer, then connects to them as this app's inference host. */
export function createLocalInference(d: {
  database: Database.Database
  root: string
  engine: Pick<ManagedGgufPackages, 'prepare' | 'status' | 'reset'>
  fetch: PublicModelFetch
  host: Pick<InferenceHost, 'status' | 'review' | 'confirm' | 'disconnect' | 'refresh'>
  changed(): void
  files?: readonly LocalModelFile[]
  models?: typeof localModels
  retryMs?: number
}) {
  const files = d.files ?? LOCAL_MODEL_FILES, models = d.models ?? localModels, folder = join(d.root, 'models')
  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0)
  d.database.exec('CREATE TABLE IF NOT EXISTS local_inference(singleton INTEGER PRIMARY KEY CHECK(singleton=1),record TEXT NOT NULL)')
  const done = new Map<string, number>()
  let phase: LocalInferenceStatus['phase'] = null, gateway: Gateway | undefined, stop: AbortController | undefined
  let running: Promise<void> | undefined, closed = false, told = 0, engineReady: Awaited<ReturnType<typeof d.engine.prepare>> | undefined

  const read = (): LocalRecord | null => {
    const row = d.database.prepare('SELECT record FROM local_inference WHERE singleton=1').pluck().get()
    return typeof row === 'string' ? JSON.parse(row) : null
  }
  function save(change: Partial<LocalRecord>) {
    const next: LocalRecord = { ...(read() ?? { state: 'installing', error: null, port: 0, keySha256: '', processor: false, replaces: null, files: {} }), ...change }
    d.database.prepare('INSERT INTO local_inference VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET record=excluded.record').run(JSON.stringify(next))
    d.changed()
  }
  const address = (port: number) => `http://127.0.0.1:${port}`
  function inUse(record = read()) {
    const host = d.host.status()
    return Boolean(record?.port && host.configured && host.address === address(record.port))
  }
  function status(): LocalInferenceStatus {
    const record = read()
    return { supported: true, state: record?.state ?? 'absent', inUse: record?.state === 'ready' && inUse(record), connected: inUse(record), phase,
      doneBytes: record?.state === 'ready' ? totalBytes : [...done.values()].reduce((sum, bytes) => sum + bytes, 0), totalBytes, error: record?.error ?? null }
  }
  function progress(name: string, bytes: number) {
    done.set(name, bytes)
    if (Date.now() - told < 400) return
    told = Date.now()
    d.changed()
  }
  const stamp = async (name: string) => {
    const stat = await fs.lstat(join(folder, name)).catch(() => null)
    return stat?.isFile() ? `${stat.size}:${stat.mtimeMs}` : null
  }
  async function present(record: LocalRecord) {
    for (const file of files) if (!record.files[file.name] || await stamp(file.name) !== record.files[file.name]) return false
    return true
  }
  /** What earlier attempts left on disk, so the bar continues from there and only the rest needs room. */
  async function measure() {
    for (const { name, bytes } of files) {
      const size = async (path: string) => (await fs.lstat(path).catch(() => null))?.size ?? 0
      done.set(name, Math.min(bytes, await size(join(folder, name)) || await size(join(folder, name + '.part'))))
    }
  }

  async function download(file: LocalModelFile, signal: AbortSignal) {
    const target = join(folder, file.name)
    const url = `${CHINA_MODEL_MIRROR}/api/v1/models/${file.repository}/repo?Revision=${file.revision}&FilePath=${encodeURIComponent(file.name)}`
    for (let failures = 0, damaged = 0; ;) {
      const before = done.get(file.name) ?? 0, attempt = new AbortController()
      let last = Date.now()
      // A silent connection never fails by itself. Checking a finished file is reading, not waiting, so it is left alone.
      const watch = setInterval(() => { if (Date.now() - last > 60000 && done.get(file.name) !== file.bytes) attempt.abort() }, 5000)
      try {
        const known = read()?.files[file.name]
        if (known && known === await stamp(file.name)) return progress(file.name, file.bytes)
        await transferModelFile({ file, stage: folder, fetch: d.fetch, signal: AbortSignal.any([signal, attempt.signal]),
          open: (offset, stopped) => openChinaMirrorFile({ ...file, committedAt: 0, downloadUrl: url }, offset, d.fetch, stopped),
          progress: bytes => { last = Date.now(); progress(file.name, bytes) } })
        const verified = await stamp(file.name)
        save({ files: { ...read()?.files, ...(verified ? { [file.name]: verified } : {}) } })
        return
      } catch (error) {
        signal.throwIfAborted()
        if (code(error) === 'MODEL_FILE_INTEGRITY_FAILED') {
          // Both names are ours. Bytes that failed the check cannot be continued.
          await fs.rm(target, { force: true })
          await fs.rm(target + '.part', { force: true })
          done.set(file.name, 0)
          if (++damaged > 1) throw error
        }
        failures = (done.get(file.name) ?? 0) > before ? 1 : failures + 1
        if (failures > 5) throw error
        await delay((d.retryMs ?? 1500) * 2 ** (failures - 1), undefined, { signal })
      } finally { clearInterval(watch) }
    }
  }
  async function engine(signal: AbortSignal) {
    for (let failures = 1; ; failures++) {
      const attempt = new AbortController()
      let seen = -1, last = Date.now()
      const watch = setInterval(() => {
        const { completedBytes } = d.engine.status()
        if (completedBytes !== seen) { seen = completedBytes; last = Date.now() }
        else if (Date.now() - last > 60000) attempt.abort()
      }, 5000)
      try { return engineReady ??= await d.engine.prepare('macos-arm64', AbortSignal.any([signal, attempt.signal])) } catch (error) {
        signal.throwIfAborted()
        const reason = error instanceof Error ? error.message : ''
        if (reason === 'MODEL_DISK_SPACE_INSUFFICIENT') throw error
        const network = attempt.signal.aborted || /^MODEL_(SOURCE|TRANSFER)_/.test(reason)
        if (failures >= 3) throw Error(network ? 'NATIVE_RUNTIME_SOURCE_UNAVAILABLE' : 'MODEL_FILE_INTEGRITY_FAILED')
        // Anything else means the package on disk is not the one we pinned, and checking it again cannot help.
        if (!network) await d.engine.reset('macos-arm64')
        await delay((d.retryMs ?? 1500) * failures, undefined, { signal })
      } finally { clearInterval(watch) }
    }
  }

  /** Models of ours that outlived a crash would hold memory and answer nobody. */
  async function sweep(executable: string) {
    const list = await new Promise<string>(resolve => execFile('/bin/ps', ['-axo', 'pid=,command='], { maxBuffer: 16 * 1024 ** 2 }, (_error, out) => resolve(out ?? '')))
    for (const line of list.split('\n')) {
      const [, pid, command] = /^\s*(\d+) (.*)$/.exec(line) ?? []
      if (command?.startsWith(executable + ' ')) try { process.kill(Number(pid), 'SIGTERM') } catch {}
    }
  }
  /** A virtual Mac's graphics card aborts on the picture encoder and is slower than the processor. Asking by name works even when memory is too short for a trial. */
  const virtualGraphics = (executable: string) => new Promise<boolean>(resolve => execFile(executable, ['--list-devices'], { timeout: 20000 },
    (_error, out, err) => resolve(/paravirtual/i.test(`${out}${err}`))))
  /** Made here instead of downloaded: the publisher offers the picture encoder in one number format only. */
  async function halves(signal: AbortSignal) {
    const target = join(folder, HALF_FLOATS_FILE), made = read()?.files[HALF_FLOATS_FILE]
    if (made && made === await stamp(HALF_FLOATS_FILE)) return
    await fs.rm(target, { force: true })
    await fs.rm(target + '.part', { force: true })
    const disk = await fs.statfs(folder)
    if (disk.bavail * disk.bsize < files[1].bytes + 256 * 1024 ** 2) throw Error('MODEL_DISK_SPACE_INSUFFICIENT')
    await writeHalfFloats(join(folder, files[1].name), target + '.part', signal)
    await fs.rename(target + '.part', target)
    save({ files: { ...read()?.files, [HALF_FLOATS_FILE]: (await stamp(HALF_FLOATS_FILE))! } })
  }
  async function open(input: { port: number; keySha256: string; processor: boolean }, signal: AbortSignal) {
    const binding = await engine(signal)
    if (input.processor) await halves(signal)
    await gateway?.close()
    gateway = undefined
    await sweep(binding.executable)
    signal.throwIfAborted()
    const next = createGateway({ listen: '127.0.0.1', port: input.port, keySha256: input.keySha256,
      models: models({ executable: binding.executable, engine: binding.fingerprint, folder, processor: input.processor }) })
    await next.listen()
    gateway = next
  }
  /** Asks one model for the smallest possible answer. A computer that is only short of memory right now can still use it later. */
  async function runs(port: number, key: string, path: string, body: object, signal: AbortSignal) {
    const response = await fetch(address(port) + path, { method: 'POST', signal, body: JSON.stringify(body),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' } })
    const answer = await response.json().catch(() => null) as { error?: { code?: string } } | null
    return response.ok || answer?.error?.code === 'HOST_MEMORY_LOW'
  }
  const other = () => { const host = d.host.status(); return host.configured && !inUse() ? host.address : null }
  const superseded = () => { const now = other(); return now !== null && now !== read()?.replaces }
  /** Installed but not connected: the owner chose another computer while this ran. */
  async function keep() {
    await gateway?.close()
    gateway = undefined
    save({ state: 'ready', error: null, port: 0 })
  }
  /** A fresh key and a free port, a trial of both models, then the same confirmation any other host goes through. */
  async function connect(signal: AbortSignal) {
    phase = 'checking'
    d.changed()
    const key = randomBytes(24).toString('hex'), keySha256 = createHash('sha256').update(key).digest('hex')
    let processor = read()?.processor || await virtualGraphics((await engine(signal)).executable), port = 0
    const start = async () => {
      for (let tries = 0; ; tries++) {
        // Below the range the system hands out to outgoing connections, so the address survives restarts.
        port = randomInt(20000, 40000)
        try { return await open({ port, keySha256, processor }, signal) }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || tries > 8) throw error }
      }
    }
    const sees = () => runs(port, key, '/v1/chat/completions', { model: 'minicpm-v-4.7-1b', max_tokens: 1, messages: [{ role: 'user', content: '好' }] }, signal)
    await start()
    if (!await runs(port, key, '/v1/embeddings', { model: 'embeddinggemma-2', input: [{ type: 'query', value: '好' }] }, signal)) throw Error('LOCAL_MODEL_START_FAILED')
    if (!await sees()) {
      if (processor) throw Error('LOCAL_MODEL_START_FAILED')
      processor = true
      await start()
      if (!await sees()) throw Error('LOCAL_MODEL_START_FAILED')
    }
    signal.throwIfAborted()
    if (superseded()) return keep()
    try {
      const review = await d.host.review({ address: address(port), key }, signal)
      signal.throwIfAborted()
      await d.host.confirm(review.receipt)
    } catch {
      signal.throwIfAborted()
      throw Error('LOCAL_CONNECT_FAILED')
    }
    save({ state: 'ready', error: null, port, keySha256, processor })
  }

  async function install(signal: AbortSignal) {
    await fs.mkdir(folder, { recursive: true, mode: 0o700 })
    await measure()
    const missing = totalBytes - [...done.values()].reduce((sum, bytes) => sum + bytes, 0)
    const disk = await fs.statfs(folder)
    if (missing && disk.bavail * disk.bsize < missing + SPARE_BYTES) throw Error('MODEL_DISK_SPACE_INSUFFICIENT')
    phase = 'downloading'
    d.changed()
    // The mirror limits each connection, so the files come together. One failure stops the others; their parts stay.
    const group = new AbortController(), both = AbortSignal.any([signal, group.signal])
    let first: unknown
    await Promise.all([engine(both), ...files.map(file => download(file, both))]
      .map(work => (work as Promise<unknown>).catch(error => { first ??= error; group.abort() })))
    signal.throwIfAborted()
    if (first) throw first
    if (superseded()) return keep()
    await connect(signal)
  }
  /** One job at a time. Its end is recorded unless the app is closing, so an unfinished install continues at the next start. */
  function run(work: (signal: AbortSignal) => Promise<void>) {
    if (running) return
    const control = stop = new AbortController()
    running = work(control.signal).catch(async error => {
      if (closed) return
      await gateway?.close()
      gateway = undefined
      save(control.signal.aborted ? { state: 'paused', error: null } : { state: 'failed', error: code(error) })
    }).finally(() => {
      running = undefined
      phase = null
      if (!closed) d.changed()
    })
  }
  async function resume(signal: AbortSignal) {
    const record = read()!
    phase = 'checking'
    d.changed()
    if (!await present(record)) throw Error('LOCAL_MODEL_CHANGED')
    try { await open(record, signal) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      await connect(signal)
    }
    await d.host.refresh()
    // The first look may have begun before the models were being served.
    if (d.host.status().state === 'offline') await d.host.refresh()
    // An update of this app may run the same files differently, which counts as another model. It is still our own.
    if (['changed', 'rejected'].includes(d.host.status().state)) await connect(signal)
  }

  return {
    status,
    /** Called once when the app is up. Models are only served here while they are the ones in use. */
    start() {
      const record = read()
      if (!record) return
      if (record.state === 'installing') run(install)
      else if (record.state === 'ready' && inUse(record)) run(resume)
      else void measure().then(d.changed)
    },
    install() {
      if (!running && !(read()?.state === 'ready' && inUse() && gateway && ['online', 'checking'].includes(d.host.status().state))) {
        save({ state: 'installing', error: null, replaces: other() })
        run(install)
      }
      return status()
    },
    async pause() {
      if (read()?.state === 'installing') {
        stop?.abort()
        await running
      }
      return status()
    },
    async remove() {
      while (running) { stop?.abort(); await running }
      // Takes the same single place as an install, so neither can begin while the other is under way.
      const work = (async () => {
        if (inUse()) await d.host.disconnect()
        await gateway?.close()
        gateway = undefined
        for (const name of [...files.map(file => file.name), HALF_FLOATS_FILE]) for (const path of [name, name + '.part']) await fs.rm(join(folder, path), { force: true })
        d.database.prepare('DELETE FROM local_inference').run()
        done.clear()
      })()
      running = work.catch(() => {}).finally(() => { running = undefined; d.changed() })
      await running
      await work
      return status()
    },
    async close() {
      closed = true
      stop?.abort()
      await running
      await gateway?.close()
      gateway = undefined
    },
  }
}
export type LocalInference = ReturnType<typeof createLocalInference>
