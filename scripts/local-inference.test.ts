import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import test, { mock } from 'node:test'
import Database from 'better-sqlite3'
import { createLocalInference } from '../src/main/local-inference/local-inference'
import { halfTable } from '../src/main/local-inference/half-floats'
import { HALF_FLOATS_FILE, LOCAL_MODEL_FILES, localModels } from '../src/main/local-inference/local-models'
import { createManagedGgufPackages } from '../src/main/services/ai-runtime/managed-gguf-packages'
import { localInferenceError } from '../src/shared/contracts/local-inference.contract'

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
// Stands in for llama-server: --host is the socket, `broken` refuses to start with the picture encoder as it was downloaded.
const server = `
import { createServer } from 'node:http'
const args = process.argv.slice(2), at = name => args[args.indexOf(name) + 1]
if (args.includes('--list-devices') || args.includes('--gpu-only')) process.exit(1)
createServer(async (req, res) => {
  if (req.url === '/health') return res.end('ok')
  let text = ''
  for await (const part of req) text += part
  const { input } = JSON.parse(text)
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(input ? { data: input.map((item, index) => ({ index, embedding: Array(768).fill(item.content[0].text?.length ?? 1) })).reverse() } : { choices: [] }))
}).listen(at('--host'))
`
/** The smallest file with the parts that matter: a list, a text, two tensors, the second in bfloat16. */
function encoder(values: number[]) {
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
  const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b }
  const text = (s: string) => Buffer.concat([u64(s.length), Buffer.from(s)])
  const head = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(2), u64(3),
    text('general.name'), u32(8), text('x'), text('sizes'), u32(9), u32(4), u64(2), u32(7), u32(8), text('general.alignment'), u32(4), u32(64),
    text('a'), u32(1), u64(16), u32(0), u64(0), text('b'), u32(2), u64(values.length / 2), u64(2), u32(30), u64(64)])
  const numbers = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => numbers.writeUInt16LE(value, i * 2))
  return Buffer.concat([head, Buffer.alloc(Math.ceil(head.length / 64) * 64 - head.length), Buffer.alloc(64, 7), numbers])
}
const contents = [Buffer.from('one'.repeat(2000)), encoder(Array(6000).fill(0x3f80)), ...['three', 'four'].map(text => Buffer.from(text.repeat(2000)))]
const files = contents.map((bytes, i) => ({ name: `m${i}.gguf`, bytes: bytes.length, sha256: sha(bytes), repository: 'a/b', revision: 'a'.repeat(40) }))
async function until(check: () => unknown) {
  for (let n = 0; n < 1000; n++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)) }
  throw Error('did not happen')
}

async function setup(options: { broken?: boolean } = {}) {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'dam-local-'))
  await fs.writeFile(path.join(root, 'server.mjs'), server)
  // Its own path, because a start stops leftovers of the engine it is about to use.
  const executable = path.join(root, 'llama-server')
  await fs.writeFile(executable, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${process.execPath}' '${path.join(root, 'server.mjs')}' "$@"\n`, { mode: 0o755 })
  const database = new Database(':memory:')
  const net = { mode: 'ok' as 'ok' | 'cut' | 'hang' | 'wrong' | 'down', requests: [] as string[] }
  const host = { address: null as string | null, refreshed: 0, refuse: false, state: 'online' as 'online' | 'changed' }
  const engine = { resets: 0, damaged: false }
  const make = () => createLocalInference({
    database, root, files, changed() {}, retryMs: 1,
    engine: { status: () => ({ completedBytes: 0 }) as never, reset: async () => { engine.resets++; engine.damaged = false },
      prepare: async () => { if (engine.damaged) throw Error('LOCAL_MODEL_CHANGED'); return { executable, fingerprint: 'engine' } as never } },
    models: d => {
      const base = localModels({ ...d, folder: path.join(root, 'models') })
      for (const [role, model] of Object.entries(base)) model.command = [...model.command,
        ...(options.broken && role === 'analysis' && !d.processor ? ['--gpu-only'] : [])]
      for (const model of Object.values(base)) Object.assign(model, { memoryBytes: 1, startSeconds: 10 })
      return base
    },
    host: {
      status: () => ({ configured: Boolean(host.address), address: host.address, state: host.state, models: [], checkedAt: 1 }),
      review: async (input: { address: string; key: string }) => {
        const answer = await fetch(input.address + '/v1/dam/status', { headers: { authorization: 'Bearer ' + input.key } })
        assert.equal(answer.status, 200)
        assert.deepEqual((await answer.json() as { models: Array<{ name: string }> }).models.map(m => m.name), ['minicpm-v-4.7-1b', 'embeddinggemma-2'])
        return { receipt: input.address } as never
      },
      confirm: async (receipt: unknown) => { if (host.refuse) throw Error('AI_CREDENTIAL_UNAVAILABLE'); host.address = receipt as string; host.state = 'online'; return {} as never },
      disconnect: async () => { host.address = null; return {} as never },
      refresh: async () => { host.refreshed++ },
    },
    fetch: async (url, init) => {
      const name = new URL(url).searchParams.get('FilePath')!, offset = Number(/=(\d+)-/.exec(new Headers(init.headers).get('range') ?? '')?.[1] ?? 0)
      net.requests.push(name + '@' + offset)
      assert.match(url, /^https:\/\/modelscope\.cn\/api\/v1\/models\/a\/b\/repo\?Revision=a{40}&/)
      if (net.mode === 'down') throw Error('MODEL_SOURCE_UNAVAILABLE')
      const all = net.mode === 'wrong' ? Buffer.alloc(contents[Number(name[1])].length) : contents[Number(name[1])], rest = all.subarray(offset)
      const body = net.mode === 'ok' || net.mode === 'wrong' ? rest : new ReadableStream({ async start(c) {
        c.enqueue(rest.subarray(0, 1000))
        if (net.mode === 'cut') { await new Promise(resolve => setTimeout(resolve, 5)); c.error(Error('MODEL_SOURCE_UNAVAILABLE')) }
        init.signal?.addEventListener('abort', () => { try { c.error(Error('MODEL_TRANSFER_CANCELLED')) } catch {} })
      } })
      return new Response(body as BodyInit, { status: offset ? 206 : 200, headers: offset ? { 'content-range': `bytes ${offset}-${all.length - 1}/${all.length}` } : {} })
    },
  })
  return { root, net, host, make, engine, database,
    async end(local: { close(): Promise<void> }) { await local.close(); database.close(); await fs.rm(root, { recursive: true, force: true }) } }
}

test('one click downloads, tries and connects, and the next start serves the same address without downloading', async () => {
  const t = await setup()
  let local = t.make()
  try {
    assert.deepEqual([local.status().state, local.status().inUse], ['absent', false])
    local.install(); local.install()
    await until(() => local.status().state === 'ready')
    const status = local.status()
    assert.deepEqual([status.inUse, status.doneBytes, status.error], [true, status.totalBytes, null])
    assert.equal(t.net.requests.length, 4)
    const address = t.host.address!
    assert.match(address, /^http:\/\/127\.0\.0\.1:[23]\d{4}$/)
    assert.equal((await fetch(address + '/v1/dam/status')).status, 401)
    await local.close()
    await assert.rejects(fetch(address + '/v1/dam/status'))
    assert.equal(local.status().state, 'ready')
    local = t.make()
    local.start()
    await until(() => t.host.refreshed)
    assert.equal((await fetch(address + '/v1/dam/status')).status, 401)
    assert.deepEqual([t.host.address, t.net.requests.length], [address, 4])
    // The same files run differently after an app update: it is still our own model, so nobody is asked.
    await local.close()
    t.host.state = 'changed'
    local = t.make()
    local.start()
    await until(() => t.host.state === 'online')
    assert.notEqual(t.host.address, address)
    assert.equal(t.net.requests.length, 4)
    await until(() => local.status().phase === null)
    // A changed file is noticed at the next start and only that file comes again.
    await local.close()
    await fs.writeFile(path.join(t.root, 'models/m1.gguf'), 'other')
    local = t.make()
    local.start()
    await until(() => local.status().state === 'failed')
    assert.equal(local.status().error, 'LOCAL_MODEL_CHANGED')
    local.install()
    await until(() => local.status().state === 'ready')
    assert.deepEqual(t.net.requests.slice(4), ['m1.gguf@0'])
  } finally { await t.end(local) }
})

test('a cut connection continues where it stopped, a pause keeps what is there, and quitting resumes by itself', async () => {
  const t = await setup()
  let local = t.make()
  try {
    t.net.mode = 'hang'
    local.install()
    await until(() => local.status().doneBytes === 4000)
    const paused = await local.pause()
    assert.deepEqual([paused.state, paused.doneBytes, paused.error], ['paused', 4000, null])
    local.install()
    await until(() => t.net.requests.includes('m0.gguf@1000'))
    await until(() => local.status().doneBytes === 8000)
    await local.close()
    assert.equal(local.status().state, 'installing')
    t.net.mode = 'cut'
    local = t.make()
    local.start()
    await until(() => local.status().state === 'ready')
    assert.ok(t.net.requests.includes('m3.gguf@3000'))
    assert.equal(t.host.address !== null, true)
  } finally { await t.end(local) }
})

test('says why it stopped, never keeps wrong bytes, and never replaces a working host with one that does not answer', async () => {
  const t = await setup()
  const local = t.make()
  const failed = async (code: string) => {
    local.install()
    await until(() => local.status().state === 'failed')
    assert.equal(local.status().error, code)
    assert.notEqual(localInferenceError(code), localInferenceError(null))
  }
  try {
    t.host.address = 'http://192.168.1.9:18080'
    t.net.mode = 'down'
    await failed('MODEL_SOURCE_UNAVAILABLE')
    t.net.mode = 'wrong'
    await failed('MODEL_FILE_INTEGRITY_FAILED')
    assert.equal((await fs.readdir(path.join(t.root, 'models'))).filter(name => name.endsWith('.gguf')).length, 0)
    t.net.mode = 'ok'
    t.host.refuse = true
    await failed('LOCAL_CONNECT_FAILED')
    assert.equal(t.host.address, 'http://192.168.1.9:18080')
    t.host.refuse = false
    local.install()
    await until(() => local.status().inUse)
    // Another host may take over later; the files stay and one click returns to them.
    t.host.address = 'http://192.168.1.9:18080'
    assert.deepEqual([local.status().state, local.status().inUse], ['ready', false])
    const before = t.net.requests.length
    local.install()
    await until(() => local.status().inUse)
    assert.equal(t.net.requests.length, before)
    assert.equal((await local.remove()).state, 'absent')
    assert.deepEqual([t.host.address, await fs.readdir(path.join(t.root, 'models'))], [null, []])
  } finally { await t.end(local) }
})

test('a computer connected during the download stays, and the models wait beside it', async () => {
  const t = await setup()
  const local = t.make()
  try {
    t.net.mode = 'hang'
    local.install()
    await until(() => local.status().doneBytes === 4000)
    t.host.address = 'http://192.168.1.9:18080'
    t.net.mode = 'cut'
    await local.pause()
    // Continuing is a fresh choice for this computer; only a change after the click counts as a later one.
    t.net.mode = 'hang'
    local.install()
    await until(() => local.status().doneBytes === 8000)
    t.host.address = 'http://192.168.1.10:18080'
    t.net.mode = 'cut'
    await local.close()
    const next = t.make()
    try {
      next.start()
      await until(() => next.status().state === 'ready')
      assert.deepEqual([t.host.address, next.status().inUse, next.status().connected], ['http://192.168.1.10:18080', false, false])
      next.install()
      await until(() => next.status().inUse)
    } finally { await next.close() }
  } finally { await t.end(local) }
})

test('a damaged engine is fetched again, and an install asked for during removal waits its turn', async () => {
  const t = await setup()
  const local = t.make()
  try {
    t.engine.damaged = true
    local.install()
    await until(() => local.status().inUse)
    assert.equal(t.engine.resets, 1)
    const removing = local.remove()
    local.install()
    await removing
    assert.deepEqual([local.status().state, t.host.address, await fs.readdir(path.join(t.root, 'models'))], ['absent', null, []])
  } finally { await t.end(local) }
})

test('writes the picture encoder in the other number format when the graphics card cannot run it, and leaves both models to the processor', async () => {
  const t = await setup({ broken: true })
  let local = t.make()
  const copy = path.join(t.root, 'models', HALF_FLOATS_FILE)
  try {
    local.install()
    await until(() => ['ready', 'failed'].includes(local.status().state))
    assert.deepEqual([local.status().state, local.status().inUse], ['ready', true])
    for (const model of Object.values(localModels({ executable: 'x', engine: 'e', folder: 'f', processor: true }))) assert.ok(model.command.join(' ').includes('--device none'))
    const [from, to] = [contents[1], await fs.readFile(copy)]
    assert.equal(to.length, from.length)
    assert.deepEqual([to.readUInt16LE(to.length - 2), to.readUInt16LE(to.length - 12000)], [0x3c00, 0x3c00])
    // Besides the one changed format number, nothing before the bfloat16 tensor differs.
    assert.equal([...from.subarray(0, -12000)].filter((byte, i) => byte !== to[i]).length, 1)
    // A copy that went missing is made again from the download, without the network.
    await local.close()
    await fs.rm(copy)
    local = t.make()
    local.start()
    await until(() => t.host.refreshed)
    assert.deepEqual([(await fs.stat(copy)).size, t.net.requests.length], [from.length, 4])
    await local.remove()
    assert.deepEqual(await fs.readdir(path.join(t.root, 'models')), [])
  } finally { await t.end(local) }
})

test('another number of cores is still the same model', () => {
  const models = (processor: boolean) => localModels({ executable: 'x', engine: 'e', folder: 'f', processor })
  for (const model of Object.values(models(true))) {
    const { command, fingerprint } = model, at = command.indexOf('--threads')
    assert.ok(Number(command[at + 1]) >= 1)
    assert.ok(!Object.values(models(false)).some(other => other.fingerprint === fingerprint || other.command.includes('--threads')))
  }
  const before = Object.values(models(true)).map(model => model.fingerprint)
  mock.method(os, 'availableParallelism', () => 64)
  syncBuiltinESMExports()
  try {
    assert.deepEqual(Object.values(models(true)).map(model => [model.command.at(-1), model.fingerprint]), before.map(value => ['32', value]))
  } finally { mock.restoreAll(); syncBuiltinESMExports() }
})

test('keeps every value the other number format can hold', () => {
  const table = halfTable()
  assert.deepEqual([0x0000, 0x8000, 0x3f80, 0xc049, 0x7f80, 0xff80, 0x7fc0, 0xffc0, 0x4780, 0x3380, 0x387f, 0x0001].map(i => table[i]),
    [0, 0x8000, 0x3c00, 0xc248, 0x7c00, 0xfc00, 0x7e00, 0xfe00, 0x7c00, 1, 0x03fc, 0])
})

test('the shipped list is pinned, and both engine releases keep their own record', { skip: process.platform !== 'darwin' || process.arch !== 'arm64' }, async () => {
  assert.equal(new Set(LOCAL_MODEL_FILES.map(file => file.name)).size, 4)
  for (const file of LOCAL_MODEL_FILES) assert.match(file.sha256 + file.revision, /^[a-f0-9]{104}$/)
  const database = new Database(':memory:'), options = { database, root: '/nowhere', fetch: async () => { throw Error('unused') }, changed() {} }
  createManagedGgufPackages(options)
  createManagedGgufPackages({ ...options, miniCpmProbe: true, table: 'local_inference_engine' })
  assert.equal(database.prepare("SELECT count(*) FROM sqlite_master WHERE name IN ('managed_gguf_packages','local_inference_engine')").pluck().get(), 2)
  database.close()
})
