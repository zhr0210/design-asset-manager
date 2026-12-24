import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { assistantBundle } from '../src/main/assistant/assistant-catalog'
import {
  trialOrder,
  makeTrials,
  trialInput,
  judgeTrial,
  control,
  collectChat,
  parseOptions,
} from './assistant-trials'

await test('the three interleaved blocks keep the identities distinct and omit unrequested larger quants', () => {
  assert.deepEqual(trialOrder('Splash', false), [
    'UD-IQ2_S',
    'UD-IQ3_XXS',
    'UD-IQ3_XXS',
    'UD-IQ2_S',
    'UD-IQ2_S',
    'UD-IQ3_XXS',
  ])
  assert.equal(trialOrder('Splash', true).length, 12)
  assert.deepEqual(trialOrder('Strata', false).slice(0, 3), ['UD-IQ3_XXS', 'UD-IQ4_XS', 'UD-IQ2_S'])
  assert.ok(trialOrder('Strata', false).every(q => !q.includes('GSQ')))
  const inputs = trialOrder('Strata', false).map(q => assistantBundle('Strata', q))
  assert.equal(inputs.filter(x => !x.standard).length, 3)
  assert.equal(new Set(inputs.map(x => x.fingerprint)).size, 3)
})
await test('only explicit offline inputs and generated data. The model directory cannot change identity or destination', () => {
  for (const args of [
    [],
    ['--host', 'https://example.test'],
    ['--controlled', '--device'],
    ['--verify', 'Qwen', '/tmp'],
    ['--verify', 'GSQ-RCO-IQ2_S', 'dir'],
    ['--verify', 'UD-IQ3_XXS', 'dir', 'strata'],
  ])
    assert.throws(() => parseOptions(args))
  assert.deepEqual(parseOptions(['--device']), { mode: 'device' })
  assert.deepEqual(parseOptions(['--controlled']), { mode: 'controlled' })
  assert.deepEqual(parseOptions(['--verify', 'UD-IQ3_XXS', 'inputs']), {
    mode: 'verify',
    root: 'inputs',
    quant: 'UD-IQ3_XXS',
  })
})
const probes = await makeTrials()
await test('two posters differ only at small print, a separate code pair is held out, only ordered image content leaves the guide', async () => {
  assert.equal(probes.length, 10)
  const [single, second, ab, ba, tools, hold1, hold2, holdAB, holdBA, heldTools] = probes
  assert.equal(single.images.length, 1)
  assert.deepEqual(ab.images, [...single.images, ...second.images])
  assert.deepEqual(ba.images, [...second.images, ...single.images])
  assert.deepEqual(holdAB.images, [...hold1.images, ...hold2.images])
  assert.deepEqual(holdBA.images, [...hold2.images, ...hold1.images])
  assert.deepEqual(tools.images, ab.images)
  assert.deepEqual(heldTools.images, holdAB.images)
  const set = new Set(probes.flatMap(x => x.codes))
  assert.equal(set.size, 4)
  const pixels = await Promise.all(
    ab.images.map(image => sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true })),
  )
  assert.equal(pixels[0].info.width, 960)
  let diffs = 0
  const [{ data: a, info }, { data: b }] = pixels
  for (let i = 0; i < a.length; i++)
    if (a[i] !== b[i]) {
      diffs++
      const xy = Math.floor(i / info.channels)
      assert.ok(xy % info.width > 770 && Math.floor(xy / info.width) > 560)
    }
  assert.ok(diffs > 100)
  for (const q of probes) {
    const w = trialInput(q, 'UD-IQ3_XXS')
    const content = w.messages[0].content
    assert.equal(content.filter(c => c.type === 'image_url').length, q.codes.length)
    assert.equal(w.stream, true)
    assert.equal(w.temperature, 0)
    assert.equal(w.seed, 3711)
    assert.equal(w.max_tokens, 320)
    assert.equal(w.model, 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ3_XXS')
    for (const v of set) assert.ok(!content.find(c => c.type === 'text')!.text!.includes(v))
    assert.equal(w.tools?.length ?? 0, q.kind === 'tools' ? 4 : 0)
  }
})
await test('wrong order, empty answers, injected fields and failed stream evidence cannot pass as model results', () => {
  for (const p of probes) {
    const reply = control(p)
    const good = judgeTrial(p, reply)
    assert.equal(good.details, true)
    assert.equal(good.stream, true)
    assert.equal(good.tools, p.kind === 'tools' ? true : null)
    assert.equal(judgeTrial(p, { ...reply, text: '' }).details, false)
    assert.equal(judgeTrial(p, { ...reply, text: '拒答' }).details, false)
    assert.equal(judgeTrial(p, { ...reply, firstMs: null }).stream, false)
    assert.equal(judgeTrial(p, { ...reply, firstMs: reply.totalMs + 2 }).stream, false)
    if (p.codes.length > 1) {
      assert.equal(
        judgeTrial(p, { ...reply, text: control({ ...p, codes: [...p.codes].reverse() }).text }).details,
        false,
      )
    }
    if (p.kind === 'tools') {
      for (const tools of [
        [],
        [{ kind: 'read', index: 3 }],
        [...reply.tools, { kind: 'remove', index: 1 }],
        reply.tools.map(t => ({ ...t, folder: 'private' })),
        reply.tools.map(t => (t.kind === 'draft' ? { ...t, index: 1 } : t)),
      ]) {
        const review = judgeTrial(p, { ...reply, tools })
        assert.equal(review.details, true)
        assert.equal(review.tools, false)
      }
    }
  }
})
await test('incremental chat packets preserve Chinese content, tool parameters and explicit finish, invalid or truncated streams stop', async () => {
  const event = (delta: object, finish_reason: string | null = null) =>
    'data: ' + JSON.stringify({ model: 'candidate', choices: [{ index: 0, delta, finish_reason }] }) + '\r\n\r\n'
  const fragments =
    event({ role: 'assistant' }) +
    event({ content: '图一' }) +
    event({ content: '黄色' }) +
    event({
      tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'locate', arguments: '{"ind' } }],
    }) +
    event({ tool_calls: [{ index: 0, function: { arguments: 'ex":2}' } }] }) +
    event({}, 'tool_calls')
  const end = 'data: [DONE]\n\n'
  async function* parts(value: string) {
    for (const byte of Buffer.from(value)) yield Buffer.from([byte])
  }
  const got = await collectChat(
    parts(fragments + end),
    'candidate',
    performance.now(),
    new AbortController().signal,
  )
  assert.deepEqual(got.tools, [{ kind: 'locate', index: 2 }])
  assert.equal(got.text, '图一黄色')
  assert.equal(got.chunks, 2)
  for (const b of [
    fragments,
    fragments.replace('candidate', 'other') + end,
    event({}, 'length') + end,
    fragments.replace('"finish_reason":"tool_calls"', '"finish_reason":"length"') + end,
    event({ content: 'stopped early' }) + end,
    fragments.replace('locate', 'write') + end,
    fragments.replace(JSON.stringify('ex":2}'), JSON.stringify('ex":2,"kind":"read"}')) + end,
    fragments + end + event({ content: 'late' }),
  ])
    await assert.rejects(collectChat(parts(b), 'candidate', performance.now(), new AbortController().signal))
  const cut = await collectChat(parts(event({ content: '写到一半' }, 'length') + end), 'candidate', performance.now(), new AbortController().signal)
  assert.deepEqual([cut.text, cut.truncated], ['写到一半', true], 'an answer cut at the length limit is kept and marked')
  await assert.rejects(collectChat(parts(fragments + end), 'candidate', performance.now(), AbortSignal.abort()))
})

import {
  requestSplash,
  inspectInputs,
  validateLaunch,
  limitsFor,
  trialCommands,
} from './test-support/assistant-splash'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const GiB = 1024 ** 3
const d = {
  platform: 'darwin' as const,
  arch: 'arm64',
  version: '26.4',
  processor: 'Apple M4',
  memory: 24 * GiB,
  devices: [],
}
await test('no Splash trial before OS, chip, free RAM, disk, exact archives and weights are checked', async t => {
  const home = await mkdtemp(join(tmpdir(), 'proof-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const set = await inspectInputs(d, 'UD-IQ2_S', home, new AbortController().signal)
  assert.equal(set.archives.length, 1)
  assert.equal(set.archives[0].state, 'missing')
  assert.equal(set.files.length, 5)
  assert.equal(set.files.filter(f => f.state === 'missing').length, 5)
  assert.equal(JSON.stringify(set).includes(home), false)
  assert.throws(() => validateLaunch(set))
  const incompatible = await inspectInputs(
    { ...d, processor: 'Apple M2 Max' },
    'UD-IQ2_S',
    home,
    new AbortController().signal,
  )
  assert.throws(() => validateLaunch(incompatible), /M3/)
  assert.throws(() => limitsFor(4 * GiB, 24 * GiB, 200 * GiB, 30 * GiB))
  assert.throws(() => limitsFor(23 * GiB, 24 * GiB, 15 * GiB, 30 * GiB))
  const limits = limitsFor(20 * GiB, 24 * GiB, 200 * GiB, 30 * GiB)
  assert.ok(limits.maxMemory <= 15 * GiB)
  const args = trialCommands(assistantBundle('Splash', 'UD-IQ2_S'), limits, home)
  assert.ok(args.includes('--offline') && args.includes('--mmproj') && args.includes('--draft-model'))
  assert.equal(args[args.indexOf('--max-concurrent-requests') + 1], '1')
  assert.ok(args.includes('unix:' + join(home, 'engine.sock')))
  assert.ok(!args.includes('--port'))
  assert.throws(() => trialCommands(assistantBundle('Strata', 'UD-IQ2_S'), limits, home))
  await writeFile(join(home, 'splash-1.7.6-arm64-macos26.tar.gz'), 'untrusted binary')
  assert.equal(
    (await inspectInputs(d, 'UD-IQ2_S', home, new AbortController().signal)).archives[0].state,
    'mismatch',
  )
})
await test(
  'local trial transport checks model identity, scores streaming and rejects redirects, stalled or malformed data',
  { skip: process.platform === 'win32' },
  async t => {
    const root = await mkdtemp(join(tmpdir(), 'as-'))
    const socket = join(root, 'engine.sock')
    let mode = 'stream'
    const model = 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ3_XXS'
    const server = createServer(async (req, res) => {
      let data = ''
      for await (const part of req) data += part
      if (req.url === '/v1/models')
        return res.end(
          JSON.stringify({
            data: [{ id: mode === 'wrong' ? 'foreign' : model, input_modalities: ['text', 'image'] }],
          }),
        )
      if (req.url === '/status')
        return res.end(JSON.stringify({ disk: { read_bytes: 999 }, memory_actual: { peak_bytes: 345 } }))
      if (req.url !== '/v1/chat/completions' || req.method !== 'POST' || JSON.parse(data).model !== model) {
        res.writeHead(400)
        return res.end()
      }
      if (mode === 'hang') return
      if (mode === 'redirect') {
        res.writeHead(302, { Location: '/invalid' })
        return res.end()
      }
      res.writeHead(200, { 'content-type': mode === 'malformed' ? 'text/plain' : 'text/event-stream' })
      for (const content of ['图', '号'])
        res.write(
          'data: ' +
            JSON.stringify({
              model,
              choices: [{ index: 0, delta: { content }, finish_reason: content === '号' ? 'stop' : null }],
            }) +
            '\n\n',
        )
      res.end('data: [DONE]\n\n')
    })
    t.after(async () => {
      server.closeAllConnections()
      await new Promise<void>(r => server.close(() => r()))
      await rm(root, { recursive: true, force: true })
    })
    await new Promise<void>((r, j) => {
      server.once('error', j)
      server.listen(socket, r)
    })
    const api = requestSplash(root, model, new AbortController().signal)
    await api.requireVision()
    assert.equal((await api.status()).peakMetal, 345)
    const send = (signal = new AbortController().signal) => api.send(trialInput(probes[0], 'UD-IQ3_XXS'), signal)
    assert.equal((await send()).text, '图号')
    mode = 'wrong'
    await assert.rejects(api.requireVision())
    for (mode of ['redirect', 'malformed', 'hang']) await assert.rejects(send(AbortSignal.timeout(150)))
  },
)
