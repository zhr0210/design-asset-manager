import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { hostRoles, INFERENCE_HOST_ID, type HostModel, type HostModelState, type HostRole, type InferenceHostReview,
  type InferenceHostStatus } from '../../shared/contracts/inference-host.contract'
import type { AiBackendConfig } from '../../shared/types/ai-backend.types'
import type { AiConnectionService } from '../ai-gateway/ai-connection-service'
import type { SettingsServicePort } from '../ipc/settings.ipc'
import { HOST_ANALYSIS_RECIPE } from './host-vision'
import { hostOrigin } from './host-address'

interface HostRecord {
  origin: string
  models: HostModel[]
}
const FRESH_MS = 15000
const states = ['idle', 'loading', 'ready', 'stopping', 'failed']

// Host setup uses the model filename for the assistant and fixed names for the other roles.
export function supportsHostRole(role: HostRole, name: string) {
  switch (role) {
    case 'analysis': return /^minicpm-v(?:$|[-_.]\d)/i.test(name)
    case 'embeddings': return /^embeddinggemma-2(?:$|[-_.])/i.test(name)
    case 'assistant': return /^(?:local\/)?qwen4-35b-a3b(?:$|[-_.])/i.test(name)
  }
}

function parseModels(value: unknown): Array<HostModel & { state: HostModelState }> {
  const report = value as { service?: unknown; protocol?: unknown; models?: unknown } | null
  if (report?.service !== 'dam-inference' || report.protocol !== 1 || !Array.isArray(report.models) || !report.models.length ||
      report.models.length > hostRoles.length) throw Error('HOST_UNSUPPORTED')
  const models = report.models.map(m => {
    if (!m || !hostRoles.includes(m.role) || typeof m.name !== 'string' || !supportsHostRole(m.role, m.name) || !/^[\w./:-]{1,200}$/.test(m.name) ||
        !/^[a-f0-9]{64}$/.test(m.fingerprint) || !Number.isSafeInteger(m.maxImages) || m.maxImages < 1 || !states.includes(m.state))
      throw Error('HOST_UNSUPPORTED')
    return { role: m.role as HostRole, name: m.name as string, fingerprint: m.fingerprint as string,
      maxImages: Math.min(8, m.maxImages as number), state: m.state as HostModelState }
  })
  if (new Set(models.map(m => m.role)).size !== models.length) throw Error('HOST_UNSUPPORTED')
  return models
}

/** macOS answers "no route" at once until the owner lets this app use the local network, however well the host runs. */
export function unreachable(error: unknown, platform: NodeJS.Platform = process.platform) {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause
  return platform === 'darwin' && cause?.code === 'EHOSTUNREACH' ? 'HOST_LOCAL_NETWORK' : 'HOST_UNREACHABLE'
}

async function readReport(origin: string, key: string, signal: AbortSignal) {
  let response: Response
  try {
    response = await fetch(origin + '/v1/dam/status', { redirect: 'error', headers: { authorization: 'Bearer ' + key },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
  } catch (error) {
    signal.throwIfAborted()
    throw Error(unreachable(error))
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw Error([401, 403].includes(response.status) ? 'HOST_KEY_REJECTED' : 'HOST_UNSUPPORTED')
  }
  if (Number(response.headers.get('content-length')) > 65536) throw Error('HOST_UNSUPPORTED')
  let value: unknown
  try { value = await response.json() } catch { throw Error('HOST_UNSUPPORTED') }
  return parseModels(value)
}

export function createInferenceHost(d: {
  database: Database.Database
  settings: SettingsServicePort
  connections: Pick<AiConnectionService, 'setApiKey' | 'clear' | 'withKey' | 'storedRevision'>
  changed(): void
  now?: () => number
}) {
  const now = d.now ?? Date.now
  d.database.exec('CREATE TABLE IF NOT EXISTS inference_host(singleton INTEGER PRIMARY KEY CHECK(singleton=1),record TEXT NOT NULL)')
  const reviews = new Map<string, { record: HostRecord; key: string; expires: number }>()
  let state: InferenceHostStatus['state'] = 'checking', live: ReturnType<typeof parseModels> = [], checkedAt: number | null = null,
    checking: Promise<void> | undefined, closed = false, misses = 0, retry: ReturnType<typeof setTimeout> | undefined

  const record = (): HostRecord | null => {
    const row = d.database.prepare('SELECT record FROM inference_host WHERE singleton=1').pluck().get()
    return typeof row === 'string' ? JSON.parse(row) : null
  }
  const matches = (model: HostModel) => live.some(m => m.role === model.role && m.name === model.name && m.fingerprint === model.fingerprint)
  const calls = new Map<HostRole, number>()
  const calling = (role: HostRole) => calls.get(role) ?? 0
  function status(): InferenceHostStatus {
    const saved = record()
    if (!saved) return { configured: false, address: null, state: 'unconfigured', models: [], checkedAt: null }
    return { configured: true, address: saved.origin, state, checkedAt,
      models: saved.models.map(m => ({ ...m, state: live.find(l => l.role === m.role)?.state ?? null,
        matches: state !== 'online' && state !== 'changed' || matches(m) })) }
  }
  function refresh(): Promise<void> {
    if (checking) return checking
    const saved = record()
    if (!saved || closed) return Promise.resolve()
    const before = JSON.stringify([state, live])
    checking = d.connections.withKey(INFERENCE_HOST_ID, 'status', AbortSignal.timeout(8000), (key, signal) => readReport(saved.origin, key, signal))
      .then(models => {
        misses = 0
        live = models
        state = saved.models.every(matches) ? 'online' : 'changed'
      })
      .catch(error => {
        // Our own limits or a library switch stopped the question before the host could answer: what was known still stands.
        const unasked = error?.name === 'AbortError' || /^AI_CONNECTIONS?_/.test(error?.message ?? '')
        if (!unasked) {
          live = []
          state = error?.message === 'HOST_KEY_REJECTED' ? 'rejected' : 'offline'
        }
        // A computer waking up or an app just starting often misses once; ask again soon instead of in half a minute.
        clearTimeout(retry)
        if ((unasked || state === 'offline') && !closed && misses < 4) {
          retry = setTimeout(() => void refresh(), 1500 * 2 ** misses++)
          retry.unref?.()
        }
      })
      .finally(() => {
        checking = undefined
        checkedAt = now()
        if (JSON.stringify([state, live]) !== before) d.changed()
      })
    return checking
  }
  /** A model the owner confirmed and the host still serves unchanged. */
  function model(role: HostRole): HostModel | null {
    return record()?.models.find(m => m.role === role && supportsHostRole(role, m.name)) ?? null
  }
  /** The connection may lead back to this computer, and then no other machine is involved. */
  const here = () => /^http:\/\/127\./.test(record()?.origin ?? '')
  function readiness(role: HostRole): { ready: boolean; reason: string } {
    const service = here() ? '本机的 AI 服务' : '推理主机'
    if (checkedAt === null || now() - checkedAt > FRESH_MS) void refresh()
    const wanted = model(role)
    if (!wanted) return { ready: false, reason: service + '没有提供这项能力。' }
    if (state === 'rejected') return { ready: false, reason: service + '拒绝了访问密钥，请在设置中重新连接。' }
    if (state === 'offline') return { ready: false, reason: here() ? '本机的 AI 服务还没有启动，启动后自动继续。' : '推理主机离线，恢复连接后自动继续。' }
    if (state === 'checking') return { ready: false, reason: '正在检查' + service + '。' }
    if (!matches(wanted)) return { ready: false, reason: '模型已更换，请在设置中重新确认。' }
    return { ready: true, reason: here() ? '在这台电脑上运行。' : '在你的推理主机上运行。' }
  }
  const poll = setInterval(() => void refresh(), 30000)
  poll.unref?.()
  void refresh()

  return {
    status, model, readiness, refresh,
    async review(input: unknown, signal = AbortSignal.timeout(8000)): Promise<InferenceHostReview> {
      const { address, key } = (input ?? {}) as { address?: unknown; key?: unknown }
      const origin = hostOrigin(address)
      if (typeof key !== 'string' || !/^[\x21-\x7e]{8,512}$/.test(key.trim())) throw Error('HOST_KEY_REQUIRED')
      const models = (await readReport(origin, key.trim(), signal)).map(({ state: _, ...m }) => m)
      for (const [id, r] of reviews) if (r.expires < now()) reviews.delete(id)
      if (reviews.size >= 4) reviews.delete(reviews.keys().next().value!)
      const receipt = randomUUID(), expires = now() + 300000
      reviews.set(receipt, { record: { origin, models }, key: key.trim(), expires })
      return { receipt, address: origin, models, expiresAt: expires,
        notice: '确认后，分析、搜索和提问用到的图片预览与文字会发送到 ' + origin + '。这台主机由你自己管理，不产生服务费用。原始文件不会发送；只有你框选补读文字时，才会发送那一块画面。' +
          (origin.startsWith('http:') ? '连接未加密，同一网络中能监听流量的设备可能看到内容，请只在可信的私有网络中使用。' : '') }
    },
    async confirm(receipt: unknown): Promise<InferenceHostStatus> {
      const review = typeof receipt === 'string' ? reviews.get(receipt) : undefined
      if (!review || review.expires < now()) throw Error('HOST_REVIEW_EXPIRED')
      reviews.delete(receipt as string)
      const { origin, models } = review.record
      const analysis = models.find(m => m.role === 'analysis')
      const settings = d.settings.getSettings()
      const previous = settings.aiBackends?.find(b => b.id === INFERENCE_HOST_ID)
      const backend: AiBackendConfig = {
        id: INFERENCE_HOST_ID, name: /^http:\/\/127\./.test(origin) ? '这台电脑' : '推理主机', type: 'openai-compatible', enabled: Boolean(analysis), baseUrl: origin + '/v1',
        transport: 'legacy', providerKind: 'openai-compatible', authMode: 'api-key', processingLocation: 'own-host',
        credentialRef: INFERENCE_HOST_ID, credentialRevision: previous?.credentialRevision ?? await d.connections.storedRevision(INFERENCE_HOST_ID),
        ...(analysis ? { defaultModel: analysis.name } : {}), timeoutMs: 120000, priority: 0,
        capabilities: { chat: true, vision: Boolean(analysis), embeddings: false, jsonOutput: true, modelList: true, modelManagement: false },
        runtimeFingerprint: createHash('sha256').update(JSON.stringify([analysis?.fingerprint ?? null, HOST_ANALYSIS_RECIPE])).digest('hex'),
      }
      const others = (settings.aiBackends ?? []).filter(b => b.id !== INFERENCE_HOST_ID)
      const usable = (choice?: { backendId: string }) => others.some(b => b.id === choice?.backendId && b.enabled)
      const chosen = settings.aiTaskModels ?? {}
      const own = { backendId: INFERENCE_HOST_ID, model: analysis?.name ?? '' }
      d.settings.saveSettings({ aiBackends: [backend, ...others],
        ...(analysis ? { aiTaskModels: { ...chosen, tags: usable(chosen.tags) ? chosen.tags : own, analyze: usable(chosen.analyze) ? chosen.analyze : own } } : {}) })
      try { await d.connections.setApiKey({ backendId: INFERENCE_HOST_ID, key: review.key }) } catch (error) {
        // Without its key the connection is unusable, so the earlier one and its task choices come back.
        d.settings.saveSettings({ aiTaskModels: chosen,
          aiBackends: [...(previous ? [previous] : []), ...(d.settings.getSettings().aiBackends ?? []).filter(b => b.id !== INFERENCE_HOST_ID)] })
        throw error
      }
      d.database.prepare('INSERT INTO inference_host VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET record=excluded.record').run(JSON.stringify(review.record))
      state = 'checking'
      await checking
      await refresh()
      d.changed()
      return status()
    },
    async disconnect(): Promise<InferenceHostStatus> {
      const listed = d.settings.getSettings().aiBackends?.some(b => b.id === INFERENCE_HOST_ID)
      if (record() || listed) {
        if (listed) await d.connections.clear(INFERENCE_HOST_ID)
        const settings = d.settings.getSettings()
        const keep = (choice?: { backendId: string }) => choice?.backendId !== INFERENCE_HOST_ID
        d.settings.saveSettings({ aiBackends: (settings.aiBackends ?? []).filter(b => b.id !== INFERENCE_HOST_ID),
          aiTaskModels: Object.fromEntries(Object.entries(settings.aiTaskModels ?? {}).filter(([, choice]) => keep(choice))) })
        d.database.prepare('DELETE FROM inference_host').run()
        live = []
        checkedAt = null
        state = 'checking'
        d.changed()
      }
      return status()
    },
    /** One authenticated call for a confirmed role. The host refuses it when that role's model has changed. */
    async call<T>(role: HostRole, path: string, body: object, signal: AbortSignal, use: (response: Response) => Promise<T>): Promise<T> {
      const saved = record(), wanted = model(role)
      if (!saved || !wanted) throw Error('HOST_NOT_CONFIGURED')
      calls.set(role, calling(role) + 1)
      return d.connections.withKey(INFERENCE_HOST_ID, role, signal, async (key, stop) => {
        let response: Response
        try {
          response = await fetch(saved.origin + path, { method: 'POST', redirect: 'error', signal: stop,
            headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'x-dam-model': wanted.fingerprint },
            body: JSON.stringify({ ...body, model: wanted.name }) })
        } catch (error) {
          stop.throwIfAborted()
          state = 'offline'
          d.changed()
          throw Error('HOST_UNREACHABLE', { cause: error })
        }
        if (!response.ok) {
          const code = await response.text().then(text => JSON.parse(text)?.error?.code, () => undefined).catch(() => undefined)
          if (code === 'HOST_MEMORY_LOW') throw Error('HOST_MEMORY_LOW')
          const rejected = [401, 403].includes(response.status), changed = response.status === 409 || code === 'MODEL_NOT_FOUND'
          // Ask at once, so the next piece of work sees the real reason instead of running into the same answer.
          if (rejected || changed) { void refresh(); throw Error(rejected ? 'HOST_KEY_REJECTED' : 'HOST_MODEL_CHANGED') }
          throw Error([429, 503].includes(response.status) ? 'HOST_BUSY' : 'HOST_REQUEST_FAILED')
        }
        return use(response)
      }).finally(() => { calls.set(role, calling(role) - 1) })
    },
    /** Calls for this role that are running or queued here. */
    calling,
    close() {
      closed = true
      clearInterval(poll); clearTimeout(retry)
    },
  }
}
export type InferenceHost = ReturnType<typeof createInferenceHost>
