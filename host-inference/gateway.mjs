// DAM inference host: one address and one key in front of the models that run on this machine.
// Model processes listen on private Unix sockets or stdio, start on first use and stop when idle.
import { spawn, execFile } from 'node:child_process'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

export const PROTOCOL = 1
const ROLES = ['analysis', 'assistant', 'embeddings']
// The query wording EmbeddingGemma 2 was trained with; the Python worker reads the same text from the model folder.
const QUERY_PROMPT = 'task: search result | query: '
const MAX_BODY = 32 * 1024 ** 2
const run = promisify(execFile)

class Refusal extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

export function readConfig(value) {
  const { listen, port, keySha256, models } = value ?? {}
  if (!isIP(listen) || ['0.0.0.0', '::'].includes(listen)) throw Error('listen must be one specific address')
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('port is invalid')
  if (!/^[a-f0-9]{64}$/.test(keySha256)) throw Error('keySha256 must be the SHA-256 of the access key')
  if (!models || !Object.keys(models).length || Object.keys(models).some(r => !ROLES.includes(r)))
    throw Error('models must name analysis, assistant or embeddings')
  const names = new Set()
  for (const [role, m] of Object.entries(models)) {
    if (typeof m.name !== 'string' || !/^[\w./:-]{1,200}$/.test(m.name) || names.has(m.name)) throw Error(role + ': name')
    names.add(m.name)
    if (!Array.isArray(m.command) || !m.command.length || m.command.some(a => typeof a !== 'string')) throw Error(role + ': command')
    if (!/^[a-f0-9]{64}$/.test(m.fingerprint)) throw Error(role + ': fingerprint')
    for (const key of ['memoryBytes', 'idleSeconds', 'parallel', 'startSeconds'])
      if (!Number.isSafeInteger(m[key]) || m[key] < 1) throw Error(role + ': ' + key)
    if (![undefined, 'stdio', 'http'].includes(m.transport)) throw Error(role + ': transport')
  }
  return value
}

/** Memory macOS can hand out without swapping. */
async function availableBytes() {
  if (process.platform !== 'darwin') return Infinity
  const { stdout } = await run('/usr/bin/vm_stat')
  const page = Number(/page size of (\d+)/.exec(stdout)?.[1])
  const pages = name => Number(new RegExp('^' + name + ':\\s+(\\d+)', 'm').exec(stdout)?.[1] ?? 0)
  return page * (pages('Pages free') + pages('Pages inactive') + pages('Pages speculative') + pages('Pages purgeable'))
}

/** Owns one model process: starts on demand, serves up to `parallel` calls, stops after `idleSeconds`. */
export function createModel(role, options, env = {}) {
  const available = env.availableBytes ?? availableBytes
  let child, starting, idle, active = 0, state = 'idle', failure = null, loadMs = null, stopped = false
  const waiting = []
  // Embeddings come from a stdio worker, or from llama-server over its socket like the other roles.
  const stdioWorker = role === 'embeddings' && options.transport !== 'http'

  function touch() {
    clearTimeout(idle)
    if (child && !active && !waiting.length) idle = setTimeout(() => void stop(), options.idleSeconds * 1000)
  }
  async function stop() {
    clearTimeout(idle)
    const owned = child
    if (!owned) return
    state = 'stopping'
    owned.process.kill('SIGTERM')
    const force = setTimeout(() => {
      try { process.kill(-owned.process.pid, 'SIGKILL') } catch { owned.process.kill('SIGKILL') }
    }, 4000)
    await owned.closed
    clearTimeout(force)
  }
  async function start() {
    if (await available() < options.memoryBytes) {
      await env.makeRoom?.()
      if (await available() < options.memoryBytes) throw new Refusal(503, 'HOST_MEMORY_LOW')
    }
    const home = await mkdtemp(join(tmpdir(), 'dam-host-'))
    // Closing while this waited for memory must not leave a model that nobody owns.
    if (stopped) {
      await rm(home, { recursive: true, force: true })
      throw new Refusal(503, 'HOST_STOPPING')
    }
    const socket = join(home, 'model.sock')
    const [file, ...args] = options.command.map(a => a.replaceAll('{socket}', socket).replaceAll('{home}', home))
    const started = performance.now()
    state = 'loading'
    failure = null
    const stdio = stdioWorker ? ['pipe', 'pipe', 'ignore'] : ['ignore', 'ignore', 'ignore']
    const spawned = spawn(file, args, {
      cwd: home, detached: true, shell: false, stdio,
      env: { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: home, LANG: 'en_US.UTF-8', HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1', PYTHONDONTWRITEBYTECODE: '1',
        ...Object.fromEntries(Object.entries(options.env ?? {}).map(([k, v]) => [k, v.replaceAll('{home}', home)])) },
    })
    const owned = child = { process: spawned, socket, worker: undefined, closed: undefined, ended: false }
    owned.closed = new Promise(resolve => {
      const end = () => {
        if (owned.ended) return
        owned.ended = true
        owned.worker?.fail()
        if (child === owned) {
          child = undefined
          failure = state === 'stopping' ? null : 'MODEL_EXITED'
          state = failure ? 'failed' : 'idle'
        }
        void rm(home, { recursive: true, force: true }).finally(resolve)
      }
      spawned.once('error', end)
      spawned.once('close', end)
    })
    if (stdioWorker) owned.worker = lineWorker(spawned)
    const deadline = Date.now() + options.startSeconds * 1000
    try {
      if (owned.worker) {
        const late = setTimeout(owned.worker.fail, options.startSeconds * 1000)
        await owned.worker.loaded.finally(() => clearTimeout(late))
      } else while (!(await healthy(socket, options.ready ?? '/health'))) {
        if (owned.ended || Date.now() > deadline) throw Error('not ready')
        await delay(150)
      }
      if (owned.ended) throw Error('exited')
      loadMs = Math.round(performance.now() - started)
      state = 'ready'
      return owned
    } catch {
      await stop()
      state = 'failed'
      failure = 'MODEL_START_FAILED'
      throw new Refusal(503, 'MODEL_START_FAILED')
    }
  }
  async function acquire(signal) {
    if (stopped) throw new Refusal(503, 'HOST_STOPPING')
    if (active >= options.parallel) {
      if (waiting.length >= 16) throw new Refusal(429, 'MODEL_BUSY')
      await new Promise((resolve, reject) => {
        const leave = () => {
          const place = waiting.indexOf(next)
          if (place < 0) return
          waiting.splice(place, 1)
          reject(new Refusal(499, 'CANCELLED'))
        }
        const next = () => {
          signal.removeEventListener('abort', leave)
          resolve()
        }
        waiting.push(next)
        signal.addEventListener('abort', leave, { once: true })
      })
    } else active++
    clearTimeout(idle)
  }
  function release() {
    const next = waiting.shift()
    if (next) next()
    else active--
    touch()
  }
  return {
    role, options, stop,
    async use(signal, body) {
      await acquire(signal)
      try {
        if (state === 'stopping') await child?.closed
        starting ??= child && state === 'ready' ? undefined : start().finally(() => { starting = undefined })
        const owned = (await starting) ?? child
        if (!owned || owned.ended) throw new Refusal(503, 'MODEL_EXITED')
        if (signal.aborted) throw new Refusal(499, 'CANCELLED')
        return await body(owned)
      } finally {
        release()
      }
    },
    /** Gives the memory back when nobody is using the model. The next call starts it again. */
    async rest() {
      if (state === 'ready' && !active && !waiting.length) await stop()
    },
    async close() {
      stopped = true
      await Promise.all([stop(), starting?.catch(() => {})])
    },
    status: () => ({ role, name: options.name, fingerprint: options.fingerprint, state, active, waiting: waiting.length,
      loadMs, error: failure, inputModalities: options.inputModalities ?? ['text', 'image'], maxImages: options.maxImages ?? 1,
      ...(role === 'embeddings' ? { dimension: 768 } : {}) }),
  }
}

function healthy(socketPath, path) {
  return new Promise(resolve => {
    const r = request({ socketPath, path, agent: false, timeout: 2000 }, response => {
      response.resume()
      resolve(response.statusCode === 200)
    })
    r.once('timeout', () => r.destroy())
    r.once('error', () => resolve(false))
    r.end()
  })
}

/** Newline-delimited JSON over the embedding worker's stdio. */
function lineWorker(process) {
  const pending = new Map()
  let text = '', ready, broken
  const loaded = new Promise((resolve, reject) => { ready = resolve; broken = reject })
  loaded.catch(() => {})
  const fail = () => {
    broken(Error('worker'))
    for (const { reject } of pending.values()) reject(new Refusal(502, 'MODEL_EXITED'))
    pending.clear()
  }
  process.stdin.on('error', fail)
  process.stdout.setEncoding('utf8')
  process.stdout.on('data', chunk => {
    text += chunk
    const lines = text.split('\n')
    text = lines.pop()
    for (const line of lines) {
      let message
      try { message = JSON.parse(line) } catch { return fail() }
      if (message.kind === 'loaded') ready()
      const call = pending.get(message.id)
      if (!call) continue
      pending.delete(message.id)
      if (message.kind === 'result') call.resolve(message.vectors)
      else call.reject(new Refusal(422, 'EMBEDDING_INPUT_INVALID'))
    }
  })
  return {
    loaded, fail,
    embed: items => new Promise((resolve, reject) => {
      const id = randomUUID()
      pending.set(id, { resolve, reject })
      process.stdin.write(JSON.stringify({ id, items }) + '\n')
    }),
  }
}

/** llama-server takes one content list per item and answers with unit vectors. */
function embedOverHttp(socketPath, items, signal) {
  const payload = JSON.stringify({ input: items.map(({ type, value }) => ({ content: [type === 'image'
    ? { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + value } }
    : { type: 'text', text: (type === 'query' ? QUERY_PROMPT : '') + value }] })) })
  return new Promise((resolve, reject) => {
    const r = request({ socketPath, path: '/v1/embeddings', method: 'POST', agent: false, signal,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } }, async response => {
      try {
        const parts = []
        for await (const part of response) parts.push(part)
        if (response.statusCode !== 200) throw new Refusal(response.statusCode < 500 ? 422 : 502, response.statusCode < 500 ? 'EMBEDDING_INPUT_INVALID' : 'MODEL_FAILED')
        const rows = JSON.parse(Buffer.concat(parts).toString('utf8')).data?.sort((a, b) => a.index - b.index).map(row => row.embedding)
        if (rows?.length !== items.length || rows.some(row => row?.length !== 768)) throw Error('embedding shape')
        resolve(rows)
      } catch (error) { reject(signal.aborted ? new Refusal(499, 'CANCELLED') : error) }
    })
    r.once('error', error => reject(signal.aborted ? new Refusal(499, 'CANCELLED') : error))
    r.end(payload)
  })
}

async function readBody(req) {
  const parts = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > MAX_BODY) throw new Refusal(413, 'REQUEST_TOO_LARGE')
    parts.push(part)
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  throw new Refusal(400, 'REQUEST_INVALID')
}

function json(res, status, value) {
  if (res.headersSent) return res.destroy()
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' })
  res.end(body)
}

function forward(owned, body, res, signal) {
  const payload = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const r = request({ socketPath: owned.socket, path: '/v1/chat/completions', method: 'POST', agent: false, signal,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } }, upstream => {
      res.writeHead(upstream.statusCode, { 'content-type': upstream.headers['content-type'] ?? 'application/json', 'cache-control': 'no-store' })
      upstream.pipe(res)
      upstream.once('error', reject)
      res.once('close', resolve)
    })
    r.once('error', error => reject(signal.aborted ? new Refusal(499, 'CANCELLED') : error))
    r.end(payload)
  })
}

export function createGateway(input, env) {
  const config = readConfig(input)
  const expected = Buffer.from(config.keySha256, 'hex')
  const models = Object.entries(config.models).map(([role, options]) => createModel(role, options, { ...env,
    makeRoom: () => Promise.all(models.filter(m => m.role !== role).map(m => m.rest())) }))
  const named = (name, roles) => {
    const model = models.find(m => m.options.name === name && roles.includes(m.role))
    if (!model) throw new Refusal(404, 'MODEL_NOT_FOUND')
    return model
  }
  async function handle(req, res, signal) {
    const key = /^Bearer (\S{1,512})$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
    if (!timingSafeEqual(createHash('sha256').update(key).digest(), expected)) throw new Refusal(401, 'KEY_REJECTED')
    const route = req.method + ' ' + new URL(req.url, 'http://host').pathname
    if (route === 'GET /v1/dam/status')
      return json(res, 200, { service: 'dam-inference', protocol: PROTOCOL, models: models.map(m => m.status()) })
    if (route === 'GET /v1/models')
      return json(res, 200, { object: 'list', data: models.map(m => ({ id: m.options.name, object: 'model', owned_by: 'dam-host',
        input_modalities: m.status().inputModalities })) })
    const same = model => {
      const wanted = req.headers['x-dam-model']
      if (wanted && wanted !== model.options.fingerprint) throw new Refusal(409, 'MODEL_CHANGED')
      return model
    }
    if (route === 'POST /v1/chat/completions') {
      const body = await readBody(req)
      const model = same(named(body.model, ['analysis', 'assistant']))
      return model.use(signal, owned => forward(owned, { ...model.options.defaults, ...body }, res, signal))
    }
    if (route === 'POST /v1/embeddings') {
      const body = await readBody(req)
      const items = body.input
      if (!Array.isArray(items) || !items.length || items.length > 8 || items.some(i => !i || typeof i !== 'object' ||
          !['query', 'document', 'image'].includes(i.type) || typeof i.value !== 'string' || !i.value))
        throw new Refusal(400, 'REQUEST_INVALID')
      const model = same(named(body.model, ['embeddings']))
      const vectors = await model.use(signal, owned => owned.worker ? owned.worker.embed(items) : embedOverHttp(owned.socket, items, signal))
      return json(res, 200, { object: 'list', model: body.model, fingerprint: model.options.fingerprint,
        data: vectors.map((embedding, index) => ({ object: 'embedding', index, embedding })) })
    }
    throw new Refusal(404, 'ROUTE_NOT_FOUND')
  }
  const server = createServer((req, res) => {
    const stop = new AbortController()
    res.once('close', () => { if (!res.writableFinished) stop.abort() })
    handle(req, res, stop.signal).catch(error => {
      const refusal = error instanceof Refusal ? error : new Refusal(502, 'MODEL_FAILED')
      if (!res.destroyed) json(res, refusal.status, { error: { code: refusal.message, message: refusal.message } })
    })
  })
  return {
    server, models,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(config.port, config.listen, () => resolve(server.address()))
    }),
    async close() {
      const closed = new Promise(resolve => server.close(resolve))
      server.closeAllConnections()
      await Promise.all(models.map(m => m.close()))
      await closed
    },
  }
}
