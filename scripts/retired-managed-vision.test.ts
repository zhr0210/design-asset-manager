import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAiConnectionService } from '../src/main/ai-gateway/ai-connection-service'
import { retireManagedVision } from '../src/main/ai-gateway/retired-managed-vision'
import { INFERENCE_HOST_ID } from '../src/shared/contracts/inference-host.contract'
import { RETIRED_MANAGED_VISION_ID } from '../src/shared/constants/retired-managed-vision'

const saved = () => ({
  aiTaskModels: { tags: { backendId: 'cloud', model: 'kept' } },
  aiBackends: [
    { id: 'cloud', name: 'Cloud', enabled: true, capabilities: { vision: true, jsonOutput: true } },
    { id: RETIRED_MANAGED_VISION_ID, name: 'Qwen3-VL', enabled: true, baseUrl: 'http://127.0.0.1:9/v1', timeoutMs: 1000,
      capabilities: { vision: true, jsonOutput: true, tools: false } }
  ]
}) as any

test('the saved Qwen3-VL connection is turned off once and nothing else changes', () => {
  let settings = saved(), writes = 0
  const store = { getSettings: () => settings, saveSettings: (next: any) => { writes++; return settings = { ...settings, ...next } } }
  retireManagedVision(store)
  retireManagedVision(store)
  const expected = saved()
  Object.assign(expected.aiBackends[1], { enabled: false, capabilities: { vision: false, jsonOutput: false, tools: false } })
  assert.deepEqual(settings, expected)
  assert.equal(writes, 1)
})

test('tasks still assigned to Qwen3-VL go to the connected host, even when the connection was already off', () => {
  const retired = { backendId: RETIRED_MANAGED_VISION_ID, model: 'old' }, cloud = { backendId: 'cloud', model: 'kept' }
  const host = { id: INFERENCE_HOST_ID, enabled: true, defaultModel: 'minicpm-v-4.6', capabilities: { vision: true, jsonOutput: true } }
  const run = (extra: any[], enabled: boolean, tasks: object) => {
    let settings = saved(), writes = 0
    settings.aiTaskModels = tasks
    settings.aiBackends.push(...extra)
    if (!enabled) Object.assign(settings.aiBackends[1], { enabled: false, capabilities: { vision: false, jsonOutput: false } })
    const store = { getSettings: () => settings, saveSettings: (next: any) => { writes++; return settings = { ...settings, ...next } } }
    retireManagedVision(store)
    retireManagedVision(store)
    assert.equal(writes, 1)
    return settings.aiTaskModels
  }
  const own = { backendId: INFERENCE_HOST_ID, model: 'minicpm-v-4.6' }
  for (const enabled of [true, false]) {
    assert.deepEqual(run([host], enabled, { tags: retired, analyze: retired, reverse: retired }), { tags: own, analyze: own })
    assert.deepEqual(run([host], enabled, { tags: cloud, analyze: retired }), { tags: cloud, analyze: own })
    assert.deepEqual(run([{ ...host, enabled: false }], enabled, { tags: retired, reverse: cloud }), { reverse: cloud })
    assert.deepEqual(run([], enabled, { tags: retired, analyze: retired }), {})
  }
})

test('an unwritable settings file does not stop the app, and the connection is refused either way', async () => {
  const settings = saved()
  const store = { getSettings: () => settings, saveSettings: () => { throw Error('EROFS') } }
  retireManagedVision(store)
  const untouched = new Proxy({}, { get: (_, name) => () => { throw Error('must not use ' + String(name)) } }) as any
  const service = createAiConnectionService({ settings: store, vault: untouched, runtime: untouched, changed() {} })
  const backend = settings.aiBackends[1], signal = AbortSignal.timeout(1000)
  const network = globalThis.fetch
  globalThis.fetch = async () => { throw Error('must not send') }
  try {
    await assert.rejects(service.provider.prepare!(backend.id, signal), /^Error: AI_CONNECTION_MISSING$/)
    await assert.rejects(service.legacyProbe(backend, async () => assert.fail('must not probe')), /^Error: AI_CONNECTION_MISSING$/)
    await assert.rejects(service.provider.invokeOnce({ backendId: backend.id, endpoint: backend.baseUrl + '/chat/completions', signal } as any),
      /^Error: AI_CONNECTION_MISSING$/)
  } finally { globalThis.fetch = network }
})
