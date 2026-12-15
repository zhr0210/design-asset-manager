import assert from 'node:assert/strict'
import { createWorkspaceClient } from '../src/shared/client/workspace-client'

const commands: string[] = []
let failNextSnapshot = false
let stream: { handlers: Map<string, Function>; onmessage?: Function; onerror?: Function; close(): void }

class FakeEventSource {
  handlers = new Map<string, Function>()
  onmessage?: Function
  onerror?: Function
  constructor() {
    stream = this
  }
  addEventListener(name: string, handler: Function) {
    this.handlers.set(name, handler)
  }
  close() {}
}

;(globalThis as any).window = { addEventListener() {} }
;(globalThis as any).EventSource = FakeEventSource
;(globalThis as any).fetch = async (url: string, options?: { body?: string }) => {
  if (url === '/api/session-info') return new Response(JSON.stringify({ csrf: 'test', clientId: 'test' }))
  const command = JSON.parse(options!.body!).command as string
  commands.push(command)
  if (failNextSnapshot && command === 'ai-connection:active-logins') {
    return new Response(JSON.stringify({ value: { ok: false } }))
  }
  return new Response(JSON.stringify({ value: { success: true } }))
}

const flushMicrotasks = async () => {
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
}

const { createBrowserTransport } = await import('../src/renderer/browser-transport')
const transport = await createBrowserTransport()

// 1. Real initial connect reconciles and admits writes
stream.handlers.get('connected')!()
await flushMicrotasks()
assert.equal(transport.connectionState!().connected, true)
assert.equal(transport.connectionState!().reconciling, false)
commands.length = 0

// 2. Real Host freeze event is 'workspace:flush' { id, freeze: true }
// Reconnect during freeze must NOT issue /api/command or admit writes until 'workspace:transition-state' { frozen: false }
stream.onmessage!({ data: JSON.stringify({ name: 'workspace:flush', payload: { id: 'flush:1', freeze: true } }) })
stream.handlers.get('connected')!()
await flushMicrotasks()
assert.equal(commands.length, 0, 'must not issue snapshot commands while frozen by workspace:flush')
assert.equal(transport.connectionState!().connected, false)
assert.equal(transport.connectionState!().reconciling, true)
await assert.rejects(transport.invoke('settings:save', { concurrency: 2 }), /尚未校准/)
assert.equal(commands.length, 0, 'writes must remain blocked while frozen')

// Unfreeze arrives via 'workspace:transition-state' { frozen: false } -> deferred reconcile runs once
stream.onmessage!({ data: JSON.stringify({ name: 'workspace:transition-state', payload: { frozen: false } }) })
await flushMicrotasks()
assert.equal(transport.connectionState!().connected, true)
assert.equal(transport.connectionState!().reconciling, false)
assert.ok(commands.includes('library:inspect'))
assert.ok(commands.includes('ai-connection:active-logins'))
await transport.invoke('settings:save', { concurrency: 2 })
assert.equal(commands.filter(c => c === 'settings:save').length, 1)

// 3. Disconnect during freeze (misses 'workspace:transition-state' { frozen: false }) must NOT stay stuck on reconnect
commands.length = 0
stream.onmessage!({ data: JSON.stringify({ name: 'workspace:flush', payload: { id: 'flush:2', freeze: true } }) })
stream.onerror!()
assert.equal(transport.connectionState!().connected, false)
assert.equal(transport.connectionState!().reconciling, false)
stream.handlers.get('connected')!()
await flushMicrotasks()
assert.equal(transport.connectionState!().connected, true, 'reconnect after missed unfreeze must not stay stuck')
assert.ok(commands.includes('library:inspect'))

// 4. Non-freeze snapshot failure stays blocked and never retries or replays writes
commands.length = 0
failNextSnapshot = true
stream.handlers.get('connected')!()
await flushMicrotasks()
assert.equal(transport.connectionState!().connected, false)
assert.equal(transport.connectionState!().reconciling, false)
await assert.rejects(transport.invoke('settings:save', { concurrency: 2 }), /尚未校准/)
assert.equal(commands.includes('settings:save'), false)

// 5. WorkspaceClient multiplexes workspace:connection to a single underlying transport listener
let onCalls = 0
let offCalls = 0
const activeHandlers = new Set<Function>()
const fakeTransport = {
  invoke: async () => null,
  on(channel: string, listener: Function) {
    if (channel === 'workspace:connection') {
      onCalls++
      activeHandlers.add(listener)
    }
  },
  removeListener(channel: string, listener: Function) {
    if (channel === 'workspace:connection') {
      offCalls++
      activeHandlers.delete(listener)
    }
  },
}
const client = createWorkspaceClient(fakeTransport as any)
const seen: boolean[] = []
const unsubs = Array.from({ length: 12 }, () => client.onConnectionChanged(s => seen.push(s.connected)))
assert.equal(onCalls, 1, 'must attach only one transport listener regardless of subscriber count')
assert.equal(activeHandlers.size, 1)
for (const h of activeHandlers) h(undefined, { connected: false, reconciling: false })
assert.equal(seen.length, 12)
for (const stop of unsubs) stop()
assert.equal(offCalls, 1, 'must detach the single transport listener when all subscribers leave')
assert.equal(activeHandlers.size, 0)

console.log('PASS browser-transport freeze/reconnect and workspace:connection listener multiplexing')
