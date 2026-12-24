import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, readFile, writeFile, rename } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { packages, prepareFiles } from '../../scripts/test-support/retrieval-packages'
import type { ProbeRequest } from '../../scripts/test-support/encoder-process'
import type { VisualAdmission, ResidencyPermit } from '../../src/main/visual-ai/visual-admission'
import {
  RETRIEVAL_RESIDENT_BYTES,
  RETRIEVAL_COMPUTE_BYTES,
} from '../../src/main/retrieval-workspace/retrieval-model-library'
import { validateRetrievalVectors } from '../../src/main/retrieval-workspace/vector-storage'
import { cosine } from '../../src/main/retrieval-workspace/ranking'
import type { SimilarityAsset } from './ranking.ts'

const spec = packages.gemma
const root = join(homedir(), 'Models/DAM')
const key = (a: SimilarityAsset) => JSON.stringify([a.id, a.version, a.sha, spec.revision, 'jpeg-640'])
type Encode = (request: ProbeRequest) => Promise<number[][]>

export function imageIndex(directory: string | undefined, jpeg: (png: string) => Promise<Buffer>) {
  const path = directory && join(directory, '.gallery-gemma-cache.json')
  let cache: Map<string, number[]> | undefined
  async function restore() {
    if (path)
      try {
        const entries = Object.entries(JSON.parse(await readFile(path, 'utf8')))
        const vectors = validateRetrievalVectors(
          entries.map(([, v]) => v),
          entries.length,
        )
        return new Map(entries.map(([k], i) => [k, vectors[i]]))
      } catch {
        /* A missing or invalid derived index is rebuilt from the current library. */
      }
    return new Map<string, number[]>()
  }
  return async (assets: readonly SimilarityAsset[], encode: Encode) => {
    cache ??= await restore()
    const missing = assets.filter((a) => !cache!.has(key(a)))
    for (let i = 0; i < missing.length; i += 4) {
      const batch = missing.slice(i, i + 4)
      const images = await Promise.all(batch.map(async (a) => (await jpeg(a.png)).toString('base64')))
      const vectors = await encode({ kind: 'images', images })
      batch.forEach((a, j) => cache!.set(key(a), vectors[j]))
    }
    const active = new Map(assets.map((a) => [key(a), cache!.get(key(a))!]))
    if (path && (missing.length || active.size !== cache.size)) {
      const tmp = path + '.' + randomUUID()
      try {
        await writeFile(tmp, JSON.stringify(Object.fromEntries(active)), {
          flag: 'wx',
          mode: 0o600,
        })
        await rename(tmp, path)
      } finally {
        await rm(tmp, { force: true })
      }
    }
    cache = active
    return assets.map((a) => active.get(key(a))!)
  }
}

function runner(
  home: string,
  directory: string,
  resident: ResidencyPermit,
  metrics: { peakBytes: number; loadMs: number },
  signal: AbortSignal,
) {
  const child = spawn(
    join(root, 'engines/gemma2/bin/python'),
    ['-I', '-B', resolve('../..', spec.runner), directory],
    {
      cwd: home,
      env: {
        PATH: process.env.PATH,
        LANG: 'en_US.UTF-8',
        HOME: home,
        TMPDIR: home,
        TEMP: home,
        TMP: home,
        XDG_CACHE_HOME: home,
        HF_HOME: home,
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
        HF_HUB_DISABLE_TELEMETRY: '1',
        TOKENIZERS_PARALLELISM: 'false',
        OMP_NUM_THREADS: '2',
        MKL_NUM_THREADS: '2',
        CUDA_VISIBLE_DEVICES: '',
      },
    },
  )
  let sequence = 0,
    partial = '',
    stderr = 0,
    stopped = false
  let pending:
    | {
        id?: string
        count: number
        resolve: (rows: number[][]) => void
        reject: (e: Error) => void
        timer: NodeJS.Timeout
      }
    | undefined
  function fail() {
    if (pending) {
      clearTimeout(pending.timer)
      pending.reject(Error('ENCODER_UNAVAILABLE'))
      pending = undefined
    }
    stopped = true
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
  }
  const exited = new Promise<void>((done) =>
    child.once('close', () => {
      fail()
      done()
    }),
  )
  child.on('error', fail)
  child.stdin.on('error', fail)
  child.stderr.on('data', (b) => {
    if ((stderr += b.length) > 1024 ** 2) fail()
  })
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (stopped) return
    try {
      const lines = (partial + chunk).split('\n')
      partial = lines.pop()!
      if (partial.length > 4 * 1024 ** 2) throw Error()
      for (const line of lines) {
        const msg = JSON.parse(line)
        const { rssBytes, peakRamBytes } = msg.metrics
        if (
          !Number.isSafeInteger(rssBytes) ||
          rssBytes < 1 ||
          !Number.isSafeInteger(peakRamBytes) ||
          peakRamBytes < rssBytes ||
          peakRamBytes > RETRIEVAL_RESIDENT_BYTES
        )
          throw Error()
        resident.observe(rssBytes, peakRamBytes)
        metrics.peakBytes = Math.max(metrics.peakBytes, peakRamBytes)
        if (msg.kind === 'metrics') continue
        if (!pending) throw Error()
        if (pending.id === undefined) {
          if (
            msg.kind !== 'loaded' ||
            msg.dimension !== 768 ||
            !Number.isSafeInteger(msg.loadMs) ||
            msg.loadMs < 0
          )
            throw Error()
          metrics.loadMs = msg.loadMs
          resident.setPhase('executing')
          pending.resolve([])
        } else {
          if (msg.kind !== 'result' || msg.id !== pending.id) throw Error()
          pending.resolve(validateRetrievalVectors(msg.vectors, pending.count))
        }
        clearTimeout(pending.timer)
        pending = undefined
      }
    } catch {
      fail()
    }
  })
  function wait(count: number, id?: string) {
    return new Promise<number[][]>((resolve, reject) => {
      if (stopped || pending) throw Error('ENCODER_UNAVAILABLE')
      pending = { count, id, resolve, reject, timer: setTimeout(fail, 180000) }
    })
  }
  const loaded = wait(0)
  function interrupt() {
    if (pending) fail()
  }
  signal.addEventListener('abort', interrupt, { once: true })
  if (signal.aborted) fail()
  return {
    loaded,
    exited,
    async encode(request: ProbeRequest) {
      const id = String(++sequence)
      const line = JSON.stringify({ ...request, id }) + '\n'
      signal.throwIfAborted()
      if (stopped || Buffer.byteLength(line) > 4 * 1024 ** 2) throw Error('ENCODER_UNAVAILABLE')
      const reply = wait(request.kind === 'images' ? request.images.length : request.texts.length, id)
      child.stdin.write(line)
      return reply
    },
    async close() {
      signal.removeEventListener('abort', interrupt)
      resident.setPhase('releasing')
      if (!stopped) child.stdin.end('{"kind":"stop"}\n')
      const timer = setTimeout(fail, 3000)
      await exited
      clearTimeout(timer)
    },
  }
}

export function gemmaSession(
  dir: string | undefined,
  admission: VisualAdmission,
  refresh: () => Promise<unknown>,
  jpeg: (png: string) => Promise<Buffer>,
  parent?: AbortSignal,
) {
  const index = imageIndex(dir, jpeg)
  const metrics = {
    model: spec.repository,
    revision: spec.revision,
    starts: 0,
    loadMs: 0,
    peakBytes: 0,
    images: 0,
    texts: 0,
  }
  async function start(signal: AbortSignal) {
    const home = await mkdtemp(join(tmpdir(), 'dam-gemma-'))
    let resident: ResidencyPermit | undefined,
      compute: { release(): void } | undefined,
      worker: ReturnType<typeof runner> | undefined
    let cleanup: Promise<void> | undefined
    const release = () =>
      (cleanup ??= (async () => {
        await worker?.close()
        compute?.release()
        resident?.release()
        await rm(home, { recursive: true, force: true })
      })())
    try {
      const directory = join(home, 'model')
      await prepareFiles(spec.files, join(root, spec.repository), directory, signal)
      await refresh()
      resident = admission.reserveResident('gallery:' + randomUUID(), RETRIEVAL_RESIDENT_BYTES, signal)
      compute = await admission.reserveLocalWork(
        'retrieval',
        RETRIEVAL_COMPUTE_BYTES,
        AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      )
      signal.throwIfAborted()
      worker = runner(home, directory, resident, metrics, signal)
      metrics.starts++
      await worker.loaded
      compute.release()
      compute = undefined
      resident.setPhase('idle')
      const encode = worker.encode
      return {
        exited: worker.exited,
        close: release,
        encode: async (req: ProbeRequest) => {
          const permit = await admission.reserveLocalWork(
            'retrieval',
            RETRIEVAL_COMPUTE_BYTES,
            AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          )
          try {
            resident!.setPhase('executing')
            const rows = await encode(req)
            metrics[req.kind] += rows.length
            resident!.setPhase('idle')
            return rows
          } catch (error) {
            await release()
            throw error
          } finally {
            permit.release()
          }
        },
      }
    } catch (error) {
      await release()
      throw error
    }
  }
  return { ...encoderQueue(index, start, parent), metrics }
}

type Encoder = {
  encode: Encode
  exited: Promise<void>
  close: () => Promise<void>
}
export function encoderQueue(
  index: ReturnType<typeof imageIndex>,
  start: (signal: AbortSignal) => Promise<Encoder>,
  parent?: AbortSignal,
) {
  const controller = new AbortController()
  const signal = controller.signal
  let tail = Promise.resolve(),
    closing: Promise<void> | undefined
  let current: Encoder | undefined
  let releasing = Promise.resolve()
  function retire(worker: Encoder) {
    if (current === worker) {
      current = undefined
      releasing = worker.close()
      void releasing.catch(() => {})
    }
    return releasing
  }
  async function acquire() {
    if (current) return current
    await releasing
    signal.throwIfAborted()
    const worker = await start(signal)
    current = worker
    void worker.exited.then(() => {
      void retire(worker)
    })
    return worker
  }
  const pending = new Map<string, Promise<Map<string, number>>>()
  async function similarity(query: string, assets: readonly SimilarityAsset[]) {
    signal.throwIfAborted()
    const identity = JSON.stringify([query, assets.map(key)])
    const active = pending.get(identity)
    if (active) return new Map(await active)
    const result = run(assets, query)
    pending.set(identity, result)
    try {
      return await result
    } finally {
      pending.delete(identity)
    }
  }
  function run(assets: readonly SimilarityAsset[], query?: string) {
    const op = tail.then(async () => {
      signal.throwIfAborted()
      if (!assets.length) return new Map<string, number>()
      const worker = await acquire()
      const encode: Encode = async (request) => {
        try {
          return await worker.encode(request)
        } catch (error) {
          await retire(worker)
          throw error
        }
      }
      const vectors = await index(assets, encode)
      signal.throwIfAborted()
      if (!query) return new Map<string, number>()
      const [text] = await encode({ kind: 'texts', texts: [query] })
      return new Map(assets.map((a, i) => [a.id, cosine(text, vectors[i])]))
    })
    tail = op.then(
      () => {},
      () => {},
    )
    return op
  }
  function close() {
    if (!closing) {
      parent?.removeEventListener('abort', abort)
      controller.abort()
      closing = tail.then(() => (current ? retire(current) : releasing))
    }
    return closing
  }
  function abort() {
    void close().catch(() => {})
  }
  parent?.addEventListener('abort', abort, { once: true })
  if (parent?.aborted) abort()
  return {
    close,
    warm: (assets: readonly SimilarityAsset[]) => run(assets),
    similarity,
  }
}
