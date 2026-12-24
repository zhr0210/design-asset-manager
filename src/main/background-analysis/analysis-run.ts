import { responseUsage } from '../ai-gateway/usage-summary'
import { createHash, randomUUID } from 'node:crypto'
import {
  analysisPrompt,
  decodeAnalysis,
  type AnalysisField,
  type FieldResult,
  type Finding,
} from './analysis-fields'

export interface AnalysisInput {
  libraryIdentity: string
  generation: string
  sessionToken: string
  assetId: string
  assetRevision: string
  previewGeneration: string
  view: string
  coverage: 'whole' | 'partial'
  preprocessing: string
  inputSha256: string
  modelSha256: string
  authorization: string
  recipe: string
}

export interface FieldRequest {
  id: string
  field: AnalysisField
  input: AnalysisInput
  signal: AbortSignal
}

export type FieldInspection = 'needed' | 'stored' | 'human' | 'stale' | 'unknown'
export type FieldStatus =
  Exclude<FieldInspection, 'needed'> | 'cancelled' | 'invalid' | 'missing' | 'incomplete' | 'unavailable'
export interface PhysicalReading {
  id: string
  input: Readonly<AnalysisInput>
  image: Uint8Array
  fields: readonly AnalysisField[]
  prompt: string
  signal: AbortSignal
}

export interface AnalysisPorts {
  inspect(request: FieldRequest): Promise<FieldInspection>
  read(input: AnalysisInput, signal: AbortSignal): Promise<Uint8Array>
  invoke(reading: PhysicalReading): Promise<unknown>
  commit(
    request: FieldRequest,
    finding: Finding,
    callId: string,
    signal: AbortSignal,
  ): Promise<Exclude<FieldInspection, 'needed'>>
}

interface PhysicalCall {
  id: string
  requestIds: string[]
  retry: boolean
  durationMs: number
  usage?: ReturnType<typeof responseUsage>
}

type Options = { combined: boolean; retryMissing: boolean; signal: AbortSignal }

function snapshot(request: FieldRequest): FieldRequest {
  const {
    libraryIdentity,
    generation,
    sessionToken,
    assetId,
    assetRevision,
    previewGeneration,
    view,
    coverage,
    preprocessing,
    inputSha256,
    modelSha256,
    authorization,
    recipe,
  } = request.input
  const input = {
    libraryIdentity,
    generation,
    sessionToken,
    assetId,
    assetRevision,
    previewGeneration,
    view,
    coverage,
    preprocessing,
    inputSha256,
    modelSha256,
    authorization,
    recipe,
  }
  if (
    !['whole', 'partial'].includes(coverage) ||
    [request.id, ...Object.values(input)].some(v => typeof v !== 'string' || !v.trim()) ||
    ![inputSha256, modelSha256].every(s => /^[a-f0-9]{64}$/.test(s))
  )
    throw Error('ANALYSIS_IDENTITY_INVALID')
  analysisPrompt([request.field])
  return Object.freeze({ ...request, input: Object.freeze(input) })
}

function batches(requests: FieldRequest[], combined: boolean): FieldRequest[][] {
  if (!combined) return requests.map(r => [r])
  const latest = new Map<string, FieldRequest[]>()
  const groups: FieldRequest[][] = []
  for (const request of requests) {
    const key = JSON.stringify(request.input)
    let group = latest.get(key)
    if (!group || group.some(r => r.field === request.field)) {
      group = []
      latest.set(key, group)
      groups.push(group)
    }
    group.push(request)
  }
  return groups
}

export async function runAnalysis(requests: readonly FieldRequest[], ports: AnalysisPorts, options: Options) {
  const queue = requests.map(snapshot)
  if (new Set(queue.map(r => r.id)).size !== queue.length) throw Error('ANALYSIS_REQUEST_REUSED')
  const calls: PhysicalCall[] = []
  const statuses = new Map<string, FieldStatus>()
  const callIds = new Map(queue.map(r => [r.id, [] as string[]]))
  const cancelled = (r: FieldRequest) => options.signal.aborted || r.signal.aborted
  const inspect = async (r: FieldRequest): Promise<FieldInspection> => {
    try {
      return await ports.inspect(r)
    } catch {
      return 'unknown'
    }
  }
  async function pending(group: FieldRequest[]) {
    for (const r of group) {
      if (cancelled(r)) {
        statuses.set(r.id, 'cancelled')
        continue
      }
      const state = await inspect(r)
      if (cancelled(r)) statuses.set(r.id, 'cancelled')
      else if (state !== 'needed') statuses.set(r.id, state)
    }
  }
  function current(group: FieldRequest[]) {
    return group.filter(r => {
      if (!statuses.has(r.id) && cancelled(r)) statuses.set(r.id, 'cancelled')
      return !statuses.has(r.id)
    })
  }
  async function save(r: FieldRequest, result: FieldResult, id: string) {
    if (cancelled(r)) return statuses.set(r.id, 'cancelled')
    if (result.status !== 'valid') return statuses.set(r.id, result.status)
    if (result.field === 'text' && r.input.coverage !== 'whole') return statuses.set(r.id, 'incomplete')
    await pending([r])
    if (!current([r]).length) return
    try {
      const state = await ports.commit(r, result, id, AbortSignal.any([r.signal, options.signal]))
      statuses.set(r.id, state)
    } catch {
      const after = await inspect(r)
      statuses.set(r.id, after === 'needed' ? 'unknown' : after)
    }
  }
  async function readOnce(group: FieldRequest[], retry: boolean) {
    await pending(group)
    let active = current(group)
    if (!active.length) return
    const stop = new AbortController()
    const signal = AbortSignal.any([options.signal, stop.signal])
    const check = () => {
      if (active.every(cancelled)) stop.abort()
    }
    const listening = active.slice()
    for (const r of listening) r.signal.addEventListener('abort', check)
    const fail = (status: FieldStatus) => {
      for (const r of active) statuses.set(r.id, cancelled(r) ? 'cancelled' : status)
    }
    try {
      check()
      if (signal.aborted) return fail('cancelled')
      const input = active[0].input
      let image: Uint8Array
      try {
        image = Uint8Array.from(await ports.read(input, signal))
      } catch {
        return fail('unavailable')
      }
      if (!image.length || createHash('sha256').update(image).digest('hex') !== input.inputSha256)
        return fail('stale')
      await pending(active)
      active = current(active)
      if (!active.length) return
      const fields = active.map(r => r.field)
      const prompt = analysisPrompt(fields)
      const call: PhysicalCall = { id: randomUUID(), requestIds: active.map(r => r.id), retry, durationMs: 0 }
      const start = performance.now()
      let response: unknown
      calls.push(call)
      for (const r of active) callIds.get(r.id)!.push(call.id)
      try {
        response = await ports.invoke({ id: call.id, input, image, fields, prompt, signal })
        call.usage = responseUsage(response)
      } catch {
        return fail('unknown')
      } finally {
        call.durationMs = performance.now() - start
      }
      if (signal.aborted) return fail('cancelled')
      let results: FieldResult[]
      try {
        results = decodeAnalysis(fields, response)
      } catch {
        return fail('invalid')
      }
      for (const [i, request] of active.entries()) await save(request, results[i], call.id)
    } finally {
      for (const r of listening) r.signal.removeEventListener('abort', check)
    }
  }
  for (const group of batches(queue, options.combined)) {
    await readOnce(group, false)
    if (!options.retryMissing) continue
    for (const r of group) {
      if (statuses.get(r.id) !== 'missing') continue
      statuses.delete(r.id)
      await readOnce([r], true)
    }
  }
  return {
    calls,
    results: queue.map(({ id, field }) => ({
      id,
      field,
      status: statuses.get(id) ?? 'unknown',
      callIds: callIds.get(id)!,
    })),
  }
}
