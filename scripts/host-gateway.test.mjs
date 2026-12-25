import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after, before } from 'node:test'
import { createGateway, readConfig } from '../host-inference/gateway.mjs'

const key = 'synthetic-key-for-tests'
const sha = value => createHash('sha256').update(value).digest('hex')
let folder, gateway, base, memory = () => 999

const chat = `
import { createServer } from 'node:http'
createServer(async (req, res) => {
  if (req.url === '/health') return res.end('ok')
  let text = ''
  for await (const part of req) text += part
  const body = JSON.parse(text)
  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: {"n":1}\\n\\n')
    return setTimeout(() => res.end('data: [DONE]\\n\\n'), body.wait ?? 20)
  }
  res.setHeader('content-type', 'application/json')
  setTimeout(() => res.end(JSON.stringify({ pid: process.pid, top_k: body.top_k, model: body.model })), body.wait ?? 0)
}).listen(process.argv[2])
`
const embed = `
import { createInterface } from 'node:readline'
console.log('{"kind":"loaded"}')
createInterface({ input: process.stdin }).on('line', line => {
  const { id, items } = JSON.parse(line)
  if (items.some(i => i.value === 'bad')) return console.log(JSON.stringify({ kind: 'error', id }))
  console.log(JSON.stringify({ kind: 'result', id, vectors: items.map(i => [i.value.length]) }))
})
`
const call = (path, body, options = {}) => fetch(base + path, {
  method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + (options.key ?? key) },
  ...(body ? { body: JSON.stringify(body) } : {}), signal: options.signal,
})
const status = async role => (await (await call('/v1/dam/status')).json()).models.find(m => m.role === role)
async function until(check) {
  for (let n = 0; n < 200; n++) {
    if (await check()) return
    await new Promise(r => setTimeout(r, 25))
  }
  assert.fail('condition not reached')
}

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'dam-gateway-'))
  await writeFile(join(folder, 'chat.mjs'), chat)
  await writeFile(join(folder, 'embed.mjs'), embed)
  const model = (name, file, extra) => ({ name, command: [process.execPath, join(folder, file), '{socket}'],
    fingerprint: sha(name), memoryBytes: 1, idleSeconds: 60, parallel: 1, startSeconds: 10, ...extra })
  gateway = createGateway({ listen: '127.0.0.1', port: 0, keySha256: sha(key), models: {
    analysis: model('small', 'chat.mjs', { idleSeconds: 1, defaults: { top_k: 1 } }),
    assistant: model('large', 'chat.mjs', { memoryBytes: 1000 }),
    embeddings: model('vectors', 'embed.mjs'),
  } }, { availableBytes: async () => memory() })
  base = 'http://127.0.0.1:' + (await gateway.listen()).port
})
after(async () => {
  await gateway.close()
  await rm(folder, { recursive: true, force: true })
})

test('refuses a wildcard address, a raw key and an unknown role', () => {
  const good = { listen: '192.168.64.1', port: 18080, keySha256: sha(key), models: { analysis: { name: 'a', command: ['x'],
    fingerprint: sha('a'), memoryBytes: 1, idleSeconds: 1, parallel: 1, startSeconds: 1 } } }
  readConfig(good)
  for (const wrong of [{ listen: '0.0.0.0' }, { listen: '::' }, { keySha256: key }, { models: { other: good.models.analysis } }, { models: {} }])
    assert.throws(() => readConfig({ ...good, ...wrong }))
})

test('every route needs the key', async () => {
  for (const path of ['/v1/dam/status', '/v1/models', '/anything']) assert.equal((await call(path, null, { key: 'wrong' })).status, 401)
  assert.equal((await call('/v1/chat/completions', { model: 'small' }, { key: 'wrong' })).status, 401)
  assert.equal((await status('analysis')).state, 'idle')
})

test('starts a model on first use, applies defaults, streams, and stops it when idle', async () => {
  const first = await (await call('/v1/chat/completions', { model: 'small' })).json()
  assert.equal(first.top_k, 1)
  const stream = await call('/v1/chat/completions', { model: 'small', stream: true })
  assert.match(stream.headers.get('content-type'), /event-stream/)
  assert.match(await stream.text(), /\[DONE\]/)
  await until(async () => (await status('analysis')).state === 'idle')
  assert.throws(() => process.kill(first.pid, 0))
})

test('queues calls beyond the limit and drops a cancelled one', async () => {
  const running = call('/v1/chat/completions', { model: 'small', wait: 400 })
  await until(async () => (await status('analysis')).active === 1)
  const abort = new AbortController()
  const dropped = call('/v1/chat/completions', { model: 'small' }, { signal: abort.signal })
  const queued = call('/v1/chat/completions', { model: 'small' })
  await until(async () => (await status('analysis')).waiting === 2)
  abort.abort()
  await assert.rejects(dropped)
  assert.equal((await running).status, 200)
  assert.equal((await queued).status, 200)
  assert.deepEqual([(await status('analysis')).active, (await status('analysis')).waiting], [0, 0])
})

test('does not start a model that would not fit in memory', async () => {
  const response = await call('/v1/chat/completions', { model: 'large' })
  assert.equal(response.status, 503)
  assert.equal((await response.json()).error.code, 'HOST_MEMORY_LOW')
})

test('embeds text and images and reports a bad item without losing the worker', async () => {
  const send = input => call('/v1/embeddings', { model: 'vectors', input })
  assert.equal((await send([{ type: 'query', value: 'bad' }])).status, 422)
  const result = await (await send([{ type: 'query', value: 'abc' }, { type: 'image', value: 'abcd' }])).json()
  assert.deepEqual(result.data.map(d => d.embedding), [[3], [4]])
  assert.equal(result.fingerprint, sha('vectors'))
  for (const wrong of [[], ['text'], [{ type: 'audio', value: 'x' }]]) assert.equal((await send(wrong)).status, 400)
})

test('refuses a call that expects another model', async () => {
  const send = expected => fetch(base + '/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'small' }),
    headers: { authorization: 'Bearer ' + key, 'x-dam-model': expected } })
  assert.equal((await send(sha('older'))).status, 409)
  assert.equal((await send(sha('small'))).status, 200)
})

test('names only known models and routes', async () => {
  assert.equal((await call('/v1/chat/completions', { model: 'vectors' })).status, 404)
  assert.equal((await call('/v1/other')).status, 404)
  assert.deepEqual((await (await call('/v1/models')).json()).data.map(m => m.id), ['small', 'large', 'vectors'])
})

test('a large model may use the memory of idle models, never of busy ones', async () => {
  const embeddings = async () => (await status('embeddings')).state
  await call('/v1/embeddings', { model: 'vectors', input: [{ type: 'query', value: 'a' }] })
  let looks = 0
  memory = () => ++looks > 1 ? 1000 : 999
  try {
    const slow = call('/v1/chat/completions', { model: 'small', wait: 400 })
    await until(async () => (await status('analysis')).active === 1)
    looks = 0
    assert.equal((await call('/v1/chat/completions', { model: 'large' })).status, 200)
    assert.equal(await embeddings(), 'idle')
    assert.equal((await slow).status, 200)
    assert.equal((await call('/v1/embeddings', { model: 'vectors', input: [{ type: 'query', value: 'a' }] })).status, 200)
  } finally { memory = () => 999 }
})

test('embeddings may also come from a server on a socket, in the order they were asked', async () => {
  const file = join(folder, 'vectors.mjs')
  await writeFile(file, `
import { createServer } from 'node:http'
createServer(async (req, res) => {
  if (req.url === '/health') return res.end('ok')
  let text = ''
  for await (const part of req) text += part
  const { input } = JSON.parse(text)
  if (text.includes('bad')) { res.statusCode = 400; return res.end('{}') }
  res.end(JSON.stringify({ data: input.map(({ content: [part] }, index) => ({ index, embedding: Array(768).fill(part.text ? part.text.length : -1) })).reverse() }))
}).listen(process.argv[2])
`)
  const own = createGateway({ listen: '127.0.0.1', port: 0, keySha256: sha(key), models: { embeddings: { name: 'vectors', transport: 'http',
    command: [process.execPath, file, '{socket}'], fingerprint: sha('v'), memoryBytes: 1, idleSeconds: 60, parallel: 1, startSeconds: 10 } } }, { availableBytes: () => 9 })
  const { port } = await own.listen()
  const ask = input => fetch(`http://127.0.0.1:${port}/v1/embeddings`, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify({ model: 'vectors', input }) })
  try {
    const { data } = await (await ask([{ type: 'query', value: 'ab' }, { type: 'image', value: 'AA==' }, { type: 'document', value: 'abc' }])).json()
    assert.deepEqual(data.map(row => row.embedding[0]), ['task: search result | query: ab'.length, -1, 3])
    assert.equal((await ask([{ type: 'query', value: 'bad' }])).status, 422)
  } finally { await own.close() }
})
