import { request } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'

function tool(name: string, description: string, properties: object) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
    },
  }
}
export const functionsFor = (images: number) => {
  const ordinal = { type: 'integer', minimum: 1, maximum: Math.max(2, images) }
  return [
  tool('read', '读取所选图号', { index: ordinal }),
  tool('compare', '按指定图号顺序比较', { index: ordinal, other: ordinal }),
  tool('locate', '定位所选图号', { index: ordinal }),
  tool('draft', '为所选图号生成推演草稿', {
    index: ordinal,
    field: { type: 'string', enum: ['idea', 'prompt'] },
    text: { type: 'string' },
  }),
  ]
}
export const functions = functionsFor(2)

export interface ChatResult {
  text: string
  tools: { kind: string; [key: string]: unknown }[]
  calls: { id: string; name: string; args: string }[]
  firstMs: number | null
  totalMs: number
  chunks: number
  /** The answer reached its length limit, so the text stops early. */
  truncated?: boolean
}

/** Enough for two drafts for each of eight pictures, or one lookup for each. */
const callLimit = 16

export async function collectChat(
  stream: AsyncIterable<Uint8Array>,
  model: string,
  start: number,
  signal: AbortSignal,
  deltaText?: (text: string) => Promise<void>,
  allowed: readonly string[] = functions.map(f => f.function.name),
): Promise<ChatResult> {
  const decoder = new TextDecoder('utf8', { fatal: true })
  let size = 0,
    pending = '',
    text = '',
    firstMs: number | null = null,
    chunks = 0,
    finished = false,
    truncated = false,
    done = false
  const calls = new Map<number, { id: string; name: string; args: string }>()
  function invalid(): never {
    throw Error('ASSISTANT_INCOMPLETE_STREAM')
  }
  async function event(line: string) {
    signal.throwIfAborted()
    if (!line || line.startsWith(':')) return
    if (!line.startsWith('data:') || done) invalid()
    const data = line.slice(5).trim()
    if (data === '[DONE]') {
      if (!finished) invalid()
      done = true
      return
    }
    const packet = JSON.parse(data)
    if (finished || packet.model !== model || packet.error || packet.choices?.length !== 1) invalid()
    const { index, delta, finish_reason: finish } = packet.choices[0]
    if (index !== 0 || !delta || delta.refusal) invalid()
    if (delta.content != null) {
      if (typeof delta.content !== 'string') invalid()
      if (delta.content) {
        text += delta.content
        await deltaText?.(delta.content)
        chunks++
        if (firstMs === null && text.trim()) firstMs = performance.now() - start
      }
    }
    if (delta.tool_calls != null) {
      if (!Array.isArray(delta.tool_calls)) invalid()
      for (const c of delta.tool_calls) {
        if (
          !Number.isInteger(c.index) ||
          c.index < 0 ||
          c.index >= callLimit ||
          c.index > calls.size ||
          (c.type && c.type !== 'function')
        )
          invalid()
        const args = c.function?.arguments ?? '',
          name = c.function?.name ?? ''
        const tool = calls.get(c.index) ?? { id: typeof c.id === 'string' && c.id ? c.id : 'call-' + c.index, name: '', args: '' }
        if (typeof args !== 'string' || typeof name !== 'string' || (tool.name && name)) invalid()
        tool.name += name
        tool.args += args
        calls.set(c.index, tool)
      }
    }
    if (finish != null) {
      truncated = finish === 'length' && !calls.size && Boolean(text.trim())
      if (!truncated && finish !== (calls.size ? 'tool_calls' : 'stop')) invalid()
      finished = true
    }
  }
  for await (const bytes of stream) {
    signal.throwIfAborted()
    size += bytes.byteLength
    if (size > 512 * 1024) invalid()
    pending += decoder.decode(bytes, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop()!
    for (const line of lines) await event(line.trim())
  }
  signal.throwIfAborted()
  await event((pending + decoder.decode()).trim())
  if (!done) invalid()
  const tools = Array.from(calls.values(), ({ name, args }) => {
    if (!allowed.includes(name)) invalid()
    const value = JSON.parse(args)
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.hasOwn(value, 'kind')) invalid()
    return { kind: name, ...value }
  })
  return { text, tools, calls: [...calls.values()], firstMs, totalMs: performance.now() - start, chunks, ...(truncated ? { truncated } : {}) }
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
    async send(body: object, signal: AbortSignal, deltaText?: (text: string) => Promise<void>, allowed?: readonly string[]) {
      const local = AbortSignal.any([stop, signal, AbortSignal.timeout(180000)])
      const start = performance.now()
      const stream = await get('/v1/chat/completions', local, JSON.stringify(body))
      return collectChat(stream, model, start, local, deltaText, allowed)
    },
  }
}
