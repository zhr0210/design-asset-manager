import test from 'node:test'
import assert from 'node:assert/strict'
import { Host } from './host.ts'
import sharp from 'sharp'
import { createHash } from 'node:crypto'

test('offline search scopes evidence to a folder and keeps same-name versions distinct', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const client = host.connect('desktop', ['search', 'preview'])
  const all = await client.search({ query: 'dew.png' })
  assert.deepEqual(
    all.items.map((a) => a.name),
    ['dew.png', 'dew.png'],
  )
  assert.equal(all.coverage, 0)
  const scoped = await client.search({ query: 'dew.png', folder: '夜色' })
  assert.deepEqual(
    scoped.items.map((a) => a.reason),
    ['文件名'],
  )
  assert.notEqual((await client.preview(all.items[0].ref)).sha, (await client.preview(all.items[1].ref)).sha)
  assert.equal((await client.search({ query: '未确认灵感' })).items.length, 0)
})

test('grants limit operations, session, lifetime and library, including outstanding references', async (t) => {
  let now = 0
  const host = await Host.open({ clock: () => now })
  t.after(() => host.close())
  const read = host.connect('plugin', ['search'])
  const owner = host.connect('desktop', ['search', 'preview'])
  const { ref } = (await owner.search({ query: 'mist' })).items[0]
  await assert.rejects(read.preview(ref), /DENIED/)
  await assert.rejects(host.connect('desktop', ['preview']).preview(ref), /STALE/)
  const timed = host.connect('agent', ['search'], 5)
  now = 6
  await assert.rejects(timed.search({ query: '' }), /EXPIRED/)
  host.revoke('plugin')
  assert.deepEqual(read.discover(), [])
  host.switchToEmptyLibrary()
  await assert.rejects(owner.preview(ref), /EXPIRED/)
  assert.equal((await host.connect('web', ['search']).search({ query: '' })).total, 0)
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('only reviewed proposals commit, survive lost acknowledgement and conflict without changing originals', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const host = await Host.open({ dir })
  const desktop = host.connect('desktop', ['search', 'preview', 'propose', 'receipt', 'copy'])
  const web = host.connect('web', ['search', 'propose'])
  const first = (await desktop.search({ query: 'mist' })).items[0]
  const other = (await web.search({ query: 'mist' })).items[0]
  const recompute = (png: string) => createHash('sha256').update(Buffer.from(png, 'base64')).digest('hex')
  const sha = recompute((await desktop.copy(first.ref)).png)
  const old = desktop.propose(first.ref, '草稿')
  const win = web.propose(other.ref, '已核对')
  assert.equal(desktop.receipt(old).state, 'pending')
  host.review(win, true)
  assert.deepEqual(host.review(old, true), {
    state: 'conflict',
    current: '已核对',
    draft: '草稿',
  })
  assert.equal(host.review(win, true).state, 'committed')
  assert.equal(desktop.receipt(win).state, 'unknown')
  const fresh = (await desktop.search({ query: 'mist' })).items[0]
  const no = desktop.propose(fresh.ref, '放弃')
  assert.equal(host.review(no, false).state, 'rejected')
  host.close()
  const reopened = await Host.open({ dir })
  t.after(() => reopened.close())
  const reader = reopened.connect('web', ['search', 'preview', 'receipt', 'details', 'copy'])
  assert.equal(reader.receipt(win).state, 'committed')
  const saved = (await reader.search({ query: 'mist' })).items[0]
  assert.deepEqual(
    [saved.prompt, saved.version, saved.note, recompute((await reader.copy(saved.ref)).png)],
    ['已核对', 2, '保留笔记', sha],
  )
})

test('ordered local jobs require consent and discard late results after cancellation or revocation', async (t) => {
  const host = await Host.open({
    infer: async (images) => images.map((a) => a.name).join(','),
  })
  t.after(() => host.close())
  const c = host.connect('desktop', ['search', 'analyze'])
  const refs = (await c.search({ query: '护肤' })).items.map((a) => a.ref).reverse()
  assert.throws(() => c.start(refs, '反推', false), /CONSENT/)
  const cancel = c.start(refs, '反推', true)
  c.cancel(cancel)
  const ok = c.start(refs, '反推', true)
  refs.reverse()
  await new Promise((r) => setImmediate(r))
  assert.equal(c.status(cancel).state, 'cancelled')
  assert.deepEqual(c.status(ok), { state: 'done', output: 'mist.png,dew.png' })
  const late = c.start(refs, '反推', true)
  host.revoke('desktop')
  await new Promise((r) => setImmediate(r))
  assert.throws(() => c.status(late), /EXPIRED/)
})

test('hybrid preserves hard scope, pins exact evidence and reports partial or failed local index', async (t) => {
  const host = await Host.open({
    similarity: async (q) => {
      if (q === 'MIST') throw Error('worker stopped')
      return new Map([
        ['3', 0.35],
        ['0', 0.21],
        ['2', 0.11],
      ])
    },
  })
  t.after(() => host.close())
  const c = host.connect('web', ['search'])
  const page = await c.search({ query: 'dew.png', folder: '夜色' })
  assert.equal(page.coverage, 2)
  assert.deepEqual(
    page.items.map((a) => a.name),
    ['dew.png', 'orbit.png'],
  )
  assert.match(page.items[0].reason, /文件名.*0.210/)
  assert.equal((await c.search({ query: 'MIST' })).coverage, 0)
  assert.equal((await c.search({ query: 'MIST' })).items[0].name, 'mist.png')
  assert.deepEqual(
    (await c.search({ query: 'void' })).items.map((a) => a.name),
    ['orbit.png', 'dew.png'],
  )
})

test('10,000 row synthetic library reports actual scope separately from the bounded page', async (t) => {
  const host = await Host.open({ size: 10000 })
  t.after(() => host.close())
  const result = await host.connect('desktop', ['search']).search({ query: 'dew.png' })
  assert.equal(result.scope, 10000)
  assert.equal(result.total, 3334)
  assert.equal(result.items.length, 100)
})

test('ordinary search uses the workbench multi-term field evidence, respecting measured color', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const c = host.connect('web', ['search'])
  const all = await c.search({ query: 'MIST 护肤' })
  assert.equal(all.items.length, 1)
  assert.match(all.items[0].reason, /文件名.*已确认标签/)
  const color = all.items[0].color
  assert.deepEqual(
    (await c.search({ query: '护肤', color })).items.map((a) => a.name),
    ['mist.png'],
  )
})

test('public preview is reduced, cannot recover full copies or private notes without distinct grants', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const client = host.connect('agent', ['search', 'preview'])
  const [item] = (await client.search({ query: 'mist' })).items
  assert.equal(item.note, undefined)
  const thumb = await client.preview(item.ref)
  await assert.rejects(client.copy(item.ref), /DENIED/)
  const design = host.connect('design', ['search', 'copy'])
  const original = await design.copy((await design.search({ query: 'mist' })).items[0].ref)
  const meta = await sharp(Buffer.from(thumb.png, 'base64')).metadata()
  assert.deepEqual([meta.width, meta.height], [320, 400])
  assert.equal(createHash('sha256').update(Buffer.from(original.png, 'base64')).digest('hex'), thumb.sha)
  assert.notEqual(thumb.png, original.png)
  assert.equal(thumb.sha, original.sha)
})

test('only a reviewer with details can retrieve another author’s text on conflict', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const agent = host.connect('agent', ['search', 'propose', 'receipt'])
  const editor = host.connect('desktop', ['search', 'propose'])
  const ref = async (client: typeof agent) => (await client.search({ query: 'mist' })).items[0].ref
  const request = agent.propose(await ref(agent), '修改建议')
  host.review(editor.propose(await ref(editor), '作者内容'), true)
  host.review(request, true)
  assert.deepEqual(agent.receipt(request), {
    state: 'conflict',
    draft: '修改建议',
  })
})

test('all adapters share the two-image limit', async (t) => {
  const host = await Host.open({ infer: async () => '结果' })
  t.after(() => host.close())
  const agent = host.connect('agent', ['search', 'analyze'])
  const refs = (await agent.search({ query: '' })).items.slice(0, 3).map((x) => x.ref)
  assert.throws(() => agent.start(refs, '分析', true), /INVALID/)
})

test('reconnecting never revives a revoked proposal as pending', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const c = host.connect('external', ['search', 'propose'])
  const id = c.propose((await c.search({ query: 'mist' })).items[0].ref, '草稿')
  host.revoke('external')
  assert.equal(host.connect('external', ['receipt']).receipt(id).state, 'unknown')
})
test('concurrent temporary intake respects the eight-item allowance', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const c = host.connect('extension', ['stage', 'search', 'copy'])
  const { png } = await c.copy((await c.search({ query: 'mist' })).items[0].ref)
  const attempts = await Promise.allSettled(
    Array.from({ length: 9 }, () => c.stage(png, { source: 'https://example.org' })),
  )
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 8)
})
test('closing waits for a cancelled runner to release its resources', async () => {
  let released = false
  const host = await Host.open({
    infer: async (_, __, signal) =>
      new Promise((resolve) =>
        signal.addEventListener('abort', () =>
          setImmediate(() => {
            released = true
            resolve('late')
          }),
        ),
      ),
  })
  const c = host.connect('desktop', ['search', 'analyze'])
  c.start([(await c.search({ query: 'mist' })).items[0].ref], '描述', true)
  await host.close()
  assert.ok(released)
})

test('reviewing a revision preserves the confirmed prompt and private note', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const c = host.connect('author', ['search', 'propose', 'details'])
  const read = async () => (await c.search({ query: 'mist' })).items[0]
  host.review(c.propose((await read()).ref, '提示词'), true)
  host.review(c.propose((await read()).ref, '建议', undefined, 'revision'), true)
  const saved = await read()
  assert.deepEqual([saved.prompt, saved.revision, saved.note], ['提示词', '建议', '保留笔记'])
})

test('one operation id cannot start two inferences or change its inputs', async (t) => {
  let count = 0
  const host = await Host.open({ infer: async () => String(++count) })
  t.after(() => host.close())
  const c = host.connect('web', ['search', 'analyze'])
  const ref = (await c.search({ query: 'mist' })).items[0].ref
  const id = crypto.randomUUID()
  assert.equal(c.start([ref], '一次', true, id), id)
  assert.equal(c.start([ref], '一次', true, id), id)
  assert.throws(() => c.start([ref], '两次', true, id), /INVALID/)
  assert.equal(count, 1)
})
test('an explicit check before a delayed start prevents a ghost inference', async (t) => {
  const host = await Host.open({ infer: async () => '不应执行' })
  t.after(() => host.close())
  const c = host.connect('desktop', ['search', 'analyze'])
  const ref = (await c.search({ query: 'mist' })).items[0].ref
  const id = crypto.randomUUID()
  assert.throws(() => c.status(id), /STALE/)
  assert.throws(() => c.start([ref], '说明', true, id), /STALE/)
})

test('the 0.20 semantic floor includes equality and never excludes textual matches', async (t) => {
  const host = await Host.open({
    similarity: async () =>
      new Map([
        ['0', 0.199],
        ['1', 0.2],
        ['3', 0.201],
        ['5', 0.09],
      ]),
  })
  t.after(() => host.close())
  const c = host.connect('quality', ['search'])
  const page = await c.search({ query: 'moon.png', mode: 'guided' })
  assert.equal(page.coverage, 4)
  assert.deepEqual(
    page.items.map((item) => item.name),
    ['moon.png', 'orbit.png', 'mist.png'],
  )
  assert.deepEqual(
    (await c.search({ query: '无对应文字', mode: 'rrf' })).items.map((item) => item.name),
    ['orbit.png', 'mist.png', 'dew.png', 'moon.png'],
  )
})

test('a consumer can check an interrupted proposal and cannot mutate its authoritative receipt', async (t) => {
  const h = await Host.open()
  t.after(() => h.close())
  const c = h.connect('author', ['search', 'propose', 'receipt'])
  const ref = (await c.search({ query: 'mist' })).items[0].ref
  const id = crypto.randomUUID()
  const submit = (text: string) => c.propose(ref, text, undefined, 'prompt', id)
  assert.equal(submit('稿'), id)
  assert.equal(submit('稿'), id)
  assert.throws(() => submit('改稿'), /INVALID/)
  assert.equal(h.inbox().length, 1)
  h.review(id, true).state = 'rejected'
  assert.equal(c.receipt(id).state, 'committed')
  h.review(id, false).state = 'rejected'
  assert.equal(c.receipt(id).state, 'committed')
})

test('checking an absent proposal retires late delivery without creating an orphan', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const c = host.connect('author', ['search', 'receipt', 'propose'])
  const ref = (await c.search({ query: 'mist' })).items[0].ref
  const id = crypto.randomUUID()
  assert.equal(c.receipt(id).state, 'unknown')
  assert.throws(() => c.propose(ref, '迟到', undefined, 'prompt', id), /STALE/)
  assert.equal(host.inbox().length, 0)
})

test('a manually edited analysis keeps ordered sources after reopening, available only with details', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-origin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const h = await Host.open({ dir, infer: async () => '初稿' })
  const c = h.connect('editor', ['search', 'propose', 'analyze'])
  const refs = await Promise.all(
    ['mist', 'moon'].map(async (query) => (await c.search({ query })).items[0].ref),
  )
  const task = c.start(refs, '两图', true)
  await new Promise((r) => setImmediate(r))
  assert.equal(c.status(task).state, 'done')
  assert.throws(() => c.propose(refs[1], '他图', refs[0], 'prompt', crypto.randomUUID(), task), /INVALID/)
  h.review(c.propose(refs[0], '手改', refs[1], 'revision', crypto.randomUUID(), task), true)
  await h.close()
  const reopened = await Host.open({ dir })
  t.after(() => reopened.close())
  const read = async (details: boolean) =>
    (await reopened.connect('reader', details ? ['search', 'details'] : ['search']).search({ query: 'mist' }))
      .items[0]
  assert.equal((await read(false)).origins, undefined)
  const origin = (await read(true)).origins?.revision
  assert.deepEqual(
    origin?.inputs.map((i) => [i.name, i.version]),
    [
      ['mist.png', 1],
      ['moon.png', 1],
    ],
  )
  assert.deepEqual([origin?.edited, origin?.consent, origin?.cost, origin?.question], [true, true, 0, '两图'])
})

test('capture lookup retires late offers and distinguishes explicit resubmission', async (t) => {
  const host = await Host.open()
  t.after(() => host.close())
  const c = host.connect('extension', ['stage', 'search', 'copy', 'receipt'])
  const { png } = await c.copy((await c.search({ query: 'mist' })).items[0].ref)
  const capture = () => c.stage(png, { source: 'https://example.org/capture' })
  const temp = await capture(),
    other = await capture()
  const lost = crypto.randomUUID(),
    next = crypto.randomUUID()
  assert.equal(c.receipt(lost).state, 'unknown')
  assert.throws(() => c.offer(temp, lost), /STALE/)
  assert.equal(host.inbox().length, 0)
  assert.equal(c.offer(temp, next), next)
  assert.equal(c.offer(temp, next), next)
  assert.throws(() => c.offer(other, next), /INVALID/)
  assert.throws(() => c.offer(temp, crypto.randomUUID()), /INVALID/)
  assert.equal(host.inbox().length, 1)
  host.review(next, true)
  assert.equal(c.receipt(next).state, 'committed')
})

import { selectSemanticCandidates } from './ranking.ts'
import { imageIndex, encoderQueue } from './gemma-session.ts'
import { corpus } from './corpus.ts'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'

test('guided rejects high-background noise while preserving exact text and raw RRF control', async (t) => {
  const noise = new Map([0.58, 0.609, 0.569, 0.601, 0.595, 0.586].map((v, i) => [String(i), v]))
  assert.equal(selectSemanticCandidates(noise, 'guided').size, 0)
  assert.equal(selectSemanticCandidates(noise, 'rrf').size, 6)
  const host = await Host.open({ similarity: async () => noise })
  t.after(() => host.close())
  const c = host.connect('test', ['search'])
  assert.equal((await c.search({ query: '未确认灵感' })).total, 0)
  assert.equal((await c.search({ query: 'dew.png' })).total, 2)
})

test('guided retains the top cluster, requiring both peak and lift', () => {
  const select = (...values: number[]) => [
    ...selectSemanticCandidates(new Map(values.map((v, i) => [String(i), v])), 'guided').values(),
  ]
  assert.deepEqual(select(0.735, 0.725, 0.644, 0.565, 0.537, 0.563, NaN), [0.735, 0.725])
  assert.deepEqual(select(0.63, 0.54, 0.53, 0.51), [])
  assert.deepEqual(select(0.68, 0.67, 0.66, 0.65), [])
  assert.deepEqual(select(0.199, 0.2, 0.201), [0.2, 0.201])
})

test('image index reuses valid vectors across restarts, isolates new content and repairs corrupt cache', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gallery-cache-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const rows = await corpus()
  let count = 0
  const encode = async (r: import('../../scripts/test-support/encoder-process').ProbeRequest) => {
    assert.equal(r.kind, 'images')
    count += r.images.length
    return r.images.map(() => [1, ...Array(767).fill(0)])
  }
  const make = () => imageIndex(dir, async () => Buffer.from('sample'))
  const first = make()
  await first(rows, encode)
  await first(rows, encode)
  await make()(rows, encode)
  assert.equal(count, 6)
  const updated = [
    { ...rows[0], version: 2 },
    { ...rows[1], sha: 'different' },
    ...rows.slice(2),
    { ...rows[1], id: 'new' },
  ]
  await make()(updated, encode)
  assert.equal(count, 9)
  await writeFile(join(dir, '.gallery-gemma-cache.json'), 'broken')
  await make()(updated, encode)
  assert.equal(count, 16)
})

test('live partial text cannot survive cancellation or be proposed before completion', async (t) => {
  let progress: NonNullable<Parameters<import('./host.ts').Infer>[3]> | undefined
  const host = await Host.open({
    infer: async (_imgs, _text, signal, notify) => {
      progress = notify
      notify?.({ stage: 'loading' })
      await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }))
      return 'late'
    },
  })
  t.after(() => host.close())
  const c = host.connect('stream', ['search', 'analyze', 'propose'])
  const { ref } = (await c.search({ query: 'mist' })).items[0]
  const task = c.start([ref], 'describe', true)
  assert.equal(c.status(task).stage, 'loading')
  progress?.({ stage: 'generating', partialText: 'incomplete' })
  assert.equal(c.status(task).partialText, 'incomplete')
  assert.throws(() => c.propose(ref, 'incomplete', undefined, 'prompt', undefined, task), /INVALID/)
  c.cancel(task)
  progress?.({ stage: 'generating', partialText: 'late' })
  assert.equal(c.status(task).stage, 'cancelled')
  assert.equal(c.status(task).partialText, undefined)
})

test('similarity receives the current approved assets after intake, version changes and library switch', async (t) => {
  let snapshot: string[] = []
  const h = await Host.open({
    similarity: async (_, assets) => {
      snapshot = assets.map((a) => a.id + '@' + a.version)
      return new Map()
    },
  })
  t.after(() => h.close())
  const c = h.connect('scope', ['search', 'stage', 'propose'])
  const ref = (await c.search({ query: 'mist' })).items[0].ref
  assert.equal(snapshot.length, 6)
  const temp = await c.stage((await corpus())[1].png, {
    source: 'https://example.org/',
  })
  h.review(c.offer(temp), true)
  h.review(c.propose(ref, 'confirmed'), true)
  await c.search({ query: 'mist' })
  assert.equal(snapshot.length, 7)
  assert.equal(snapshot[1], '1@2')
  h.switchToEmptyLibrary()
  await h.connect('fresh', ['search']).search({ query: 'mist' })
  assert.deepEqual(snapshot, [])
})

test('warm and simultaneous queries share one encoder and recover after idle and mid-call exits', async () => {
  let starts = 0,
    releases = 0,
    images = 0,
    texts = 0,
    crash = () => {}
  const rows = [{ id: 'one', version: 1, sha: 'test', png: '' }]
  const session = encoderQueue(
    imageIndex(undefined, async () => Buffer.from('test')),
    async () => {
      assert.equal(starts, releases)
      starts++
      const exited = new Promise<void>((done) => {
        crash = done
      })
      return {
        exited,
        close: async () => {
          await new Promise((done) => setImmediate(done))
          releases++
        },
        encode: async (r) => {
          if (r.kind === 'texts') texts += r.texts.length
          if (r.kind === 'images') images += r.images.length
          else if (r.texts[0] === 'fail') {
            crash()
            throw Error('exit')
          }
          return [[1, ...Array(767).fill(0)]]
        },
      }
    },
  )
  const query = (q = 'ok') => session.similarity(q, rows)
  await Promise.all([session.warm(rows), query(), query()])
  assert.deepEqual([starts, images, texts], [1, 1, 1])
  crash()
  assert.equal((await query()).get('one'), 1)
  assert.equal(starts, 2)
  const [failed, recovered] = await Promise.allSettled([query('fail'), query()])
  assert.equal(failed.status, 'rejected')
  assert.equal(recovered.status, 'fulfilled')
  await session.close()
  assert.deepEqual([starts, releases, images], [3, 3, 1])
  await assert.rejects(query())
})

test('guided includes the exact decimal lift boundary without accepting a smaller peak', () => {
  const pick = (peak: number) => [
    ...selectSemanticCandidates(
      new Map([0.61, 0.64, 0.64, peak].map((v, i) => [String(i), v])),
      'guided',
    ).values(),
  ]
  assert.deepEqual(pick(0.695000001), [0.695000001])
  assert.deepEqual(pick(0.695), [0.695])
  assert.deepEqual(pick(0.694999999), [])
})

test('decimal median at 0.45 activates the high background gate', () => {
  const pick = (v: number) =>
    selectSemanticCandidates(new Map([0.3, 0.431, v, 0.63].map((n, i) => [String(i), n])), 'guided').size
  assert.equal(pick(0.469), 0)
  assert.equal(pick(0.469000001), 0)
  assert.equal(pick(0.468999999), 4)
})

test('six measured palettes are normalized, detached and searchable outside the list payload', async (t) => {
  const h = await Host.open()
  t.after(() => h.close())
  const c = h.workbench('web')
  const { items } = await c.search({ query: '' })
  assert.equal(items.length, 6)
  for (const item of items) {
    assert.ok(!('palette' in item))
    const { palette } = c.detail(item.ref)
    assert.equal(new Set(palette.map((c) => c.hex)).size, 6)
    assert.ok(Math.abs(palette.reduce((s, c) => s + c.ratio, 0) - 1) < 1e-6)
    const hex = palette[3].hex
    palette[3].hex = '#ffffff'
    const match = await c.search({ query: '', color: hex.toUpperCase() })
    assert.ok(match.items.some((i) => i.ref === item.ref))
    assert.equal(c.detail(item.ref).palette[3].hex, hex)
  }
})
