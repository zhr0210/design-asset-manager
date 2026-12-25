import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { createCredentialVault } from '../src/main/ai-credentials/credential-vault'
import { createAiConnectionService } from '../src/main/ai-gateway/ai-connection-service'
import { backendExecutionBinding, backendLocation, executionCostNotice, localComputeBytes } from '../src/main/ai-gateway/backend-binding'
import { createHostAssistant } from '../src/main/assistant/host-assistant-runtime'
import { capability } from '../src/main/assistant/assistant-model'
import { reservedCalls } from '../src/main/background-analysis/background-resource-policy'
import { createAutoIndex } from '../src/main/inference-host/auto-index'
import { hostOrigin } from '../src/main/inference-host/host-address'
import { structuredTags } from '../src/main/inference-host/host-vision'
import { createHostOcr, routeOcr } from '../src/main/inference-host/host-ocr'
import { invokeHostVision } from '../src/main/inference-host/host-vision'
import { createInferenceHost, unreachable } from '../src/main/inference-host/inference-host'
import { parseIndependentTags } from '../src/main/independent-tags/tag-recipe'
import { createHostEmbeddingRuntime, routeRetrieval } from '../src/main/retrieval-workspace/host-embedding-runtime'
import { supportedEncoder } from '../src/main/retrieval-workspace/vector-storage'
import { createNewInstallAppSettingsDefaults } from '../src/main/services/settings/settings-defaults.builder'
import { hostErrorMessage, INFERENCE_HOST_ID } from '../src/shared/contracts/inference-host.contract'
import { validateCreativeOrigin } from '../src/shared/contracts/creative-notes.contract'

const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const key = 'synthetic-host-key'
const axis = (i: number) => Array.from({ length: 768 }, (_, n) => (n === i ? 1 : 0))
const runner = 'ai-service/tools/retrieval_worker.py'

async function setup({ real = false } = {}) {
  const names = { analysis: 'minicpm-v-4.7-1b', assistant: 'local/Qwen4-35B-A3B-UD-Q4_K_XL', embeddings: 'embeddinggemma-2' }
  const seen: Array<{ path: string; body: any; model: string | undefined }> = []
  const state = { running: {} as Record<string, string>, fingerprint: 'one', answer: '{}', stream: [] as string[], refuse: 0, hold: undefined as Promise<void> | undefined }
  const server = createServer(async (req, res) => {
    const reply = (status: number, value: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    if (req.headers.authorization !== 'Bearer ' + key) return reply(401, {})
    if (req.url === '/v1/dam/status')
      return reply(200, { service: 'dam-inference', protocol: 1, models: Object.entries(names).map(([role, name]) =>
        ({ role, name, fingerprint: sha(role + state.fingerprint), state: state.running[role] ?? 'idle', maxImages: role === 'assistant' ? 8 : 1 })) })
    let text = ''
    for await (const part of req) text += part
    const body = JSON.parse(text)
    seen.push({ path: req.url!, body, model: req.headers['x-dam-model'] as string })
    await state.hold
    if (state.refuse) return reply(state.refuse, {})
    if (req.url === '/v1/embeddings')
      return reply(200, { data: body.input.map((item: any, i: number) => ({ embedding: axis(i % 2) })) })
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const line of state.stream) res.write('data: ' + line + '\n\n')
      return res.end('data: [DONE]\n\n')
    }
    reply(200, { choices: [{ finish_reason: 'stop', message: { content: state.answer } }] })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = '127.0.0.1:' + (server.address() as AddressInfo).port
  let settings = createNewInstallAppSettingsDefaults()
  const port = { getSettings: () => settings, saveSettings: (next: object) => (settings = { ...settings, ...next }) }
  const secrets = new Map<string, any>()
  const vault = {
    async set(id: string, value: unknown, _r: number, _k: boolean, saved: (r: number) => void) { secrets.set(id, value); saved(1); return {} },
    async resolve(id: string) { return secrets.get(id) },
    async status(id: string) { return { configured: secrets.has(id), revision: 0 } },
    async clear(id: string, saved: (r: number) => void) { secrets.delete(id); saved(2); return {} },
  }
  const protection = { on: true }, root = real ? await fs.mkdtemp(path.join(os.tmpdir(), 'dam-host-vault-')) : ''
  const stored = createCredentialVault({ file: path.join(root, 'vault.json'), protection: { available: () => protection.on, encrypt: v => Buffer.from(v), decrypt: v => v.toString() } })
  const connections = createAiConnectionService({ settings: port, vault: real ? stored : vault as any, runtime: { inspect: () => ({}) } as any, changed() {} })
  const database = new Database(':memory:')
  let changes = 0
  const host = createInferenceHost({ database, settings: port, connections, changed: () => { changes++ } })
  return { names, address, database, host, connections, seen, state, server, secrets, protection, settings: () => settings, changes: () => changes,
    async close() { host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); if (root) await fs.rm(root, { recursive: true }) } }
}
type Setup = Awaited<ReturnType<typeof setup>>
const connect = async (t: Setup) => t.host.confirm((await t.host.review({ address: t.address, key })).receipt)

await test('plain http is only for literal private addresses', () => {
  for (const [input, origin] of [['192.168.64.1:18080', 'http://192.168.64.1:18080'], ['http://10.0.0.4:80/v1/', 'http://10.0.0.4'],
    ['100.100.1.1:9', 'http://100.100.1.1:9'], ['[fd00::1]:9', 'http://[fd00::1]:9'], ['https://models.example.com', 'https://models.example.com']])
    assert.equal(hostOrigin(input), origin)
  for (const input of ['8.8.8.8:80', 'models.example.com', '172.32.0.1', '100.128.0.1', '192.168.64.1.example.com'])
    assert.throws(() => hostOrigin(input), /HOST_ADDRESS_PUBLIC/)
  for (const input of ['', 'ftp://10.0.0.1', 'http://user:pass@10.0.0.1', '10.0.0.1/admin', '0.0.0.0:80', '10.0.0.1?x=1', null])
    assert.throws(() => hostOrigin(input), /HOST_ADDRESS_INVALID/)
})

await test('nothing is saved until the owner confirms, and the key never leaves Main', async () => {
  const t = await setup()
  try {
    await assert.rejects(t.host.review({ address: t.address, key: 'wrong-key-here' }), /HOST_KEY_REJECTED/)
    const review = await t.host.review({ address: t.address, key })
    assert.equal(t.host.status().configured, false)
    assert.equal(t.secrets.size, 0)
    assert.ok(!JSON.stringify(review).includes(key))
    const status = await t.host.confirm(review.receipt)
    assert.equal(status.state, 'online')
    assert.ok(!JSON.stringify([status, t.settings()]).includes(key))
    await assert.rejects(t.host.confirm(review.receipt), /HOST_REVIEW_EXPIRED/)
    const backend = t.settings().aiBackends!.find(b => b.id === INFERENCE_HOST_ID)!
    assert.equal(backendLocation(backend), 'external')
    assert.throws(() => backendLocation({ ...backend, id: 'other' }), /AI_LOCATION_UNCONFIRMED/)
    assert.match(executionCostNotice(backend, 3), /不产生服务费用/)
    assert.equal(localComputeBytes(backend), 0)
    assert.equal(reservedCalls({ location: 'external', backendId: INFERENCE_HOST_ID } as any), 0)
    assert.equal(reservedCalls({ location: 'external', backendId: 'cloud' } as any), 2)
    assert.equal(t.settings().aiTaskModels?.tags?.backendId, INFERENCE_HOST_ID)
    await t.host.disconnect()
    assert.equal(t.secrets.size, 0)
    assert.equal(t.settings().aiBackends!.some(b => b.id === INFERENCE_HOST_ID), false)
    assert.equal(t.settings().aiTaskModels?.tags, undefined)
    await assert.rejects(t.host.call('analysis', '/v1/chat/completions', {}, AbortSignal.timeout(1000), async () => {}), /HOST_NOT_CONFIGURED/)
  } finally { await t.close() }
})

await test('a host can be connected again after disconnecting, and a key that cannot be stored leaves nothing behind', async () => {
  const t = await setup({ real: true })
  try {
    await connect(t)
    const own = () => t.settings().aiBackends!.find(b => b.id === INFERENCE_HOST_ID)!, agreed = backendExecutionBinding(own(), 'minicpm-v-4.7-1b'), revision = own().credentialRevision
    await t.host.disconnect()
    assert.equal((await connect(t)).state, 'online')
    assert.notEqual(own().credentialRevision, revision)
    assert.equal(backendExecutionBinding(own(), 'minicpm-v-4.7-1b'), agreed, 'automatic work continues on the same host with the same model')
    assert.notEqual(backendExecutionBinding({ ...own(), runtimeFingerprint: '0'.repeat(64) }, 'minicpm-v-4.7-1b'), agreed)
    assert.notEqual(backendExecutionBinding({ ...own(), baseUrl: 'http://192.168.9.9:1/v1' }, 'minicpm-v-4.7-1b'), agreed)
    assert.equal((await connect(t)).state, 'online', 'replacing without disconnecting')
    const saved = JSON.stringify(t.settings().aiBackends)
    t.protection.on = false
    await assert.rejects(connect(t), /AI_SECRET_STORAGE_UNAVAILABLE/)
    assert.equal(JSON.stringify(t.settings().aiBackends), saved)
    t.protection.on = true
    await t.host.disconnect()
    t.protection.on = false
    await assert.rejects(connect(t), /AI_SECRET_STORAGE_UNAVAILABLE/)
    assert.equal(t.settings().aiBackends!.some(b => b.id === INFERENCE_HOST_ID), false)
    assert.equal(t.settings().aiTaskModels?.tags, undefined)
  } finally { await t.close() }
})

await test('macOS withholding the local network is not reported as a stopped host', () => {
  const failed = (code: string) => Object.assign(TypeError('fetch failed'), { cause: { code } })
  assert.equal(unreachable(failed('EHOSTUNREACH'), 'darwin'), 'HOST_LOCAL_NETWORK')
  assert.equal(unreachable(failed('ECONNREFUSED'), 'darwin'), 'HOST_UNREACHABLE')
  assert.equal(unreachable(failed('EHOSTUNREACH'), 'win32'), 'HOST_UNREACHABLE')
  assert.equal(unreachable(new Error('timeout'), 'darwin'), 'HOST_UNREACHABLE')
  assert.match(hostErrorMessage(Error("Error invoking remote method 'x': Error: HOST_LOCAL_NETWORK")), /本地网络/)
})

await test('a question this app never sent does not make the host look offline', async () => {
  const t = await setup()
  try {
    await connect(t)
    const release: Array<() => void> = []
    const held = ['a', 'b', 'c', 'd'].map(lane => t.connections.withKey(INFERENCE_HOST_ID, lane, AbortSignal.timeout(5000), () => new Promise<void>(done => release.push(done))))
    await t.host.refresh()
    assert.equal(t.host.status().state, 'online')
    assert.equal(t.host.readiness('analysis').ready, true)
    while (release.length < 4) await new Promise(done => setImmediate(done))
    release.forEach(done => done())
    await Promise.all(held)
  } finally { await t.close() }
})

await test('a replaced model or lost host pauses work instead of using it', async () => {
  const t = await setup()
  try {
    await connect(t)
    assert.equal(t.host.readiness('analysis').ready, true)
    t.state.fingerprint = 'two'
    await t.host.refresh()
    assert.equal(t.host.status().state, 'changed')
    assert.match(t.host.readiness('analysis').reason, /已更换/)
    t.state.fingerprint = 'one'
    await t.host.refresh()
    assert.equal(t.host.readiness('analysis').ready, true)
    t.server.closeAllConnections()
    await new Promise(r => t.server.close(r))
    await assert.rejects(t.host.call('analysis', '/x', {}, AbortSignal.timeout(2000), async () => {}), /HOST_UNREACHABLE/)
    assert.equal(t.host.readiness('analysis').ready, false)
  } finally { t.host.close() }
})

await test('tags use fixed fields and become a normal tag result', async () => {
  const t = await setup()
  try {
    await connect(t)
    t.state.answer = JSON.stringify({ object: ['宇航员', '背景', '头盔'], type: '照片', style: ['写实'], color: ['橙色', '橙色'] })
    const input = { backendId: INFERENCE_HOST_ID, endpoint: '', model: 'minicpm-v-4.7-1b', systemPrompt: 's', userPrompt: 'u', imageDataUrl: 'data:image/jpeg;base64,AA==',
      temperature: 0.2, maxTokens: 10, signal: AbortSignal.timeout(2000), outputContract: 'tags-nfkc-lower-v1' as const }
    assert.deepEqual(parseIndependentTags(await invokeHostVision(t.host, input)), ['宇航员', '头盔', '照片', '写实', '橙色'])
    const sent = t.seen.at(-1)!
    assert.equal(sent.model, sha('analysisone'))
    assert.equal(sent.body.messages[0].content[0].type, 'image_url')
    await invokeHostVision(t.host, { ...input, outputContract: 'caption-v1' })
    assert.ok(t.seen.at(-1)!.body.response_format.schema.properties.caption)
    for (const wrong of [null, {}, { object: '人', type: '照片', style: [], color: [] }]) assert.throws(() => structuredTags(wrong), /TAG_OUTPUT_INVALID/)
    t.state.refuse = 409
    const before = t.host.status().checkedAt
    await assert.rejects(invokeHostVision(t.host, input), /AI_HTTP_HOST_MODEL_CHANGED/)
    for (let n = 0; n < 100 && t.host.status().checkedAt === before; n++) await new Promise(resolve => setTimeout(resolve, 5))
    assert.notEqual(t.host.status().checkedAt, before, 'a changed model is looked at right away')
    t.state.refuse = 503
    await assert.rejects(invokeHostVision(t.host, input), /AI_HTTP_HOST_BUSY/)
  } finally { await t.close() }
})

await test('the assistant streams from the host and always reports that it ended', async () => {
  const t = await setup()
  try {
    await connect(t)
    const runtime = createHostAssistant(t.host)
    const model = runtime()!
    assert.equal(runtime(), model)
    assert.deepEqual([model.repository, model.quant, model.cost, model.maxImages], ['local/Qwen4-35B-A3B', 'UD-Q4_K_XL', null, 8])
    assert.equal(capability('linux', model).ready, true)
    validateCreativeOrigin({ index: 1, engine: 'Host', repository: model.repository, quant: model.quant, controlled: false, fingerprint: model.fingerprint })
    const packet = (delta: object, finish: string | null = null) => JSON.stringify({ model: 'local/Qwen4-35B-A3B-UD-Q4_K_XL', choices: [{ index: 0, delta, finish_reason: finish }] })
    t.state.stream = [packet({ content: '一张' }), packet({ content: '海报' }), packet({}, 'stop')]
    let text = '', loaded = 0, closed = 0
    const exec = { signal: AbortSignal.timeout(3000), delta: async (part: string) => { text += part }, loaded: () => { loaded++ }, closed: () => { closed++ } }
    await model.run({ question: '这是什么', images: [Buffer.from('a'), Buffer.from('b'), Buffer.from('c')] }, exec)
    assert.deepEqual([text, loaded, closed], ['一张海报', 1, 1])
    assert.equal(t.seen.at(-1)!.body.tools[0].function.parameters.properties.index.maximum, 3)
    t.state.stream = [packet({ content: '没有结束' })]
    await assert.rejects(model.run({ question: 'q', images: [Buffer.from('a')] }, exec))
    assert.equal(closed, 2)
  } finally { await t.close() }
})

await test('writing a question wakes both models once, and says nothing about the question', async () => {
  const t = await setup()
  try {
    await connect(t)
    const model = createHostAssistant(t.host)()!, before = t.seen.length
    const settled = async (count: number) => { for (let n = 0; n < 200 && t.seen.length < before + count; n++) await new Promise(resolve => setTimeout(resolve, 5)); await new Promise(resolve => setTimeout(resolve, 20)) }
    model.prepare!(); model.prepare!()
    await settled(2)
    const sent = t.seen.slice(before)
    assert.deepEqual(sent.map(s => s.path).sort(), ['/v1/chat/completions', '/v1/embeddings'])
    const chat = sent.find(s => s.path === '/v1/chat/completions')!.body
    assert.equal(chat.max_tokens, 1)
    const packet = (delta: object, finish: string | null = null) => JSON.stringify({ model: 'local/Qwen4-35B-A3B-UD-Q4_K_XL', choices: [{ index: 0, delta, finish_reason: finish }] })
    t.state.stream = [packet({ content: '没有' }), packet({}, 'stop')]
    const exec = { signal: AbortSignal.timeout(3000), delta: async () => {}, loaded() {}, closed() {}, library: async () => '' }
    await model.run({ question: '有海报吗', images: [] }, exec)
    await settled(4)
    const asked = t.seen.slice(before + 2)
    assert.deepEqual(asked.map(s => s.path).sort(), ['/v1/chat/completions', '/v1/embeddings'], 'a question also wakes the search model')
    const question = asked.find(s => s.path === '/v1/chat/completions')!.body
    assert.deepEqual([question.messages[0], question.tools], [chat.messages[0], chat.tools], 'the instructions read ahead are the ones used')
    t.state.refuse = 503
    model.prepare!()
    await settled(6)
    t.state.refuse = 0
    await model.run({ question: '有海报吗', images: [] }, exec)
    await settled(8)
    t.state.running = { assistant: 'ready' }
    await t.host.refresh()
    const quiet = t.seen.length
    model.prepare!()
    await settled(9)
    assert.equal(t.seen.length, quiet, 'a running assistant is not put at risk by starting another model')
  } finally { await t.close() }
})

await test('waking the models neither delays stopping a question nor takes its place', async () => {
  const t = await setup()
  try {
    await connect(t)
    const model = createHostAssistant(t.host)()!
    let open = () => {}
    t.state.hold = new Promise(resolve => { open = resolve })
    const seen = async (count: number) => { for (let n = 0; n < 400 && t.seen.length < count; n++) await new Promise(resolve => setTimeout(resolve, 5)) }
    const start = t.seen.length
    model.prepare!()
    await seen(start + 2)
    const stop = new AbortController()
    let closed = 0
    const exec = { signal: stop.signal, delta: async () => {}, loaded() {}, closed() { closed++ }, library: async () => '' }
    const asked = model.run({ question: '有海报吗', images: [] }, exec)
    const began = performance.now()
    stop.abort()
    await assert.rejects(asked)
    for (let n = 0; n < 5; n++) {
      const lookup = new AbortController(), waiting = t.host.call('embeddings', '/v1/embeddings', { input: [{}] }, lookup.signal, async () => {})
      lookup.abort()
      await assert.rejects(waiting, { name: 'AbortError' }, 'a stopped lookup gives its place back while the model is loading')
    }
    assert.ok(closed === 1 && performance.now() - began < 1000, 'stopping does not wait for the loading model')
    open()
    for (let n = 0; n < 400 && t.host.calling('assistant') + t.host.calling('embeddings'); n++) await new Promise(resolve => setTimeout(resolve, 5))

    t.state.hold = new Promise(resolve => { open = resolve })
    const background = [t.host.call('analysis', '/v1/chat/completions', {}, AbortSignal.timeout(5000), async () => {}),
      t.host.call('embeddings', '/v1/embeddings', { input: [{}] }, AbortSignal.timeout(5000), async () => {})]
    model.prepare!()
    const packet = (delta: object, finish: string | null = null) => JSON.stringify({ model: 'local/Qwen4-35B-A3B-UD-Q4_K_XL', choices: [{ index: 0, delta, finish_reason: finish }] })
    t.state.stream = [packet({ content: '没有' }), packet({}, 'stop')]
    const question = model.run({ question: '有海报吗', images: [] }, { ...exec, signal: AbortSignal.timeout(5000) })
    const more = t.host.call('analysis', '/v1/chat/completions', {}, AbortSignal.timeout(5000), async () => {})
    open()
    await Promise.all([...background, question, more])
  } finally { await t.close() }
})

await test('the host encoder is checked first, has its own space, and local spaces keep their own encoder', async () => {
  const t = await setup()
  try {
    await connect(t)
    const encoder = createHostEmbeddingRuntime({ database: t.database, host: t.host, runner, prepare: async image => image, changed() {} })
    const local = { spaceId: 'local' } as any
    const route = routeRetrieval(encoder, () => ({ currentSpace: () => local, qualificationForSpace: id => id === 'local' ? local : null,
      embedImages: async () => ({ vectors: [], space: local }), embedTexts: async () => ({ vectors: [], space: local }) }))
    assert.equal(route.currentSpace(), local)
    await encoder.qualify()
    const space = route.currentSpace()!
    assert.ok(supportedEncoder(space))
    assert.equal((await route.embedTexts(['红色'], AbortSignal.timeout(2000), 'foreground', space.spaceId)).space.spaceId, space.spaceId)
    assert.equal((await route.embedTexts(['红色'], AbortSignal.timeout(2000), 'foreground', 'local')).space, local)
    t.state.refuse = 503
    await assert.rejects(encoder.embedTexts(['x'], AbortSignal.timeout(2000)), /RETRIEVAL_RUNTIME_BUSY/)
    t.state.refuse = 409
    await assert.rejects(encoder.embedTexts(['x'], AbortSignal.timeout(2000)), /LOCAL_MODEL_CHANGED/)
    await encoder.suspendAndDrain()
    assert.equal(encoder.currentSpace(), null)
  } finally { await t.close() }
})

await test('automatic preparation starts once, needs no upkeep and does not retry failures in a loop', async () => {
  const started: string[] = []
  const coverage: any = { selectedSpaceId: 'host', spaceId: null, state: 'unprepared', total: 3, jobs: [], spaces: [] }
  let time = 0, rounds = 0
  const auto = createAutoIndex({ intervalMs: 1e6, now: () => time,
    host: { inspect: () => ({ state: 'ready', identity: 'l', generation: 'g' }), readRetrievalCoverage: async () => coverage,
      startRetrievalGeneration: async (r: any) => { started.push(r.selection) }, resumeRetrievalGeneration: async (_: any, id: string) => { started.push(id) },
      switchRetrievalSpace: async (_: any, id: string, review: string) => { started.push(id + ':' + review) },
      refreshRetrievalWords: async () => ++rounds % 3 !== 0 } as any,
    encoder: { readiness: () => ({ ready: true, reason: '' }), qualify: async () => {}, qualification: () => ({ spaceId: 'host' }) as any } })
  await auto.check()
  assert.deepEqual(started, ['whole-library'])
  coverage.jobs = [{ id: 'job', spaceId: 'host', state: 'failed', error: 'RETRIEVAL_ITEMS_FAILED' }]
  time += 1e6
  await auto.check()
  assert.equal(started.length, 1)
  assert.equal(rounds, 3, 'words are brought up to date until nothing is left, even when a picture cannot be read')
  coverage.jobs[0].error = 'RETRIEVAL_HOST_UNREACHABLE'
  await auto.check()
  await auto.check()
  assert.deepEqual(started, ['whole-library', 'job'], 'a host that was away is tried again, but not at once')
  time += 1e6
  await auto.check()
  assert.equal(started.splice(1).length, 2)
  coverage.total = 4
  await auto.check()
  assert.equal(started.length, 2)
  coverage.jobs[0].state = 'paused'
  coverage.total = 5
  await auto.check()
  assert.equal(started.pop(), 'job', 'a job an older version paused continues, because nothing else resumes it')
  coverage.jobs[0].state = 'interrupted'
  await auto.check()
  assert.equal(started.at(-1), 'job')
  coverage.spaceId = 'another-space'
  coverage.jobs[0].state = 'complete'
  coverage.spaces = [{ spaceId: 'host', indexed: 5, readyToSwitch: true, reviewId: 'r' }, { spaceId: 'another-space', runnerAvailable: true }]
  await auto.check()
  assert.equal(started.at(-1), 'host:r', 'a complete host index replaces the one of a retired model')
  coverage.spaces = [{ spaceId: 'host', indexed: 5, readyToSwitch: false }, { spaceId: 'another-space', runnerAvailable: false }]
  await auto.check()
  await auto.check()
  assert.deepEqual(started.slice(4), ['whole-library'], 'without the earlier model one more pass puts the host index in use')
  await auto.close()
})

await test('host text reading keeps useful lines and an owner-installed engine goes first', async () => {
  const t = await setup()
  try {
    const ocr = createHostOcr(t.host)
    assert.equal(ocr.current(), null)
    assert.ok(ocr.reason())
    await connect(t)
    const image = new Uint8Array(await sharp({ create: { width: 1600, height: 800, channels: 3, background: '#fff' } }).png().toBuffer())
    const read = (text: object) => { t.state.answer = JSON.stringify({ text }); return ocr.current()!.run(image, AbortSignal.timeout(5000)) }
    const result = await read({ state: 'read', text: ' 年终盛典 \r\n\n' + '五折\n'.repeat(40) + 'DAM 2026' })
    assert.deepEqual(result.blocks.map(b => b.text), ['年终盛典', '五折', '五折', '五折', 'DAM 2026'])
    assert.deepEqual([result.width, result.height, result.version], [1600, 800, 'minicpm-v-4.7-1b'])
    const sent = t.seen.at(-1)!.body
    assert.deepEqual(sent.response_format.schema.required, ['text'])
    const { width, height } = await sharp(Buffer.from(sent.messages[0].content[0].image_url.url.split(',')[1], 'base64')).metadata()
    assert.ok(Math.max(width!, height!) <= 1024)
    assert.deepEqual((await read({ state: 'empty', text: '' })).blocks, [])
    await assert.rejects(read({ state: 'guess', text: 'x' }), /OCR_RESULT_INVALID/)

    const local = { label: 'local' } as any
    let installed: any = local
    const routed = routeOcr({ current: async () => installed } as any, ocr)
    assert.equal(await routed.current(), local)
    installed = null
    assert.equal((await routed.current())!.label, 'minicpm-v-4.7-1b')
  } finally { await t.close() }
})

await test('the host refuses a model assigned to the wrong role before saving or sending a picture', async () => {
  const t = await setup()
  try {
    const original = { ...t.names }
    for (const overrides of [{ analysis: original.assistant }, { assistant: original.analysis },
      { embeddings: original.analysis }, { embeddings: 'siglip2' }, { analysis: 'Qwen3-VL' }]) {
      Object.assign(t.names, original, overrides)
      await assert.rejects(connect(t), /HOST_UNSUPPORTED/)
      assert.equal(t.host.status().configured, false)
      assert.equal(t.secrets.size, 0)
      assert.deepEqual(t.seen, [])
    }
  } finally { await t.close() }
})
