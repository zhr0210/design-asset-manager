import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { HostModel } from '../../shared/contracts/inference-host.contract'
import type { RetrievalQualification } from '../../shared/contracts/retrieval-workspace.contract'
import type { InferenceHost } from '../inference-host/inference-host'
import { checkRetrievalSubjects, readSubjectImages } from './subject-checks'
import { validateRetrievalVectors } from './vector-storage'
import type { RetrievalRuntimePort } from './asset-retrieval-store'

const imageRecipe = 'embeddinggemma2-rgb-1024-white-v1', textRecipe = 'embeddinggemma2-search-query-v1'
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type Item = { type: 'query' | 'document' | 'image'; value: string }

/** EmbeddingGemma 2 on the owner's host. The space identity holds the model and recipes, not the address, so moving the host keeps vectors. */
export function createHostEmbeddingRuntime(d: {
  database: Database.Database
  host: Pick<InferenceHost, 'call' | 'model' | 'readiness'>
  runner: string
  prepare(image: Uint8Array, signal: AbortSignal): Promise<Uint8Array>
  changed(): void
}) {
  d.database.exec('CREATE TABLE IF NOT EXISTS host_embedding_space(singleton INTEGER PRIMARY KEY CHECK(singleton=1),record TEXT NOT NULL)')
  let suspended = false, checking: Promise<void> | undefined
  const calls = new Set<AbortController>()
  const identity = (model: HostModel) => sha([model.fingerprint, imageRecipe, textRecipe])

  function qualification(): RetrievalQualification | null {
    const model = d.host.model('embeddings')
    const row = d.database.prepare('SELECT record FROM host_embedding_space WHERE singleton=1').pluck().get()
    if (!model || suspended || typeof row !== 'string') return null
    const saved = JSON.parse(row) as RetrievalQualification
    return saved.fingerprint === identity(model) ? saved : null
  }
  async function send(items: Item[], signal: AbortSignal) {
    const stop = new AbortController()
    calls.add(stop)
    try {
      const rows = await d.host.call('embeddings', '/v1/embeddings', { input: items }, AbortSignal.any([signal, stop.signal, AbortSignal.timeout(200000)]),
        async response => (await response.json() as { data?: Array<{ embedding?: unknown }> }).data?.map(row => row.embedding))
      return validateRetrievalVectors(rows, items.length)
    } catch (error) {
      signal.throwIfAborted()
      if (stop.signal.aborted) throw Error('RETRIEVAL_CANCELLED')
      const code = error instanceof Error ? error.message : ''
      throw Error(code === 'HOST_MODEL_CHANGED' ? 'LOCAL_MODEL_CHANGED' : ['HOST_BUSY', 'HOST_MEMORY_LOW'].includes(code) ? 'RETRIEVAL_RUNTIME_BUSY' :
        code.startsWith('RETRIEVAL_') ? code : 'RETRIEVAL_HOST_UNREACHABLE', { cause: error })
    } finally {
      calls.delete(stop)
    }
  }
  const images = async (values: Uint8Array[], signal: AbortSignal) => {
    const items: Item[] = []
    for (const value of values) items.push({ type: 'image', value: Buffer.from(await d.prepare(value, signal)).toString('base64') })
    return send(items, signal)
  }
  const texts = (values: readonly string[], signal: AbortSignal, type: 'query' | 'document' = 'query') => send(values.map(value => ({ type, value })), signal)

  /** Checks the host's encoder with the bundled public subjects before any library image is sent. */
  function qualify(): Promise<void> {
    return checking ??= (async () => {
      const model = d.host.model('embeddings')
      if (!model || suspended || qualification()) return
      const signal = AbortSignal.timeout(240000)
      const { languages, imageChecks } = await checkRetrievalSubjects(await images(await readSubjectImages(d.runner), signal), v => texts(v, signal))
      if (languages.some(l => l.correct !== l.total) || imageChecks.correct !== imageChecks.total) throw Error('RETRIEVAL_CAPABILITY_FAILED')
      const fingerprint = identity(model)
      const record: RetrievalQualification = { fingerprint, spaceId: sha([fingerprint, 'embeddinggemma2-768-l2-cosine-v1']), dimension: 768,
        encoding: 'float32-le', normalization: 'l2', distance: 'cosine', imageRecipe, textRecipe, languages, imageChecks,
        validationRecipe: 'public-subjects-v1', testedAt: new Date().toISOString(), peakRamBytes: 0 }
      d.database.prepare('INSERT INTO host_embedding_space VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET record=excluded.record').run(JSON.stringify(record))
      d.changed()
    })().finally(() => { checking = undefined })
  }
  function required(spaceId?: string) {
    const space = qualification()
    if (!space || spaceId && space.spaceId !== spaceId) throw Error('RETRIEVAL_NOT_QUALIFIED')
    return space
  }
  return {
    qualification, qualify, readiness: () => d.host.readiness('embeddings'),
    subjectImages: () => readSubjectImages(d.runner),
    currentSpace: qualification,
    qualificationForSpace(spaceId: string) {
      const space = qualification()
      return space?.spaceId === spaceId ? space : null
    },
    async embedImages(values: Uint8Array[], signal: AbortSignal, _priority?: unknown, spaceId?: string) {
      const space = required(spaceId)
      return { vectors: await images(values, signal), space }
    },
    async embedTexts(values: string[], signal: AbortSignal, _priority?: unknown, spaceId?: string) {
      const space = required(spaceId)
      return { vectors: await texts(values, signal), space }
    },
    async embedDocuments(values: string[], signal: AbortSignal, spaceId?: string) {
      const space = required(spaceId)
      return { vectors: await texts(values, signal, 'document'), space }
    },
    async suspendAndDrain() {
      suspended = true
      for (const call of calls) call.abort()
      await checking?.catch(() => {})
    },
    resume() { suspended = false },
  } satisfies RetrievalRuntimePort & Record<string, unknown>
}
export type HostEmbeddingRuntime = ReturnType<typeof createHostEmbeddingRuntime>

/** Sends each space to the encoder that made it. The owner's host is preferred for new spaces. */
export function routeRetrieval(host: HostEmbeddingRuntime, local: () => RetrievalRuntimePort | undefined): RetrievalRuntimePort {
  const owner = (spaceId?: string): RetrievalRuntimePort => {
    if (spaceId ? host.qualificationForSpace(spaceId) : host.currentSpace()) return host
    const runtime = local()
    if (!runtime) throw Error('RETRIEVAL_NOT_QUALIFIED')
    return runtime
  }
  return {
    subjectImages: host.subjectImages,
    currentSpace: () => host.currentSpace() ?? local()?.currentSpace() ?? null,
    qualificationForSpace: id => host.qualificationForSpace(id) ?? local()?.qualificationForSpace?.(id) ?? null,
    embedImages: async (values, signal, priority, id) => owner(id).embedImages(values, signal, priority, id),
    embedTexts: async (values, signal, priority, id) => owner(id).embedTexts(values, signal, priority, id),
    embedDocuments: async (values, signal, id) => {
      const runtime = owner(id)
      if (!runtime.embedDocuments) throw Error('RETRIEVAL_NOT_QUALIFIED')
      return runtime.embedDocuments(values, signal, id)
    },
  }
}
