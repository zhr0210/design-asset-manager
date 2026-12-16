import test from 'node:test'
import assert from 'node:assert/strict'
import { Host } from './host.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { serve } from './mcp.ts'
test('MCP discovery, preview resource, analysis and proposal use the same revocable grant', async (t) => {
  const host = await Host.open({ infer: async () => '柔光' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const agent = new Client({ name: 'harness', version: '1' })
  const server = await serve(host.connect('agent', ['search', 'preview', 'propose', 'analyze', 'receipt']), b)
  t.after(async () => {
    await agent.close()
    await server.close()
    host.close()
  })
  await agent.connect(a)
  const tools = async () => (await agent.listTools()).tools.map((t) => t.name)
  assert.deepEqual(await tools(), ['search', 'start', 'status', 'cancel', 'propose', 'receipt'])
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await agent.callTool({ name, arguments: args })
    assert.ok(!res.isError)
    return JSON.parse((res.content as { text: string }[])[0].text)
  }
  const {
    items: [{ ref }],
  } = await call('search', { query: 'mist' })
  const uri = 'dam://preview/' + ref
  assert.equal((await agent.readResource({ uri })).contents[0].mimeType, 'image/png')
  const job = await call('start', { refs: [ref], question: '光线', consent: true })
  const { output } = await call('status', { id: job })
  const id = await call('propose', { ref, prompt: output })
  assert.equal((await call('receipt', { id })).state, 'pending')
  assert.equal(host.review(id, true).state, 'committed')
  host.switchLibrary('second')
  assert.deepEqual(await tools(), [])
  await assert.rejects(agent.readResource({ uri }))
  assert.ok((await agent.callTool({ name: 'search', arguments: { query: '' } })).isError)
})

import { corpus } from './corpus.ts'
test('temporary intake and derived copies require review, retain provenance and leave originals intact', async (t) => {
  const host = await Host.open({ infer: async (images) => images[0].name })
  t.after(() => host.close())
  const c = host.connect('connector', ['search', 'preview', 'stage', 'analyze', 'details'])
  const original = (await c.search({ query: 'mist' })).items[0]
  const { sha } = await c.preview(original.ref)
  const { png } = (await corpus())[0]
  const temp = await c.stage(png, { source: 'https://example.org/sample' })
  const job = c.start([temp], '识别', true)
  c.cancel(job)
  assert.equal((await c.search({ query: '' })).total, 6)
  const id = c.offer(temp)
  assert.equal(host.review(id, true).state, 'committed')
  const imported = (await c.search({ query: '采集' })).items[0]
  assert.equal(imported.source, 'https://example.org/sample')
  const derived = await c.stage(png, { parent: original.ref })
  host.review(c.offer(derived), true)
  assert.equal((await c.search({ query: '派生' })).items[0].source, sha)
  assert.equal((await c.preview(original.ref)).sha, sha)
})

test('MCP reconnect issues a fresh scope and stale plugin and task proposals cannot outlive revocation', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const before = host.connect('external', ['search', 'propose', 'preview'])
  const ref = (await before.search({ query: 'mist' })).items[0].ref
  const pending = before.propose(ref, '过时')
  host.revoke('external')
  assert.throws(() => host.review(pending, true), /EXPIRED/)
  const [a, b] = InMemoryTransport.createLinkedPair()
  const agent = new Client({ name: 'reader', version: '1' })
  const server = await serve(host.connect('external', ['preview']), b)
  t.after(async () => {
    await agent.close()
    await server.close()
  })
  await agent.connect(a)
  assert.deepEqual((await agent.listTools()).tools, [])
  await assert.rejects(agent.readResource({ uri: 'dam://preview/' + ref }))
  assert.ok((await agent.callTool({ name: 'propose', arguments: { ref, prompt: 'unexpected' } })).isError)
})
