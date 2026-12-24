import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assistantFixture, command, latch, owner, request, waitFor } from './test-support/assistant'
import {
  parseAssistantAction,
  parseAssistantOpen,
  parseAssistantTool,
} from '../src/shared/contracts/assistant.contract'

await test('writing wakes the model without changing the conversation, and never one that is not ready', async () => {
  const f = await assistantFixture()
  let woken = 0
  f.runtime.prepare = () => { woken++ }
  const s = await f.sessions.open(owner, request)
  const after = await f.act(s, { kind: 'prepare' })
  assert.deepEqual([woken, after.version, after.phase, f.sent.length], [1, s.version, s.phase, 0])
  assert.throws(() => parseAssistantAction({ ...command(s, { kind: 'prepare' }), question: '看图' }))
  const off = await assistantFixture()
  off.authority.enabled = false
  await off.act(await off.sessions.open(owner, request), { kind: 'prepare' })
  assert.equal(woken, 1)
})

await test('no verified combination allows review but never starts another model or sends content', async () => {
  const f = await assistantFixture()
  f.authority.enabled = false
  const s = await f.sessions.open(owner, request)
  assert.equal(s.capability.ready, false)
  assert.match(s.capability.reason, /Splash/)
  assert.deepEqual(
    s.attachments.map(i => i.assetId),
    request.targets.map(t => t.assetId),
  )
  assert.doesNotMatch(JSON.stringify(s), /private|secret-name|opaque-|send another/)
  await assert.rejects(f.act(s, { kind: 'send', question: '看图' }), /未就绪/)
  assert.equal(f.sent.length, 0)
  assert.equal(f.sessions.read('stranger'), null)
  await assert.rejects(
    f.sessions.act('stranger', command(s, { kind: 'remove', assetId: request.targets[0].assetId })),
  )
  for (const patch of [
    { repository: 'foreign/qwen' },
    { quant: 'GSQ-RCO-IQ2_S' },
    { engine: 'Strata' },
    { fingerprint: '' },
  ]) {
    const next = await assistantFixture()
    Object.assign(next.runtime, patch)
    assert.equal((await next.sessions.open(owner, request)).capability.ready, false)
    assert.equal(next.sent.length, 0)
  }
})
await test('one ordered input, no other fields or prior chat, fixed output references after reordering', async () => {
  const f = await assistantFixture(),
    s = await f.sessions.open(owner, request)
  const question = '比较两张图'
  const pending = await f.act(s, { kind: 'send', question })
  assert.equal(pending.phase, 'queued')
  await assert.rejects(f.act(s, { kind: 'send', question }))
  await waitFor(() => f.read().phase === 'complete')
  assert.equal(f.sent.length, 1)
  assert.deepEqual(Object.keys(f.sent[0]).sort(), ['images', 'question'])
  assert.equal(f.sent[0].question, question)
  assert.deepEqual(
    f.sent[0].images.map(b => Buffer.from(b)),
    [...f.pictures.values()],
  )
  assert.equal(f.read().reply?.text, '第一张是红色，第二张是蓝色。')
  assert.equal(f.read().reply?.tools.length, 2)
  assert.equal(f.navigations.length, 0)
  const first = f.read().reply!
  const moved = await f.act(f.read(), { kind: 'move', assetId: 'fixture-blue', by: -1 })
  assert.deepEqual(
    moved.attachments.map(a => a.assetId),
    ['fixture-blue', 'fixture-red'],
  )
  assert.deepEqual(moved.reply?.order, request.targets)
  await f.act(moved, { kind: 'locate', replyId: first.id, index: 2 })
  assert.deepEqual(f.navigations.at(-1)?.value.target, request.targets[1])
  await f.act(f.read(), { kind: 'suggest', replyId: first.id, tool: 2 })
  assert.equal(f.navigations.at(-1)?.value.suggestion?.assetId, 'fixture-blue')
  await f.act(f.read(), { kind: 'send', question: '只看色彩' })
  await waitFor(() => f.read().phase === 'complete')
  assert.equal(f.sent[1].question, '只看色彩')
  assert.deepEqual(
    f.sent[1].images.map(b => Buffer.from(b)),
    [...f.pictures.values()].reverse(),
  )
  await assert.rejects(f.act(f.read(), { kind: 'locate', replyId: first.id, index: 2 }))
  assert.equal(f.admission.resourceStatus().residentBytes, 0)
})
await test('mixed, expanded, invalid and out-of-range instructions do not grant tools', async () => {
  const base = { sessionId: 'x', version: 1, kind: 'send', question: 'q' }
  for (const item of [
    { ...request, notes: true },
    { ...request, targets: [...request.targets, ...request.targets] },
    { ...request, targets: [{ ...request.targets[0], file: 'not-a-capability' }] },
  ])
    assert.throws(() => parseAssistantOpen(item))
  for (const item of [
    { ...base, history: ['old'] },
    { ...base, question: ' ' },
    { ...base, engine: 'other' },
    { ...base, version: 0 },
    { ...base, question: 'Q'.repeat(4001) },
  ])
    assert.throws(() => parseAssistantAction(item))
  for (const item of [
    { kind: 'locate', index: 0 },
    { kind: 'read', index: 3 },
    { kind: 'compare', index: 1, other: 1 },
    { kind: 'write', index: 1 },
    { kind: 'draft', index: 1, field: 'note', text: 'a' },
    { kind: 'read', index: 1, notes: true },
  ]) {
    assert.throws(() => parseAssistantTool(item, 2))
  }
  const f = await assistantFixture()
  f.authority.generate = async exec => {
    exec.loaded()
    await exec.delta('suggest another work')
    return [
      { kind: 'draft', index: 1, field: 'idea', text: 'a' },
      { kind: 'read', index: 3 },
    ]
  }
  await f.act(await f.sessions.open(owner, request), { kind: 'send', question: 'compare' })
  await waitFor(() => f.read().phase === 'failed')
  assert.equal(f.read().reply?.tools.length, 0)
  assert.equal(f.navigations.length, 0)
})

for (const kind of ['stop', 'clear', 'switch', 'revoke', 'replace'] as const) {
  await test(kind + ' blocks late bytes and keeps memory charged until the runtime closes', async () => {
    const f = await assistantFixture(),
      hold = latch()
    f.authority.generate = async exec => {
      exec.loaded()
      await exec.delta('first')
      await hold.wait
      await exec.delta('late')
      return []
    }
    await f.act(await f.sessions.open(owner, request), { kind: 'send', question: 'keep this question' })
    await waitFor(() => f.read().phase === 'streaming')
    const s = f.read()
    const ending = kind === 'switch' ? f.sessions.suspendAndDrain() : undefined
    if (kind === 'stop' || kind === 'clear') await f.act(s, { kind, replyId: s.reply!.id })
    if (kind === 'revoke') f.sessions.release(owner)
    if (kind === 'replace') f.rows[1].revision = 'rev:2'
    assert.ok(f.admission.resourceStatus().residentBytes > 0)
    hold.resolve()
    await ending
    await waitFor(() => f.admission.resourceStatus().requests === 0)
    assert.equal(f.admission.resourceStatus().residentBytes, 0)
    assert.doesNotMatch(JSON.stringify(f.sessions.read(owner)), /late/)
    if (kind === 'stop') {
      assert.equal(f.read().reply?.question, 'keep this question')
      assert.equal(f.read().phase, 'stopped')
    } else if (kind === 'clear') {
      assert.equal(f.read().reply, null)
      assert.equal(f.read().attachments.length, 0)
    } else if (kind === 'replace') {
      assert.equal(f.read().phase, 'failed')
      assert.equal(f.read().reply?.text, '')
    } else assert.equal(f.sessions.read(owner), null)
  })
}
await test('version change prevents send, same-name replacements require removal and explicit selection', async () => {
  const f = await assistantFixture(),
    s = await f.sessions.open(owner, request)
  f.rows[0].revision = 'rev:2'
  await assert.rejects(f.act(s, { kind: 'send', question: 'no' }))
  await assert.rejects(
    f.sessions.open(owner, { ...request, targets: [{ ...request.targets[0], revision: 'rev:2' }] }),
  )
  const next = await f.act(f.read(), { kind: 'remove', assetId: 'fixture-red' })
  assert.equal(next.attachments[0].assetId, 'fixture-blue')
  f.client.sessionToken = 'other'
  await assert.rejects(f.act(next, { kind: 'send', question: 'no' }))
  assert.equal(f.sent.length, 0)
})
await test('declared attachment capacity blocks excess without silently narrowing the list', async () => {
  const f = await assistantFixture()
  Object.assign(f.runtime, { maxImages: 1 })
  const s = await f.sessions.open(owner, request)
  assert.equal(s.attachments.length, 2)
  await assert.rejects(f.act(s, { kind: 'send', question: 'no' }))
  assert.equal(f.sent.length, 0)
})
await test('an unconfirmed runtime exit never returns its budget', async () => {
  const f = await assistantFixture()
  f.authority.closed = false
  const s = await f.sessions.open(owner, request)
  await f.act(s, { kind: 'send', question: 'ask' })
  await waitFor(() => f.read().phase === 'failed')
  assert.ok(f.admission.resourceStatus().residents.some(row => row.unconfirmed))
  assert.match(f.read().error, /退出/)
})

await test('when the other surface recycles an attachment, remove stale output and permit local correction', async () => {
  const f = await assistantFixture()
  await f.act(await f.sessions.open(owner, request), { kind: 'send', question: 'which?' })
  await waitFor(() => f.read().phase === 'complete')
  const old = f.read()
  f.rows.splice(1, 1)
  await f.sessions.recheck()
  const live = f.read()
  assert.equal(live.reply?.text, '')
  assert.equal(live.reply?.tools.length, 0)
  assert.equal(live.attachments[1].thumbnail, '')
  assert.match(live.error, /失效|变化/)
  await assert.rejects(f.act(live, { kind: 'locate', replyId: old.reply!.id, index: 2 }))
  const kept = await f.act(live, { kind: 'remove', assetId: 'fixture-blue' })
  assert.equal(kept.attachments[0].assetId, 'fixture-red')
  assert.ok(kept.attachments[0].thumbnail)
  f.client.leaseIdentity = 'new-lease'
  await f.sessions.recheck()
  assert.equal(f.sessions.read(owner), null)
})
await test('changed preview bytes, a changed model lock and a revoked owner cannot use a previously reviewed request', async () => {
  const f = await assistantFixture()
  const s = await f.sessions.open(owner, request)
  f.pictures.set('fixture-red', f.pictures.get('fixture-blue')!)
  await f.act(s, { kind: 'send', question: 'original only' })
  await waitFor(() => f.read().phase === 'failed')
  assert.equal(f.sent.length, 0)
  const g = await assistantFixture(),
    ready = await g.sessions.open(owner, request)
  Object.assign(g.runtime, { fingerprint: 'b'.repeat(64) })
  await assert.rejects(g.act(ready, { kind: 'send', question: 'which?' }))
  assert.equal(g.sent.length, 0)
  const h = await assistantFixture(),
    start = h.sessions.open(owner, request)
  h.sessions.release(owner)
  await assert.rejects(start)
  assert.equal(h.sessions.read(owner), null)
})
await test('stopping a waiting request cannot open an engine later or retain image buffers', async () => {
  const f = await assistantFixture()
  const hold = await f.admission.reserveLocalWork('retrieval', 1024, new AbortController().signal)
  try {
    const s = await f.sessions.open(owner, request)
    const pending = await f.act(s, { kind: 'send', question: 'two pictures' })
    await waitFor(() => f.admission.resourceStatus().waiting > 0)
    assert.equal(f.read().phase, 'queued')
    await f.act(pending, { kind: 'stop', replyId: pending.reply!.id })
    await waitFor(() => f.read().phase === 'stopped')
  } finally {
    hold.release()
  }
  assert.equal(f.admission.resourceStatus().waiting, 0)
  assert.equal(f.admission.resourceStatus().materialBytes, 0)
  assert.equal(f.sent.length, 0)
})

await test('library switch must drain preview reads, cancel the rest of an unfinished attachment and reject its late result', async () => {
  const f = await assistantFixture()
  const started = latch(),
    proceed = latch(),
    read = f.host.readVisualPreview
  f.host.readVisualPreview = async t => {
    started.resolve()
    await proceed.wait
    return read(t)
  }
  const opening = f.sessions.open(owner, request)
  await started.wait
  let complete = false
  const drain = f.sessions.suspendAndDrain().then(() => {
    complete = true
  })
  await new Promise<void>(done => setImmediate(done))
  const returned = complete
  proceed.resolve()
  await assert.rejects(opening)
  await drain
  assert.equal(returned, false)
  assert.equal(f.authority.reads, 1)
  assert.equal(f.sessions.read(owner), null)
  f.sessions.resume()
  const s = await f.sessions.open(owner, request)
  assert.equal(s.attachments.length, 2)
})
await test('an in-flight verification can never turn into a send after the owner has been released', async () => {
  const f = await assistantFixture(),
    s = await f.sessions.open(owner, request)
  const start = latch(),
    hold = latch(),
    read = f.host.readAssetContext
  f.host.readAssetContext = async ids => {
    start.resolve()
    await hold.wait
    return read(ids)
  }
  const operation = f.act(s, { kind: 'send', question: 'held' })
  await start.wait
  let ended = false
  const drain = f.sessions.suspendAndDrain().then(() => {
    ended = true
  })
  await new Promise<void>(done => setImmediate(done))
  const early = ended
  hold.resolve()
  await assert.rejects(operation)
  await drain
  assert.equal(early, false)
  assert.equal(f.sent.length, 0)
})
await test('the binding covers runtime provenance, response ability, resource request and image limit', async () => {
  for (const change of [
    { repository: 'other' },
    { engine: 'Strata' },
    { controlled: false },
    { tools: false },
    { maxImages: 1 },
    { cost: { ramBytes: 1, gpuBytes: {} } },
  ]) {
    const f = await assistantFixture(),
      s = await f.sessions.open(owner, request)
    Object.assign(f.runtime, change)
    await assert.rejects(f.act(s, { kind: 'send', question: 'which?' }))
    assert.equal(f.sent.length, 0)
  }
})
await test('revoked attachments require explicit removal even if an identical row reappears', async () => {
  const f = await assistantFixture()
  await f.sessions.open(owner, request)
  const b = f.rows.pop()!
  await f.sessions.recheck()
  f.rows.push(b)
  await f.sessions.recheck()
  await assert.rejects(f.act(f.read(), { kind: 'send', question: 'do not send restored without review' }))
  await assert.rejects(f.sessions.open(owner, request))
  assert.equal(f.sent.length, 0)
})
await test('a changed model cannot continue displaying generated output or make its old tools usable', async () => {
  const f = await assistantFixture()
  await f.act(await f.sessions.open(owner, request), { kind: 'send', question: 'compare' })
  await waitFor(() => f.read().phase === 'complete')
  Object.assign(f.runtime, { repository: 'other' })
  await f.sessions.recheck()
  const latest = f.read()
  assert.equal(latest.reply?.text, '')
  assert.equal(latest.capability.ready, false)
  await assert.rejects(f.act(latest, { kind: 'suggest', replyId: latest.reply!.id, tool: 2 }))
})

for (const kind of ['timeout', 'stop', 'clear'] as const) {
  await test(
    kind + ' ignores bytes after the deadline and holds the queue until late physical exit is confirmed',
    async () => {
      const f = await assistantFixture({ timeoutMs: kind === 'timeout' ? 50 : 2000, closeMs: 20 })
      const resume = latch()
      let cancelled = false
      f.authority.generate = async exec => {
        exec.loaded()
        exec.signal.addEventListener(
          'abort',
          () => {
            cancelled = true
          },
          { once: true },
        )
        await resume.wait
        await exec.delta('too late')
        return []
      }
      try {
        await f.act(await f.sessions.open(owner, request), { kind: 'send', question: 'stop in time' })
        await waitFor(() => f.sent.length > 0)
        if (kind !== 'timeout') await f.act(f.read(), { kind, replyId: f.read().reply!.id })
        await waitFor(() => f.read().phase === 'failed')
        assert.equal(cancelled, true)
        assert.equal(f.admission.resourceStatus().requests, 1)
        assert.ok(f.admission.resourceStatus().residents.some(row => row.unconfirmed))
        assert.match(f.read().error, /退出/)
        if (kind === 'clear') {
          assert.equal(f.read().reply, null)
          assert.deepEqual(f.read().attachments, [])
        } else assert.equal(f.read().reply!.question, 'stop in time')
      } finally {
        resume.resolve()
      }
      await waitFor(
        () => f.admission.resourceStatus().residentBytes === 0 && f.admission.resourceStatus().requests === 0,
      )
      if (kind === 'clear') {
        await waitFor(() => f.read().phase === 'idle')
        assert.equal(f.read().error, '')
      } else {
        assert.equal(f.read().phase, 'failed')
        assert.match(f.read().error, /已确认.*已退出/)
        assert.equal(f.read().reply!.text, '')
      }
    },
  )
}
