import { request } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { AssistantQuant } from '../../src/shared/contracts/assistant.contract'
import type { AssistantBundle } from '../../src/shared/contracts/assistant-models.contract'
import { assistantCatalog, type AssistantDevice } from '../../src/main/assistant/assistant-catalog'
import { verifyLocalSet, type PartConsumer } from '../../src/main/assistant/assistant-files'
import { collectChat, trialInput } from '../assistant-trials'

const GiB = 1024 ** 3
export async function inspectInputs(
  device: AssistantDevice,
  quant: AssistantQuant,
  root: string,
  signal: AbortSignal,
  consume?: PartConsumer,
) {
  const { reason, engine, engineVersion, engineRevision, archives, bundles } = assistantCatalog(device)
  const bundle = bundles.find(b => b.quant === quant)
  if (!engine || !bundle) throw Error('ASSISTANT_PLATFORM')
  const binaries = await verifyLocalSet(
    root,
    archives.map(item => ({ ...item, role: 'archive', folder: '' })),
    signal,
    consume,
  )
  return {
    engine,
    engineVersion,
    engineRevision,
    reason,
    bundle,
    archives: archives.map((item, i) => ({ ...item, state: binaries[i].state })),
    files: await verifyLocalSet(root, bundle.files, signal, consume),
  }
}
export function validateLaunch(c: Awaited<ReturnType<typeof inspectInputs>>) {
  if (c.engine !== 'Splash') throw Error('ASSISTANT_SPLASH_ONLY')
  if (c.reason) throw Error(c.reason)
  if (
    c.archives.length !== 1 ||
    c.archives[0]?.state !== 'verified' ||
    c.files.length !== 5 ||
    c.files.some(x => x.state !== 'verified')
  )
    throw Error('ASSISTANT_ARTIFACTS_UNVERIFIED')
}
export function limitsFor(free: number, total: number, disk: number, model: number) {
  if (![free, total, disk, model].every(n => Number.isSafeInteger(n) && n > 0) || free > total)
    throw Error('ASSISTANT_RESOURCE_UNKNOWN')
  if (disk < model + 12 * GiB) throw Error('ASSISTANT_DISK')
  const maxMemory = Math.floor(Math.min(free - 5 * GiB, total * 0.7) / 1024 ** 2) * 1024 ** 2
  if (maxMemory < 10 * GiB) throw Error('ASSISTANT_MEMORY')
  return { maxMemory }
}
export function trialCommands(b: AssistantBundle, limits: { maxMemory: number }, home: string) {
  const [weights, , projector, config] = b.files
  const socket = join(home, 'engine.sock')
  if (!config || config.role !== 'draft-config' || Buffer.byteLength(socket) > 103)
    throw Error('ASSISTANT_TRIAL_FILES')
  return [
    'serve',
    '--offline',
    '--model',
    b.repository + ':' + b.quant,
    '--model-dir',
    join(home, weights.folder, weights.name),
    '--mmproj',
    join(home, projector.name),
    '--draft-model',
    join(home, config.folder),
    '--host',
    'unix:' + socket,
    '--max-concurrent-requests',
    '1',
    '--max-context',
    '8192',
    '--max-cache-disk',
    '0',
    '--max-memory',
    String(limits.maxMemory),
  ]
}

export function requestSplash(home: string, model: string, stop: AbortSignal) {
  const socketPath = join(home, 'engine.sock')
  function get(path: string, signal: AbortSignal, body?: string) {
    return new Promise<IncomingMessage>((resolve, reject) => {
      const r = request(
        {
          socketPath,
          path,
          method: body ? 'POST' : 'GET',
          signal,
          agent: false,
          headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {},
        },
        response => {
          response.on('error', reject)
          if (
            response.statusCode !== 200 ||
            (body && !/^text\/event-stream(?:;|$)/i.test(response.headers['content-type'] ?? ''))
          ) {
            response.destroy()
            reject(Error('ASSISTANT_SERVER_UNREADY'))
            return
          }
          resolve(response)
        },
      )
      r.once('error', reject)
      r.end(body)
    })
  }
  async function read(path: string) {
    const response = await get(path, AbortSignal.any([stop, AbortSignal.timeout(3000)]))
    let value = ''
    response.setEncoding('utf8')
    for await (const part of response) {
      value += part
      if (value.length > 1024 * 1024) throw Error('ASSISTANT_SERVER_LIMIT')
    }
    return JSON.parse(value)
  }
  return {
    async requireVision() {
      const result = await read('/v1/models')
      if (
        !Array.isArray(result.data) ||
        !result.data.some(
          (entry: { id: string; input_modalities: string[] }) =>
            entry.id === model && Array.isArray(entry.input_modalities) && entry.input_modalities.includes('image'),
        )
      )
        throw Error('ASSISTANT_VISION_IDENTITY')
    },
    async status() {
      const info = await read('/status')
      const metric = (x: unknown) => (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null)
      return {
        peakMetal: metric(info.memory_actual?.peak_bytes),
        engineReadBytes: metric(info.disk?.read_bytes),
        cancelled: metric(info.requests?.cancelled),
        active: Array.isArray(info.active_requests) ? info.active_requests.length : null,
      }
    },
    async send(body: ReturnType<typeof trialInput>, signal: AbortSignal) {
      const local = AbortSignal.any([stop, signal, AbortSignal.timeout(180000)])
      const start = performance.now()
      const stream = await get('/v1/chat/completions', local, JSON.stringify(body))
      return collectChat(stream, model, start, local)
    },
  }
}
