import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ToolGrant } from '../../shared/contracts/external-tools.contract'
import type { Tools } from './tools'

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const BODY_LIMIT = 256 * 1024
const AT_ONCE = 8

/**
 * MCP over Streamable HTTP, answered with plain JSON and without sessions.
 * It listens on this computer only and refuses every request a web page could send.
 */
export async function serveMcp(input: { port: number; version: string; authenticate(key: string): ToolGrant | null; tools: Tools }) {
  let running = 0
  const server = http.createServer((request, response) => {
    const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
      if (response.headersSent) return
      response.writeHead(status, { 'Cache-Control': 'no-store', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers })
      response.end(body === undefined ? undefined : JSON.stringify(body))
    }
    void handle(request, send).catch(() => send(500, { error: 'internal' }))
  })
  server.requestTimeout = 30_000
  server.headersTimeout = 10_000

  async function handle(request: http.IncomingMessage, send: (status: number, body?: unknown, headers?: Record<string, string>) => void) {
    const { port } = server.address() as AddressInfo
    // A page that rebinds its own name to this address still sends that name, or an Origin.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host ?? '') || request.headers.origin !== undefined) return send(403, { error: 'forbidden' })
    if (request.url !== '/mcp') return send(404, { error: 'not found' })
    const key = /^Bearer (dam_[A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
    const grant = key ? input.authenticate(key) : null
    if (!grant) return send(401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' })
    if (request.method !== 'POST') return send(405, { error: 'method not allowed' }, { Allow: 'POST' })
    const asked = request.headers['mcp-protocol-version']
    if (asked !== undefined && !VERSIONS.includes(String(asked))) return send(400, { error: 'unsupported protocol version' })
    if (running >= AT_ONCE) return send(429, { error: 'busy' }, { 'Retry-After': '1' })
    running++
    try {
      const body = await readBody(request)
      if (body === null) return send(413, { error: 'too large' }, { Connection: 'close' })
      // The key may have been removed while the body was still arriving.
      if (!input.authenticate(key!)) return send(401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' })
      let message: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: any }
      try { message = JSON.parse(body) } catch { return send(400, failure(null, -32700, 'Parse error')) }
      if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0') return send(400, failure(null, -32600, 'Invalid request'))
      if (message.id === undefined || typeof message.method !== 'string') return send(202)
      if (typeof message.id !== 'string' && typeof message.id !== 'number') return send(400, failure(null, -32600, 'Invalid request'))
      send(200, await reply(grant, message.id, message.method, message.params))
    } finally { running-- }
  }

  async function reply(grant: ToolGrant, id: string | number, method: string, params: any) {
    const result = (value: unknown) => ({ jsonrpc: '2.0', id, result: value })
    if (method === 'initialize') return result({
      protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0],
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'design-asset-manager', title: 'DAM', version: input.version },
      instructions: 'Search the user\'s local design library. Cite assets by title. Changes are proposals that the user reviews in DAM.'
    })
    if (method === 'ping') return result({})
    if (method === 'tools/list') return result({ tools: input.tools.list(grant) })
    if (method === 'tools/call') {
      const value = await input.tools.call(grant, params?.name, params?.arguments)
      return value ? result(value) : failure(id, -32602, 'Unknown tool')
    }
    return failure(id, -32601, 'Method not found')
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(input.port, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
  }
}

const failure = (id: string | number | null, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } })

async function readBody(request: http.IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > BODY_LIMIT) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
