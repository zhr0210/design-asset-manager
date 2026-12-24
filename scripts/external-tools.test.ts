import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'
import { createLibraryTools } from '../src/main/library-tools/library-tools'
import { createExternalTools } from '../src/main/external-tools/external-tools'
import type { ToolScope } from '../src/shared/contracts/external-tools.contract'

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-tools-')))
const sources = path.join(root, 'sources'); await fs.mkdir(sources)
for (const [name, background] of [['蓝色海报', '#2255cc'], ['红色封面', '#cc3322']] as const)
  await fs.writeFile(path.join(sources, name + '.png'), await sharp({ create: { width: 1600, height: 1200, channels: 3, background } }).png().toBuffer())
const host = createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
  selectLibraryDirectory: async () => ({ kind: 'selected', directory: path.join(root, 'library') }),
  selectLocalFiles: async () => ({ kind: 'selected', files: ['蓝色海报', '红色封面'].map(name => ({ filePath: path.join(sources, name + '.png') })) })
}))
const created = await host.prepareCreate(); if (created.kind !== 'planned') throw Error('fixture')
await host.confirmCreate(created.plan.receipt)
const intake = await host.prepareAddAssets(); if (intake.kind !== 'planned') throw Error('fixture')
await host.dispatchAddAssets(intake.plan.receipt)
const blue = (await host.listAssets()).find(asset => asset.title === '蓝色海报')!
await host.updateAssetCaption(blue.id, '原来的描述')
const session = async () => { const { sessionToken, revision, requiresUpgrade } = await host.readOrganization(at()); return { ...at(), sessionToken, expectedRevision: revision, allowUpgrade: requiresUpgrade } }
const at = () => { const { identity, generation } = host.inspect(); return { libraryIdentity: identity!, generation: generation! } }
await host.writeOrganization({ ...await session(), command: { kind: 'create', name: '品牌参考', folderKind: 'assets', parentId: null } })

const database = new Database(path.join(root, 'app.sqlite'))
const events = { changed: 0, applied: 0 }
const open = (ports: number[]) => createExternalTools({ database, host, library: createLibraryTools(host), version: '1.0.0', ports, changed: () => events.changed++, applied: () => events.applied++ })
const service = open([0])
let sequence = 0
const post = (address: string, key: string, body: unknown, headers: Record<string, string> = {}) => fetch(address, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + key, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body)
})
const rpc = async (address: string, key: string, method: string, params?: unknown) => (await post(address, key, { jsonrpc: '2.0', id: ++sequence, method, params })).json()
const connect = async (scopes: ToolScope[], name = '测试工具') => {
  const { key, tools } = await service.grant({ name, scopes })
  const call = async (tool: string, args: unknown = {}) => {
    const { result, error } = await rpc(tools.address!, key, 'tools/call', { name: tool, arguments: args })
    return { error, failed: result?.isError as boolean | undefined, content: result?.content, value: result?.structuredContent }
  }
  return { key, address: tools.address!, call, id: tools.grants.at(-1)!.id }
}

await test('nothing listens until the user turns it on, and a key is stored only as a digest', async () => {
  assert.deepEqual(await service.read(), { enabled: false, address: null, error: null, grants: [], proposals: [] })
  const on = await service.enable(true)
  assert.match(on.address!, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
  const { key } = await connect(['search'])
  const bytes = await fs.readFile(path.join(root, 'app.sqlite'))
  assert.ok(!bytes.includes(key) && !JSON.stringify(await service.read()).includes(key))
  await assert.rejects(service.grant({ name: '', scopes: ['search'] }))
  await assert.rejects(service.grant({ name: 'x', scopes: ['write'] }))
})

await test('the handshake follows the protocol and refuses anything a web page could send', async () => {
  const { address, key } = await connect(['search'])
  const hello = await rpc(address, key, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
  assert.equal(hello.result.protocolVersion, '2025-06-18')
  assert.equal((await rpc(address, key, 'initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25')
  assert.equal((await post(address, key, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202)
  assert.deepEqual((await rpc(address, key, 'ping')).result, {})
  assert.equal((await rpc(address, key, 'resources/list')).error.code, -32601)
  assert.equal((await post(address, 'dam_' + 'x'.repeat(43), { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401)
  assert.equal((await post(address, key, { jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://example.com' })).status, 403)
  assert.equal((await post(address, key, '{')).status, 400)
  assert.equal((await post(address, key, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'MCP-Protocol-Version': '1999-01-01' })).status, 400)
  assert.equal((await post(address, key, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: 'x'.repeat(300_000) }))).status, 413)
  assert.equal((await fetch(address, { headers: { Authorization: 'Bearer ' + key } })).status, 405)
  const rebound = await new Promise<number>(resolve => http.get(address, { headers: { Host: 'evil.example', Authorization: 'Bearer ' + key } }, r => { r.resume(); resolve(r.statusCode!) }))
  assert.equal(rebound, 403)
})

await test('a grant sees only its own tools, and never paths, file names or original files', async () => {
  const reader = await connect(['search'])
  const names = async (c: typeof reader) => (await rpc(c.address, c.key, 'tools/list')).result.tools.map((tool: { name: string }) => tool.name)
  assert.deepEqual(await names(reader), ['search_assets', 'get_asset', 'library_overview'])
  assert.equal((await reader.call('get_preview', { id: blue.id })).error.code, -32602)
  assert.equal((await reader.call('propose_changes', { id: blue.id, reason: 'x' })).error.code, -32602)
  assert.equal((await reader.call('constructor')).error.code, -32602)
  const found = await reader.call('search_assets', { query: '蓝色海报' })
  assert.equal(found.value.assets[0].id, blue.id)
  assert.ok(!JSON.stringify(found).includes(root) && !JSON.stringify(found).includes('.png'))
  assert.equal((await reader.call('get_asset', { id: blue.id })).value.description, '原来的描述')
  assert.equal((await reader.call('library_overview')).value.assets, 2)
  for (const wrong of [{ path: '/etc' }, { color: 'blue' }, { limit: 1.5 }, { query: 5 }, { tags: 'a' }]) assert.equal((await reader.call('search_assets', wrong)).failed, true)
  assert.equal((await reader.call('get_asset', { id: 'asset:none' })).failed, true)
  const viewer = await connect(['preview'])
  assert.deepEqual(await names(viewer), ['get_preview'])
  const [picture] = (await viewer.call('get_preview', { id: blue.id })).content
  const { width, height, format } = await sharp(Buffer.from(picture.data, 'base64')).metadata()
  assert.deepEqual([picture.type, format, Math.max(width!, height!) <= 1024], ['image', 'jpeg', true])
})

await test('a proposal changes nothing until accepted, and only the kept parts are saved', async () => {
  const agent = await connect(['search', 'propose'], '排版助手')
  const before = JSON.stringify(await host.readAssetContext([blue.id]))
  const args = { id: blue.id, add_tags: ['海报', '蓝色', '海报'], description: '新的描述', folder: '品牌参考', reason: '便于按品牌查找' }
  const { value } = await agent.call('propose_changes', args)
  assert.equal(value.state, 'pending')
  assert.equal((await agent.call('propose_changes', args)).value.proposal, value.proposal, 'repeating a proposal does not pile up')
  assert.equal(JSON.stringify(await host.readAssetContext([blue.id])), before)
  const [shown] = (await service.read()).proposals
  assert.deepEqual([shown.tool, shown.current.description, shown.changes.addTags, shown.changes.folder?.name], ['排版助手', '原来的描述', ['海报', '蓝色'], '品牌参考'])

  const keep = { id: shown.id, accept: true, addTags: ['海报', '没有提议过'], description: true, folder: true }
  await host.updateAssetCaption(blue.id, '我刚改的描述')
  await assert.rejects(service.decide({ ...keep, seenDescription: shown.current.description }), /刚刚在别处改过/)
  assert.equal((await host.readAssetContext([blue.id])).assets[0].aiCaption, '我刚改的描述')
  await service.decide({ ...keep, seenDescription: '我刚改的描述' })
  const [after] = (await host.readAssetContext([blue.id])).assets
  assert.deepEqual([after.aiCaption, [...after.tags]], ['新的描述', ['海报']])
  assert.deepEqual((await host.readOrganization(at())).folders[0].assetIds, [blue.id])
  assert.ok(events.applied >= 1)
  assert.equal((await agent.call('get_proposal', { proposal: value.proposal })).value.state, 'applied')
  await assert.rejects(service.decide({ ...keep, seenDescription: '新的描述' }), /已经处理过/)

  const again = await agent.call('propose_changes', { id: blue.id, add_tags: ['蓝色'], reason: '颜色' })
  await service.decide({ id: again.value.proposal, accept: false, addTags: [], description: false, folder: false, seenDescription: '' })
  assert.equal((await agent.call('get_proposal', { proposal: again.value.proposal })).value.state, 'declined')
  const other = await connect(['propose'])
  assert.equal((await other.call('get_proposal', { proposal: value.proposal })).failed, true, 'proposals of another tool stay private')
  assert.equal((await agent.call('propose_changes', { id: blue.id, add_tags: ['海报'], reason: '已有' })).failed, true)
  assert.equal((await agent.call('propose_changes', { id: blue.id, folder: '没有这个', reason: 'x' })).failed, true)
  assert.equal((await agent.call('propose_changes', { id: blue.id, add_tags: ['a\u202eb'], reason: 'x' })).failed, true)
})

await test('removing a tool ends its access and withdraws what it was waiting for', async () => {
  const agent = await connect(['propose'])
  await agent.call('propose_changes', { id: blue.id, add_tags: ['临时'], reason: '试试' })
  assert.equal((await service.read()).proposals.length, 1)
  const after = await service.revoke(agent.id)
  assert.equal(after.proposals.length, 0)
  assert.equal((await post(agent.address, agent.key, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401)
})

await test('a folder that is gone stops the decision before anything is written', async () => {
  const agent = await connect(['propose'])
  const folder = (await host.readOrganization(at())).folders.find(entry => entry.name === '品牌参考')!
  await host.writeOrganization({ ...await session(), command: { kind: 'create', name: '临时夹', folderKind: 'assets', parentId: null } })
  const { value } = await agent.call('propose_changes', { id: blue.id, add_tags: ['只差一步'], description: '另一段描述', folder: '临时夹', reason: 'x' })
  const shown = (await service.read()).proposals.find(entry => entry.id === value.proposal)!
  const gone = (await host.readOrganization(at())).folders.find(entry => entry.name === '临时夹')!
  await host.writeOrganization({ ...await session(), command: { kind: 'delete', folderId: gone.id } as any })
  const all = { id: value.proposal, accept: true, addTags: ['只差一步'], description: true, folder: true, seenDescription: shown.current.description }
  await assert.rejects(service.decide(all), /文件夹已不存在/)
  const [untouched] = (await host.readAssetContext([blue.id])).assets
  assert.ok(!untouched.tags.includes('只差一步') && untouched.aiCaption !== '另一段描述')
  await service.decide({ ...all, folder: false })
  assert.equal((await host.readAssetContext([blue.id])).assets[0].aiCaption, '另一段描述')
  assert.ok(folder)
})

await test('a request still arriving when its tool is removed changes nothing', async () => {
  const agent = await connect(['propose'])
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'propose_changes', arguments: { id: blue.id, add_tags: ['迟到'], reason: 'x' } } })
  const url = new URL(agent.address)
  const answer = new Promise<number>((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: url.port, path: '/mcp', method: 'POST', headers: { Authorization: 'Bearer ' + agent.key, 'Content-Length': Buffer.byteLength(body) } }, response => { response.resume(); resolve(response.statusCode!) })
    request.on('error', reject)
    request.write(body.slice(0, 10))
    setTimeout(() => void service.revoke(agent.id).then(() => request.end(body.slice(10))), 100)
  })
  assert.equal(await answer, 401)
  assert.equal((await service.read()).proposals.length, 0)
})

await test('the address survives a restart, a taken port is explained, and turning it off stops listening', async () => {
  const { address } = await service.read()
  await service.close()
  const blocker = http.createServer().listen(Number(new URL(address!).port), '127.0.0.1')
  await new Promise(resolve => blocker.once('listening', resolve))
  const next = open([0])
  await next.resume()
  assert.match((await next.read()).error!, /被其他程序占用/)
  await new Promise(resolve => blocker.close(resolve))
  assert.equal((await next.enable(true)).address, address)
  assert.deepEqual([(await next.enable(false)).address, (await next.read()).enabled], [null, false])
  await assert.rejects(fetch(address!))
  await next.close()
})

await host.close(); database.close()
await fs.rm(root, { recursive: true, force: true })
