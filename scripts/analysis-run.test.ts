import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import {
  runAnalysis,
  type AnalysisInput,
  type AnalysisPorts,
  type FieldRequest,
  type FieldInspection,
  type PhysicalReading,
} from '../src/main/background-analysis/analysis-run'
import type { AnalysisField } from '../src/main/background-analysis/analysis-fields'

const bytes = new Uint8Array([1, 2, 3])
const hash = (input: string | Uint8Array) => createHash('sha256').update(input).digest('hex')
const input: AnalysisInput = {
  libraryIdentity: 'lib',
  generation: 'generation',
  sessionToken: 'session',
  assetId: 'id',
  assetRevision: 'r1',
  previewGeneration: 'p1',
  view: 'complete',
  coverage: 'whole',
  preprocessing: 'rgb-fit-1024',
  inputSha256: hash(bytes),
  modelSha256: hash('model and projector and engine'),
  authorization: 'permission-03',
  recipe: 'fixture-v1',
}
const values = { tags: ['海报'], caption: '蓝色海报', text: { state: 'read', text: 'JULY' }, style: ['现代主义'] }
const fields: AnalysisField[] = ['tags', 'caption', 'text']
const answer = (requested: readonly AnalysisField[], finish_reason = 'stop') => ({
  choices: [
    { finish_reason, message: { content: JSON.stringify(Object.fromEntries(requested.map(f => [f, values[f]]))) } },
  ],
})
function fixture(requested: AnalysisField[] = fields) {
  const controllers = requested.map(() => new AbortController())
  const source = new AbortController()
  const calls: PhysicalReading[] = [],
    saved: string[] = []
  const state = new Map<string, FieldInspection>()
  const requests: FieldRequest[] = requested.map((field, i) => ({
    input: { ...input },
    field,
    id: 'logical-' + i,
    signal: controllers[i].signal,
  }))
  const ports: AnalysisPorts = {
    inspect: async r => state.get(r.id) ?? 'needed',
    read: async () => bytes,
    invoke: async q => {
      calls.push(q)
      return answer(q.fields)
    },
    commit: async (r, result) => {
      assert.equal(result.field, r.field)
      saved.push(r.id)
      state.set(r.id, 'stored')
      return 'stored'
    },
  }
  return {
    requests,
    controllers,
    source,
    calls,
    saved,
    state,
    ports,
    run: (combined = true, retryMissing = true) =>
      runAnalysis(requests, ports, { combined, retryMissing, signal: source.signal }),
  }
}

test('the independent baseline costs one call per requested field and leaves the current per-item results reusable', async () => {
  const f = fixture([...fields, 'style'])
  const result = await f.run(false)
  assert.equal(result.calls.length, 4)
  assert.equal(result.results.length, 4)
  assert.deepEqual(
    result.results.map(r => r.status),
    ['stored', 'stored', 'stored', 'stored'],
  )
  assert.deepEqual(
    f.calls.map(q => q.fields),
    [['tags'], ['caption'], ['text'], ['style']],
  )
  assert.deepEqual(
    f.saved,
    f.requests.map(r => r.id),
  )
  assert.equal((await f.run(false)).calls.length, 0)
})

test('three approved requests share one physical read and keep three independent receipts', async () => {
  const f = fixture()
  const report = await f.run()
  assert.equal(f.calls.length, 1)
  assert.equal(report.calls.length, 1)
  assert.deepEqual(
    report.calls[0].requestIds,
    f.requests.map(r => r.id),
  )
  assert.deepEqual(f.calls[0].fields, fields)
  assert.equal(report.calls[0].id, f.calls[0].id)
  assert.deepEqual(
    report.results.map(r => r.status),
    ['stored', 'stored', 'stored'],
  )
  assert.deepEqual(
    f.saved,
    f.requests.map(r => r.id),
  )
  assert.ok(!f.calls[0].prompt.includes('style'))
})

test('each incompatible source, view, policy, recipe or artifact partitions an otherwise eligible read', async () => {
  for (const key of Object.keys(input) as (keyof AnalysisInput)[]) {
    const f = fixture()
    if (key === 'coverage') f.requests[1].input.coverage = 'partial'
    else
      f.requests[1].input[key] =
        key === 'inputSha256' ? hash('different') : key === 'modelSha256' ? hash('other') : input[key] + '2'
    f.ports.read = async src => (src.inputSha256 === input.inputSha256 ? bytes : Buffer.from('different'))
    const report = await f.run()
    assert.deepEqual(
      report.calls.map(c => c.requestIds),
      [['logical-0', 'logical-2'], ['logical-1']],
      key,
    )
  }
})

test('one removed field before dispatch never enters a prompt, even if it was authorized when queued', async () => {
  const f = fixture()
  f.ports.read = async () => {
    f.controllers[2].abort()
    return bytes
  }
  const report = await f.run()
  assert.deepEqual(
    f.calls.map(q => q.fields),
    [['tags', 'caption']],
  )
  assert.doesNotMatch(f.calls[0].prompt, /OCR|转录|"text"/)
  assert.equal(report.results[2].status, 'cancelled')
})

test('cancelling one consumer during the call preserves the other commits, cancelling all aborts computation', async () => {
  for (const all of [false, true]) {
    const f = fixture()
    let aborted = false
    f.ports.invoke = async q => {
      f.calls.push(q)
      q.signal.addEventListener('abort', () => {
        aborted = true
      })
      f.controllers[2].abort()
      if (all) {
        f.controllers[0].abort()
        f.controllers[1].abort()
      }
      return answer(q.fields)
    }
    const report = await f.run()
    assert.equal(aborted, all)
    assert.equal(report.calls.length, 1)
    assert.deepEqual(f.saved, all ? [] : ['logical-0', 'logical-1'])
    assert.equal(report.results[2].status, 'cancelled')
  }
})

test('a source change during reading invalidates all unpublished fields and stops outstanding work', async () => {
  const f = fixture()
  let interrupted = false
  f.ports.invoke = async q => {
    f.source.abort()
    interrupted = q.signal.aborted
    return answer(q.fields)
  }
  const report = await f.run()
  assert.ok(interrupted)
  assert.deepEqual(f.saved, [])
  assert.deepEqual(
    report.results.map(r => r.status),
    ['cancelled', 'cancelled', 'cancelled'],
  )
})

test('mismatched input bytes never run, including a mutation while checking authority', async () => {
  for (const late of [false, true]) {
    const f = fixture()
    const material = bytes.slice()
    let ready = false
    f.ports.read = async () => {
      ready = true
      return late ? material : Buffer.from('other')
    }
    f.ports.inspect = async () => {
      if (ready) material[0] = 0
      return 'needed'
    }
    const report = await f.run()
    if (f.calls.length) assert.equal(hash(f.calls[0].image), input.inputSha256)
    else assert.ok(report.results.every(r => r.status === 'stale'))
    if (!late) assert.equal(f.calls.length, 0)
  }
})

test('a partial reply retries the omitted field once and accounts for the second call separately', async () => {
  const f = fixture()
  f.ports.invoke = async q => {
    f.calls.push(q)
    return answer(f.calls.length === 1 ? ['tags', 'text'] : q.fields)
  }
  const report = await f.run()
  assert.deepEqual(
    f.calls.map(q => q.fields),
    [fields, ['caption']],
  )
  assert.ok(report.calls[1].retry)
  assert.notEqual(report.calls[0].id, report.calls[1].id)
  assert.equal(new Set(f.saved).size, 3)
  assert.equal(f.saved.length, 3)
  const g = fixture()
  g.ports.invoke = async () => answer(['tags', 'text'])
  const noRetry = await g.run(true, false)
  assert.equal(noRetry.calls.length, 1)
  assert.equal(noRetry.results[1].status, 'missing')
})

test('truncation or unknown execution never triggers another physical call', async () => {
  for (const unknown of [false, true]) {
    const f = fixture()
    f.ports.invoke = async q => {
      if (unknown) throw Error('connection')
      return answer(q.fields, 'length')
    }
    const report = await f.run()
    assert.equal(report.calls.length, 1)
    assert.equal(f.saved.length, 0)
    assert.ok(report.results.every(r => r.status === (unknown ? 'unknown' : 'invalid')))
  }
})

test('after an interrupted write, a stored tag and user-edited text survive reopening, only a missing caption is sent', async () => {
  const f = fixture()
  const commit = f.ports.commit
  f.ports.commit = async (...args) => {
    const result = await commit(...args)
    f.source.abort()
    return result
  }
  const first = await f.run()
  assert.equal(first.calls.length, 1)
  assert.deepEqual(f.saved, ['logical-0'])
  const g = fixture()
  for (const [key, status] of f.state) g.state.set(key, status)
  g.state.set('logical-2', 'human')
  const second = await g.run()
  assert.deepEqual(
    g.calls.map(q => q.fields),
    [['caption']],
  )
  assert.deepEqual(
    second.results.map(r => r.status),
    ['stored', 'stored', 'human'],
  )
  assert.deepEqual(g.saved, ['logical-1'])
})

test('a lost receipt is read back, uncertain and edited fields never retried or overwritten', async () => {
  const f = fixture()
  const commit = f.ports.commit
  f.ports.commit = async (...args) => {
    if (args[0].field === 'tags') await commit(...args)
    throw Error('response lost')
  }
  f.ports.invoke = async q => {
    f.state.set('logical-2', 'human')
    return answer(q.fields)
  }
  const result = await f.run()
  assert.deepEqual(
    result.results.map(r => r.status),
    ['stored', 'unknown', 'human'],
  )
  assert.equal(result.calls.length, 1)
  assert.deepEqual(f.saved, ['logical-0'])
  f.state.set('logical-1', 'unknown')
  assert.equal((await f.run()).calls.length, 0)
})

test('a revocation or cancellation arriving during a peer inspection must be reflected at dispatch', async () => {
  const f = fixture()
  let read = false
  f.ports.read = async () => {
    read = true
    return bytes
  }
  f.ports.inspect = async r => {
    if (read && r.field === 'text') f.controllers[0].abort()
    return 'needed'
  }
  const result = await f.run()
  assert.deepEqual(
    f.calls.map(q => q.fields),
    [['caption', 'text']],
  )
  assert.equal(result.results[0].status, 'cancelled')
})

test('a retry is isolated, limited to one and withdrawn when the gap becomes inapplicable', async () => {
  for (const filled of [true, false]) {
    const f = fixture()
    f.ports.invoke = async q => {
      f.calls.push(q)
      if (filled) f.state.set('logical-2', 'human')
      return answer(q.fields.filter(field => field !== 'text'))
    }
    const result = await f.run()
    assert.equal(result.calls.length, filled ? 1 : 2)
    assert.equal(result.results[2].status, filled ? 'human' : 'missing')
    if (!filled) assert.deepEqual(result.calls[1].requestIds, ['logical-2'])
  }
})

test('no authorized selection, no calls; malformed assignments cannot partly execute', async () => {
  const f = fixture([])
  assert.deepEqual(await f.run(), { calls: [], results: [] })
  const g = fixture()
  g.requests[2].input.authorization = ''
  await assert.rejects(g.run(), /IDENTITY/)
  assert.equal(g.calls.length, 0)
  const h = fixture()
  h.requests[2].id = h.requests[1].id
  await assert.rejects(h.run(), /REQUEST_REUSED/)
  assert.equal(h.calls.length, 0)
})

test('the provider token count belongs to the physical call, missing usage stays unknown', async () => {
  const f = fixture()
  f.ports.invoke = async q => ({ ...answer(q.fields), usage: { prompt_tokens: 480, completion_tokens: 34 } })
  const result = await f.run()
  assert.deepEqual(
    result.calls.map(c => c.usage),
    [{ source: 'unpriced', inputTokens: 480, outputTokens: 34, costEstimateUsd: null }],
  )
  assert.deepEqual(
    result.results.map(r => r.callIds),
    Array(3).fill([result.calls[0].id]),
  )
  const repeat = await f.run()
  assert.ok(repeat.results.every(r => r.callIds.length === 0))
  assert.equal((await fixture().run()).calls[0].usage, undefined)
})

test('late changes to dispatch inputs do not alter a queued job or add a field', async () => {
  const f = fixture()
  const promise = f.run()
  f.requests[0].input.view = 'not approved'
  f.requests[1].field = 'style'
  const report = await promise
  assert.deepEqual(f.calls[0].fields, fields)
  assert.equal(f.calls[0].input.view, 'complete')
  assert.ok(report.results.every(r => r.status === 'stored'))
})

test('one unreadable receipt is not treated as a missing answer', async () => {
  const f = fixture()
  f.ports.inspect = async r => {
    if (r.field === 'text') throw Error('offline')
    return 'needed'
  }
  const result = await f.run()
  assert.deepEqual(
    f.calls.map(q => q.fields),
    [['tags', 'caption']],
  )
  assert.equal(result.results[2].status, 'unknown')
})

test('a cancellation in the final asynchronous authority check cannot cross dispatch or commit', async () => {
  for (const phase of ['dispatch', 'commit']) {
    const f = fixture(['tags', 'caption'])
    let read = false,
      invoked = false
    f.ports.read = async () => {
      read = true
      return bytes
    }
    f.ports.invoke = async q => {
      invoked = true
      f.calls.push(q)
      return answer(q.fields)
    }
    f.ports.inspect = async r => {
      if (
        (phase === 'dispatch' && read && !invoked && r.field === 'caption') ||
        (phase === 'commit' && invoked && r.field === 'tags')
      ) {
        queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => f.controllers[0].abort())))
      }
      return 'needed'
    }
    const report = await f.run()
    assert.deepEqual(f.calls[0].fields, phase === 'dispatch' ? ['caption'] : ['tags', 'caption'])
    assert.deepEqual(f.saved, ['logical-1'])
    assert.equal(report.results[0].status, 'cancelled')
  }
})

test('a tags-only rerun cannot request transcription, style or caption, even after an omitted field', async () => {
  const f = fixture(['tags'])
  f.ports.invoke = async q => {
    f.calls.push(q)
    return answer([])
  }
  const report = await f.run()
  assert.deepEqual(
    f.calls.map(q => q.fields),
    [['tags'], ['tags']],
  )
  assert.equal(report.results[0].status, 'missing')
  assert.deepEqual(
    report.results[0].callIds,
    report.calls.map(c => c.id),
  )
  assert.ok(f.calls.every(q => !/"text"|"style"|"caption"/.test(q.prompt)))
})

test('partial coverage can neither declare an empty image nor replace a full transcription', async () => {
  for (const reading of [values.text, { state: 'empty', text: '' }]) {
    const f = fixture()
    for (const r of f.requests) r.input.coverage = 'partial'
    f.ports.invoke = async () => ({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: JSON.stringify({ tags: values.tags, caption: values.caption, text: reading }) },
        },
      ],
    })
    const outcome = await f.run()
    assert.deepEqual(f.saved, ['logical-0', 'logical-1'])
    assert.equal(outcome.results[2].status, 'incomplete')
    assert.equal(outcome.calls.length, 1)
  }
})
