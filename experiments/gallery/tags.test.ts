import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Host } from './host.ts'
import { digest } from './corpus.ts'
import { parseTags, tagQueue } from './minicpm-session.ts'
import type { Client } from './sdk.ts'
const payload = (tags: unknown, finish_reason = 'stop') => ({
  choices: [{ finish_reason, message: { content: JSON.stringify({ tags }) } }],
})
const output = parseTags(payload(['露珠', '精华液']), 123)
const first = async (c: Client) => (await c.search({ query: '' })).items[0].ref
test('schema fails closed for truncation, malformed tags, extra fields and oversized output', () => {
  for (const bad of [
    payload(['A'], 'length'),
    payload(['']),
    payload(['123456789']),
    payload([1]),
    payload(['一', '二', '三', '四', '五', '六', '七', '八', '九']),
    payload(['abc']),
    payload([' 玻璃 ']),
    payload(['一二三四五六七八 ']),
    payload(['123']),
    payload(['一二三四五六七八九']),
    payload('a'),
    { choices: [{ finish_reason: 'stop', message: { content: '{"tags":[],"other":1}' } }] },
  ])
    assert.throws(() => parseTags(bad, 1), /FORMAT|TRUNCATED/)
  assert.deepEqual(parseTags(payload([]), 1).tags, [])
  assert.deepEqual(parseTags(payload(['瓶', '玻璃', '瓶']), 1).tags, ['瓶', '玻璃'])
})
test('resident worker serializes concurrent calls, restarts after idle death and closes once', async () => {
  let live = 0,
    starts = 0,
    closed = 0
  const png = (await import('./corpus.ts').then((m) => m.corpus()))[0].png
  let exit = () => {}
  const q = tagQueue(async () => {
    starts++
    return {
      exited: new Promise<void>((done) => (exit = done)),
      close: async () => {
        closed++
        exit()
      },
      invoke: async () => {
        assert.equal(++live, 1)
        await delay(10)
        live--
        return payload(['玻璃'])
      },
    }
  })
  const call = () => q.infer(png, new AbortController().signal)
  await Promise.all([call(), call(), call()])
  assert.equal(starts, 1)
  exit()
  await call()
  assert.equal(starts, 2)
  await Promise.all([q.close(), q.close()])
  assert.equal(closed, 2)
  await assert.rejects(call())
})
test('only trusted workbench applies tags. Analyze requires explicit consent and details requires a grant', async () => {
  const h = await Host.open({ tagger: async () => output })
  const c = h.connect('desktop', ['search', 'propose', 'analyze'])
  const ref = await first(c)
  assert.throws(() => c.applyTags(ref, { add: ['猫'], expectedVersion: 1 }), /DENIED/)
  assert.throws(() => c.detail(ref), /DENIED/)
  assert.throws(() => c.fullImage(ref), /DENIED/)
  await assert.rejects(c.inferTags(ref, false as true), /CONSENT/)
  await assert.rejects(h.connect('other', []).inferTags(ref, true), /DENIED/)
})
test('pending tags are isolated, approved tags survive reopen and stale writes conflict', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dam-gallery-review-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let runs = 0
  const h = await Host.open({
    dir,
    tagger: async () => {
      runs++
      return output
    },
  })
  const c = h.workbench('web'),
    peer = h.workbench('desktop'),
    ref = await first(c),
    other = await first(peer)
  const sha = digest(c.fullImage(ref))
  const id = randomUUID()
  await Promise.all([c.inferTags(ref, true, id), c.inferTags(ref, true, id)])
  assert.equal(runs, 1)
  await assert.rejects(c.inferTags((await c.search({ query: 'mist' })).items[0].ref, true, id), /INVALID/)
  const query = { query: '露珠', mode: 'text' as const }
  assert.equal((await peer.search(query)).total, 0)
  const d = peer.detail(other)
  assert.equal(d.pendingTags[0].inputVersion, 1)
  d.pendingTags[0].tag = '改写'
  const action = { expectedVersion: 1, accept: ['露珠'], reject: ['精华液'], requestId: randomUUID() }
  const next = c.applyTags(ref, action)
  assert.deepEqual(c.applyTags(ref, action), next)
  assert.throws(() => c.applyTags(ref, { ...action, accept: ['其他'] }), /INVALID/)
  assert.throws(() => peer.applyTags(other, action), /CONFLICT/)
  assert.throws(() => c.fullImage(ref), /STALE/)
  assert.equal((await peer.search(query)).total, 1)
  assert.equal(c.detail(next.ref).pendingTags.length, 0)
  await h.close()
  const reopened = (await Host.open({ dir })).workbench('desktop')
  const saved = (await reopened.search(query)).items[0]
  assert.equal(saved.version, 2)
  assert.equal(digest(reopened.fullImage(saved.ref)), sha)
  const changed = reopened.applyTags(saved.ref, { expectedVersion: 2, remove: ['露珠'], add: ['亮光'] })
  assert.equal((await reopened.search(query)).total, 0)
  assert.deepEqual(reopened.detail(changed.ref).tags, ['护肤', '亮光'])
})
test('cancel, revoke, expiry, switching and version changes fence delayed tag results', async () => {
  for (const kind of ['cancel', 'revoke', 'expire', 'switch', 'edit']) {
    let clock = 0
    const done = Promise.withResolvers<void>()
    const h = await Host.open({
      clock: () => clock,
      tagger: async () => {
        await done.promise
        return output
      },
    })
    const c = h.workbench('web'),
      ref = await first(c),
      id = randomUUID()
    const pending = c.inferTags(ref, true, id)
    await Promise.resolve()
    if (kind === 'cancel') c.cancelTags(id)
    if (kind === 'revoke') h.revoke('web')
    if (kind === 'expire') clock = 3600001
    if (kind === 'switch') h.switchToEmptyLibrary()
    if (kind === 'edit') c.applyTags(ref, { expectedVersion: 1, add: ['亮光'] })
    done.resolve()
    await assert.rejects(pending)
    if (kind !== 'switch') {
      const peer = h.workbench('desktop')
      assert.deepEqual(peer.detail(await first(peer)).pendingTags, [])
    }
    await h.close()
  }
})
test('third-party details do not implicitly grant a copy of originals', async () => {
  const h = await Host.open()
  const c = h.connect('web', ['search', 'details'])
  const ref = await first(c)
  assert.equal(c.detail(ref).width, 400)
  assert.throws(() => c.fullImage(ref), /DENIED/)
})

test('six to eight structured suggestions can be reviewed without auto-confirming', async (t) => {
  const words = ['瓶身', '玻璃', '滴管', '水珠', '墨绿', '高光', '倒影', '居中']
  for (const n of [6, 7, 8])
    assert.deepEqual(parseTags(payload(words.slice(0, n)), 1).tags, words.slice(0, n))
  const h = await Host.open({ tagger: async () => parseTags(payload(words), 1) })
  t.after(() => h.close())
  const c = h.workbench('web'),
    ref = await first(c)
  await c.inferTags(ref, true)
  assert.deepEqual(
    c.detail(ref).pendingTags.map((t) => t.tag),
    words,
  )
  assert.equal((await c.search({ query: '倒影' })).total, 0)
})
