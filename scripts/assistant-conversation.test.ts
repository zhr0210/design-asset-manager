import assert from 'node:assert/strict'
import { test } from 'node:test'
import { converse } from '../src/main/assistant/conversation'
import { createAssistantLibrary } from '../src/main/assistant/assistant-library'
import { createLibraryTools, type LibraryAsset, type LibraryQuery, type LibraryTools } from '../src/main/library-tools/library-tools'
import { collectChat, type ChatResult } from '../src/main/assistant/splash-protocol'
import { assistantFixture, owner, request, scope, waitFor } from './test-support/assistant'

const asset = (id: string, title: string): LibraryAsset => ({ id, revision: 'rev:1', title, type: 'png', width: 10, height: 20,
  addedAt: '2026-12-01T00:00:00Z', source: '本地', tags: ['海'], suggestedTags: ['蓝色'], description: '平静的海面', textInImage: '你好' })
const answer = (text: string, calls: [string, object][] = []): ChatResult => ({ text, firstMs: 0, totalMs: 0, chunks: 1,
  tools: calls.map(([kind, args]) => ({ kind, ...args })), calls: calls.map(([name, args], i) => ({ id: 'c' + i, name, args: JSON.stringify(args) })) })
const signal = new AbortController().signal

await test('a question can be answered from the library in several lookups, with earlier turns as context', async () => {
  const bodies: any[] = []
  const replies = [answer('我找一下。', [['search_assets', { query: '海' }]]), answer('', [['get_asset', { asset: 'A1' }]]), answer('推荐 A1。')]
  const lookups: string[] = [], said: string[] = []
  const drafts = await converse('m', { question: '找海', images: [], history: [{ question: '你好', answer: '在的' }] }, {
    signal, delta: async text => { said.push(text) }, library: async (name, args) => { lookups.push(name + JSON.stringify(args)); return '结果' + lookups.length },
  }, true, async body => { bodies.push(structuredClone(body)); return replies.shift()! })
  assert.deepEqual(drafts, [])
  assert.deepEqual(lookups, ['search_assets{"query":"海"}', 'get_asset{"asset":"A1"}'])
  assert.deepEqual(bodies[0].messages.map((m: any) => m.role), ['system', 'user', 'assistant', 'user'])
  assert.deepEqual(bodies[2].messages.slice(-4).map((m: any) => [m.role, m.content]), [['assistant', '我找一下。'], ['tool', '结果1'], ['assistant', ''], ['tool', '结果2']])
  assert.deepEqual(bodies[0].tools.map((t: any) => t.function.name), ['search_assets', 'get_asset', 'library_overview'])
  assert.deepEqual(said, ['\n\n'])
})
await test('an answer that names assets no lookup returned is taken back once and never passes unmarked', async () => {
  const bodies: any[] = []
  let shown = ''
  const known = new Set(['A1'])
  const run = (replies: ChatResult[]) => converse('m', { question: '深色界面', images: [],
    history: [{ question: '海报', answer: '有 A1。', lookups: [{ name: 'search_assets', args: { query: '海报' } }] }] }, {
    signal, delta: async text => { shown += text }, retract: async () => { shown = '' }, known: ref => known.has(ref),
    library: async () => { known.add('A2'); return '编号 A2' },
  }, true, async body => { bodies.push(structuredClone(body)); const next = replies.shift()!; shown += next.text; return next })
  await run([answer('A6：播放器，A7：仪表盘'), answer('', [['search_assets', { query: '深色界面' }]]), answer('找到 A2。')])
  assert.equal(shown, '找到 A2。')
  assert.deepEqual(bodies[0].messages.slice(1, 5).map((m: any) => [m.role, m.tool_calls?.[0].function.name]),
    [['user', undefined], ['assistant', 'search_assets'], ['tool', undefined], ['assistant', undefined]])
  assert.match(bodies[1].messages.at(-1).content, /A6、A7 不是查到的素材编号/)
  shown = ''
  await run([answer('A6、A7 都是深色。'), answer('A6、A7 都是深色。')])
  assert.match(shown, /（A6、A7 不是查到的素材，请忽略。）$/)
  shown = ''
  await run([answer('A4 纸为 210 × 297 毫米。'), answer('国际标准 A4 纸为 210 × 297 毫米。')])
  assert.equal(shown, '国际标准 A4 纸为 210 × 297 毫米。')
})
await test('lookups end after a fixed number of rounds, and without library access no lookup is offered', async () => {
  const bodies: any[] = []
  await converse('m', { question: 'q', images: [] }, { signal, delta: async () => {}, library: async () => '没有' }, true, async (body, allowed) => {
    bodies.push(body)
    return allowed.length ? answer('', [['search_assets', { query: 'x' }]]) : answer('没有找到。')
  })
  assert.equal(bodies.length, 5)
  assert.equal(bodies.at(-1).tool_choice, 'none')
  const plain: any[] = []
  const drafts = await converse('m', { question: 'q', images: [Buffer.from('jpeg')] }, { signal, delta: async () => {} }, true, async body => {
    plain.push(body); return plain.length === 1 ? answer('', [['draft', { index: 1, field: 'idea', text: '草稿' }]]) : answer('写好了') })
  assert.deepEqual(plain[0].tools.map((t: any) => t.function.name), ['draft'])
  assert.deepEqual(drafts, [{ kind: 'draft', index: 1, field: 'idea', text: '草稿' }])
})
await test('library answers name assets by short numbers that stay the same, and never by id, path or file name', async () => {
  const asked: LibraryQuery[] = []
  const library = createAssistantLibrary({
    search: async (input: LibraryQuery) => { asked.push(input); return { total: 2, assets: [asset('id-one', '海'), asset('id-two', '山')], near: [asset('id-near', '湖')], note: '' } },
    read: async (ids: readonly string[]) => ids.map(id => asset(id, '海')),
  } as unknown as LibraryTools, 'assistant:x')
  const steps: string[] = [], matched: string[][] = [], step = (line: string, seen: string[]) => { steps.push(line); matched.push(seen) }
  const listed = await library.call('search_assets', { query: '海', tags: ['a', 3], color: '#112233', limit: 99, sql: 'x' }, [], step)
  assert.deepEqual(asked[0], { query: '海', limit: 12, tags: ['a'], color: '#112233' })
  assert.match(listed, /"编号":"A1".*\n.*"编号":"A2"/)
  assert.match(listed, /未达到匹配标准.*\n.*"编号":"A3"/)
  assert.doesNotMatch(listed, /id-one|id-two|id-near/)
  await library.call('get_asset', { asset: '图1' }, ['id-two'], step)
  assert.equal(library.resolve('A2'), 'id-two')
  assert.equal(library.resolve('A4'), undefined)
  assert.match(await library.call('get_asset', { asset: 'A9' }, [], step), /没有这个编号/)
  assert.match(await library.call('search_assets', { query: '海', color: 'red' }, [], step), /#RRGGBB/)
  assert.deepEqual(steps, ['查找“海”、标签 a、颜色 #112233，找到 2 项', '查看图 1《海》'])
  assert.deepEqual(matched[0], ['id-one', 'id-two'], 'a merely close picture is not offered as an answer')
})
await test('a search without a clear match falls back to the closest pictures and says so', async () => {
  const row = { id: 'x', revision: 'r', title: 't', fileType: 'png', width: 1, height: 1, createdAt: '', sourceSiteName: '', tags: [], aiCaption: '' }
  const modes: string[] = []
  const tools = createLibraryTools({
    inspect: () => ({ state: 'ready', identity: 'lib', generation: 'gen' }),
    searchSemanticPage: async (input: any) => { modes.push(input.mode + ':' + Boolean(input.nearest)); return { mode: input.mode, total: input.nearest ? 1 : 0, matches: input.nearest ? [{ asset: row }] : [], notice: null } },
  } as any)
  const result = await tools.search({ query: '安静' }, 'o')
  assert.deepEqual(modes, ['hybrid:false', 'semantic:true'])
  assert.deepEqual([result.total, result.assets.length, result.near.length], [0, 0, 1])
  const closed = createLibraryTools({ inspect: () => ({ state: 'closed' }) } as any)
  await assert.rejects(closed.search({ query: 'x' }, 'o'), /LIBRARY_NOT_OPEN/)
})
await test('a conversation keeps its turns, lists named assets, attaches one of them and starts over on request', async () => {
  const library = {
    search: async () => ({ total: 2, assets: [asset('fixture-red', 'Red cover'), asset('fixture-blue', 'Blue poster')], near: [], note: '' }),
    read: async () => [], overview: async () => ({}), scope: () => scope, cancel() {},
  } as unknown as LibraryTools
  const f = await assistantFixture(undefined, library)
  f.authority.generate = async exec => {
    exec.loaded()
    if (exec.library) await exec.library('search_assets', { query: '蓝色' })
    await exec.delta('用 A2 最合适。')
    return []
  }
  const opened = await f.sessions.open(owner, { ...scope, append: false, targets: [] })
  assert.equal(opened.capability.library, true)
  await f.act(opened, { kind: 'send', question: '找蓝色' })
  await waitFor(() => f.read().phase === 'complete')
  assert.deepEqual(f.read().reply?.steps, ['查找“蓝色”，找到 2 项'])
  assert.deepEqual(f.read().reply?.found.map(({ ref, title }) => [ref, title]), [['A2', 'Blue poster']])
  assert.match(f.read().reply!.found[0].thumbnail, /^data:image\/jpeg/)
  await f.act(f.read(), { kind: 'show', ref: 'A2' })
  assert.deepEqual(f.navigations.at(-1)?.value.target, request.targets[1])
  await f.act(f.read(), { kind: 'attach', ref: 'A2' })
  assert.deepEqual(f.read().attachments.map(a => a.assetId), ['fixture-blue'])
  await assert.rejects(f.act(f.read(), { kind: 'show', ref: 'A7' }), /不在当前素材库/)
  await f.act(f.read(), { kind: 'send', question: '再看看' })
  await waitFor(() => f.read().phase === 'complete')
  assert.deepEqual(f.sent[1].history, [{ question: '找蓝色', answer: '用 A2 最合适。', lookups: [{ name: 'search_assets', args: { query: '蓝色' } }] }])
  assert.deepEqual(f.read().turns.map(turn => turn.question), ['找蓝色'])
  await f.act(f.read(), { kind: 'clear', replyId: f.read().reply!.id })
  assert.deepEqual([f.read().turns, f.read().reply, f.read().attachments], [[], null, []])
})

await test('a colour code is not an asset number', async () => {
  let shown = ''
  await converse('m', { question: '主色', images: [] }, { signal, delta: async text => { shown += text }, retract: async () => assert.fail('nothing to take back'),
    known: () => false, library: async () => '' }, true, async () => { shown += '#1A2B3C、#FFA500 和 #C8A951'; return answer('#1A2B3C、#FFA500 和 #C8A951') })
  assert.equal(shown, '#1A2B3C、#FFA500 和 #C8A951')
})
await test('several lookups in one turn and an answer cut at its length limit are both kept', async () => {
  const packet = (delta: object, finish: string | null = null) => Buffer.from('data: ' + JSON.stringify({ model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n')
  const collect = (...parts: Buffer[]) => collectChat((async function* () { yield* parts; yield Buffer.from('data: [DONE]\n\n') })(), 'm', 0, signal, undefined, ['get_asset'])
  const calls = Array.from({ length: 8 }, (_, index) => packet({ tool_calls: [{ index, function: { name: 'get_asset', arguments: JSON.stringify({ asset: 'A' + (index + 1) }) } }] }))
  assert.equal((await collect(...calls, packet({}, 'tool_calls'))).calls.length, 8)
  const cut = await collect(packet({ content: '很长的回答' }), packet({}, 'length'))
  assert.deepEqual([cut.text, cut.truncated], ['很长的回答', true])
  await assert.rejects(collect(calls[0], packet({}, 'length')), /INCOMPLETE/)
  let shown = ''
  await converse('m', { question: 'q', images: [] }, { signal, delta: async text => { shown += text } }, true, async () => cut)
  assert.match(shown, /到达长度上限/)
})
await test('stopping during a slow lookup ends at once, and clearing leaves its numbers behind', async () => {
  let finish = () => {}, cancelled = 0
  const library = {
    search: () => new Promise(resolve => { finish = () => resolve({ total: 1, assets: [asset('fixture-red', 'Red cover')], near: [], note: '' }) }),
    read: async () => [], overview: async () => ({}), scope: () => scope, cancel() { cancelled++ },
  } as unknown as LibraryTools
  const f = await assistantFixture({ timeoutMs: 5000, closeMs: 100 }, library)
  f.authority.generate = async exec => { exec.loaded(); await exec.delta('先找找。'); await exec.library!('search_assets', { query: '红' }); return [] }
  await f.sessions.open(owner, { ...scope, append: false, targets: [] })
  await f.act(f.read(), { kind: 'send', question: '找红色' })
  await waitFor(() => f.read().phase === 'streaming')
  await f.act(f.read(), { kind: 'stop', replyId: f.read().reply!.id })
  await waitFor(() => f.read().phase === 'stopped')
  assert.equal(f.read().reply!.text, '先找找。')
  assert.equal(cancelled, 1)
  await f.act(f.read(), { kind: 'clear', replyId: f.read().reply!.id })
  finish()
  await new Promise(resolve => setTimeout(resolve, 20))
  await assert.rejects(f.act(f.read(), { kind: 'show', ref: 'A1' }), /不在当前素材库/)
})
await test('a conversation opened before any model was connected starts working once there is one', async () => {
  const library = { cancel() {} } as unknown as LibraryTools
  const f = await assistantFixture(undefined, library)
  f.authority.enabled = false
  await f.sessions.open(owner, { ...scope, append: false, targets: [] })
  assert.equal(f.read().capability.ready, false)
  f.authority.enabled = true
  await f.sessions.recheck()
  assert.equal(f.read().capability.ready, true)
  f.authority.enabled = false
  await f.sessions.open(owner, { ...scope, append: false, targets: [] })
  assert.equal(f.read().capability.ready, false)
})
await test('an unsent question moves with the conversation between the workspace and its window', async () => {
  const f = await assistantFixture()
  await f.sessions.open(owner, { ...scope, append: false, targets: [] })
  const moved = await f.sessions.open(owner, { ...scope, append: false, targets: [], draft: '写到一半' })
  assert.equal(moved.draft?.text, '写到一半')
  await f.act(f.read(), { kind: 'dock', draft: '写到一半，又加了点' })
  assert.equal(f.read().draft?.text, '写到一半，又加了点')
  assert.notEqual(f.read().draft?.id, moved.draft?.id)
})
await test('a model that changes during an answer is taken over when the answer ends', async () => {
  const library = { cancel() {} } as unknown as LibraryTools
  const f = await assistantFixture({ timeoutMs: 5000, closeMs: 100 }, library)
  f.authority.generate = async exec => {
    exec.loaded(); await exec.delta('正在写')
    await new Promise((_, reject) => exec.signal.addEventListener('abort', () => { exec.closed(); reject(exec.signal.reason) }, { once: true }))
    return []
  }
  await f.sessions.open(owner, { ...scope, append: false, targets: [] })
  await f.act(f.read(), { kind: 'send', question: '讲讲色彩' })
  await waitFor(() => f.read().phase === 'streaming')
  Object.assign(f.runtime, { fingerprint: 'b'.repeat(64) })
  await f.sessions.recheck()
  await waitFor(() => f.read().capability.ready)
  assert.equal(f.read().phase, 'stopped')
  f.authority.generate = async exec => { exec.loaded(); await exec.delta('新模型的回答'); exec.closed(); return [] }
  await f.act(f.read(), { kind: 'send', question: '讲讲色彩' })
  await waitFor(() => f.read().phase === 'complete')
})
await test('a later draft for the same picture and field replaces the earlier one', async () => {
  const images = Array.from({ length: 8 }, () => Buffer.from('jpeg'))
  const both = (text: string) => images.flatMap((_, i) => ['idea', 'prompt'].map(field => ['draft', { index: i + 1, field, text }] as [string, object]))
  const replies = [answer('', both('初稿')), answer('', both('改稿').slice(0, 2)), answer('写好了')]
  const drafts = await converse('m', { question: 'q', images }, { signal, delta: async () => {} }, true, async () => replies.shift()!) as { text: string }[]
  assert.equal(drafts.length, 16)
  assert.deepEqual(drafts.slice(0, 3).map(draft => draft.text), ['改稿', '改稿', '初稿'])
})
