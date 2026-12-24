import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compactTextView, miniCpmInstruction, orientTextView } from '../src/main/background-analysis/minicpm'
import { decodeAnalysis } from '../src/main/background-analysis/analysis-fields'
import { analysisOutputSchema } from '../src/main/visual-ai/analysis-output-contract'
import sharp from 'sharp'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { analysisPanel } from './test-support/analysis-panel'
import { measurePanel, trialOrder, controlResponse } from './test-support/analysis-probe'
import { checkSplit, strata } from './test-support/analysis-score'
import { inspectFiles } from './test-support/retrieval-packages'
import { profiles, parseProbeArguments } from './test-support/analysis-gguf'

const panel = await analysisPanel()
const signal = new AbortController().signal

test('the development panel is pixel-only and includes two editions differing only in the month', async () => {
  checkSplit(panel)
  assert.ok(panel.every(s => s.partition === 'development'))
  for (const layer of strata)
    assert.ok(
      panel.some(s => s.stratum.includes(layer)),
      layer,
    )
  const [a, b] = panel
  assert.equal(a.series, b.series)
  assert.equal(a.truth.text, 'TIDAL\nJUNE')
  assert.equal(b.truth.text, 'TIDAL\nJULY')
  assert.notEqual(a.inputSha256, b.inputSha256)
  const top = async (image: Buffer) =>
    sharp(image).extract({ left: 0, top: 0, width: 400, height: 540 }).raw().toBuffer()
  assert.deepEqual(await top(a.image), await top(b.image))
  for (const item of panel) {
    assert.match(item.id, /^s\d+$/)
    const meta = await sharp(item.image).metadata()
    assert.equal(meta.format, 'png')
    assert.equal(meta.channels, 3)
    assert.ok(!meta.exif && !meta.xmp && !meta.iptc && !meta.icc)
  }
  assert.ok(panel.some(row => !row.complete))
})

test('controlled A/B trials keep identical inputs, meter retries and never grant performance or quality credit', async () => {
  const sample = panel.slice(0, 3)
  const seen: string[] = []
  for (const combined of [false, true]) {
    const result = await measurePanel(sample, {
      combined,
      signal,
      modelSha256: 'a'.repeat(64),
      invoke: async q => {
        assert.doesNotMatch(q.prompt, /july|june|tidal|\.png|\.jpg/i)
        seen.push(q.input.inputSha256)
        return controlResponse(q)
      },
    })
    assert.equal(result.logical, 9)
    assert.equal(result.calls.length, combined ? 6 : 9)
    assert.equal(result.retries, combined ? 3 : 0)
    assert.equal(result.accepted, 9)
    assert.equal(result.scores.images, 3)
    assert.equal(result.calls.filter(call => call.usage).length, 0)
    assert.equal(result.captionFactErrorRate, null)
    assert.equal(result.editMs, null)
    assert.equal(result.releaseQualified, false)
    assert.equal(new Set(seen).size, 3)
  }
  assert.deepEqual(trialOrder(), ['A', 'A', 'A', 'A', 'B', 'B', 'A', 'A', 'B', 'B', 'A', 'A', 'B', 'B', 'A'])
})

test('a partial view is not a complete negative and errors stay in the denominator', async () => {
  const partial = panel.find(s => !s.complete)!
  const result = await measurePanel([partial], {
    combined: true,
    signal,
    modelSha256: 'a'.repeat(64),
    invoke: async () => ({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({ text: { state: 'empty', text: '' }, tags: ['版式'], caption: '浅色背景。' }),
          },
        },
      ],
    }),
  })
  assert.equal(result.accepted, 2)
  assert.equal(result.scores.incompleteText, 1)
  assert.equal(result.scores.characterErrorRate, 1)
  assert.equal(result.samples[0].observation.reading, undefined)
  assert.equal(result.samples[0].results.find(r => r.field === 'text')?.status, 'incomplete')
})

test('no implicit weights, arbitrary commands, endpoints, loose file names or profile substitution', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dam-analysis-'))
  try {
    assert.deepEqual(parseProbeArguments([]), { kind: 'not-configured' })
    assert.deepEqual(parseProbeArguments(['--controlled']), { kind: 'controlled' })
    for (const a of [
      ['--controlled', dir],
      ['--f16', 'relative', dir],
      ['--q4', 'https://foo', dir],
      ['--model', dir, dir],
      ['--f16', dir, dir, '--controlled'],
    ])
      assert.throws(() => parseProbeArguments(a))
    assert.equal(profiles.q4[1].sha256, profiles.f16[1].sha256)
    assert.notEqual(profiles.q4[0].sha256, profiles.f16[0].sha256)
    for (const ref of [profiles.q4[0], profiles.f16[0], profiles.f16[1]]) {
      const stub = { ...ref, bytes: 1 }
      await fs.writeFile(path.join(dir, ref.name), 'x')
      assert.equal((await inspectFiles([stub], dir, signal)).length, 1)
      await assert.rejects(inspectFiles([ref], dir, signal))
    }
    for (const name of [
      '../../extra.gguf',
      'MiniCPM-V-4_7-1B-Q8_0.gguf',
      'mmproj-model-f16-4x.gguf',
      'mmproj-model-f16.gguf.extra',
    ]) {
      if (!name.includes('/')) await fs.writeFile(path.join(dir, name), 'x')
      await assert.rejects(inspectFiles([{ name, bytes: 1, sha256: 'a'.repeat(64) }], dir, signal))
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('unrequested scores are unavailable, not blank or missed, with the same images at higher resolution', async () => {
  const high = await analysisPanel(4096)
  assert.deepEqual(
    high.map(s => s.sourceSha256),
    panel.map(s => s.sourceSha256),
  )
  assert.ok(high.every(s => s.complete))
  for (const field of ['style', 'text'] as const) {
    const report = await measurePanel(high, {
      combined: false,
      signal,
      modelSha256: 'a'.repeat(64),
      fields: [field],
      invoke: controlResponse,
    })
    assert.equal(report.logical, panel.length)
    assert.equal(report.scores.tagRecall, null)
    assert.equal(report.scores.tagMissing, null)
    if (field === 'style') {
      assert.equal(report.scores.incompleteText, null)
      assert.equal(report.scores.characterErrorRate, null)
      assert.equal(report.byLayer[0].scores.blankMissing, null)
    } else {
      assert.equal(report.scores.incompleteText, 0)
      assert.equal(report.scores.blankFalsePositiveRate, 1)
    }
  }
})

test('Metal analysis is opt-in and restricted to the matched Apple Silicon runtime', () => {
  const root = path.resolve('fixtures')
  const args = ['--q4', root, path.join(root,'llama-b13360-bin-macos-arm64.tar.gz')]
  const metal = [...args, '--metal']
  const optimized = [...args, '--metal-optimized']
  if(process.platform==='darwin' && process.arch==='arm64'){
    assert.deepEqual(parseProbeArguments(optimized), { ...parseProbeArguments(metal), optimized: true })
    assert.deepEqual(parseProbeArguments(metal), {kind:'local',profile:'q4',weights:root,archive:args[2],mode:'separate',metal:true})
  } else {
    assert.throws(() => parseProbeArguments(metal))
    assert.throws(() => parseProbeArguments(optimized))
  }
  assert.throws(() => parseProbeArguments([...metal, '--metal-optimized']))
  assert.throws(()=>parseProbeArguments(['--q4',root,path.join(root,'llama-b11429-bin-macos-arm64.tar.gz'),'--metal']))
  assert.throws(()=>parseProbeArguments([...metal,'--metal']))
  assert.throws(()=>parseProbeArguments([...metal,'--fine']))
})

test('reading schema requires separate state and transcript without coercing partial readings to empty', () => {
  const schema = analysisOutputSchema('analysis-text-v1')
  assert.equal(schema.additionalProperties, false)
  assert.deepEqual(schema.required, ['text'])
  assert.ok('text' in schema.properties)
  const field = schema.properties.text
  assert.ok('properties' in field)
  assert.equal(field.additionalProperties, false)
  assert.deepEqual(field.required, ['state','text'])
  assert.deepEqual(field.properties.state.enum, ['read','empty','partial'])
  assert.equal(field.properties.text.type, 'string')
})

test('the local style contract bounds suggestions and cannot receive factual tags', () => {
  const schema = analysisOutputSchema('analysis-style-v1')
  assert.deepEqual(schema.required, ['style'])
  assert.equal(schema.additionalProperties,false)
  assert.ok('style' in schema.properties)
  assert.equal(schema.properties.style.maxItems,4)
  assert.equal(schema.properties.style.items.maxLength,40)
})

test('text compaction keeps all nonuniform rows, edges, narrow strokes and reading order', async () => {
  const width = 120, height = 2800
  const rgb = Buffer.alloc(width * height * 3, 255)
  for (let y = 1050; y < 1200; y++) rgb[y * width * 3 + 63] = 0
  rgb[0] = 4
  rgb[rgb.length - 1] = 9
  const source = await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer()
  const compact = await compactTextView(source)
  assert.ok(compact)
  const { data, info } = await sharp(compact).raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.width, width)
  assert.ok(info.height <= 1024 && info.height >= 190)
  assert.deepEqual([...data.filter(x => x !== 255)], [4, ...Array(150).fill(0), 9])
  assert.equal(await compactTextView(compact), undefined)
  for (let y = 0; y < height; y++) rgb[y * width * 3 + 33] = 0
  const dense = await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer()
  assert.equal(await compactTextView(dense), undefined)
})

test('the MiniCPM blank branch forces an empty string, literal words survive, and partial stays incomplete', () => {
  const schema = analysisOutputSchema('minicpm-text-v2')
  assert.ok('text' in schema.properties && 'anyOf' in schema.properties.text)
  const [blank, transcript] = schema.properties.text.anyOf
  assert.deepEqual(blank.properties.state.enum, ['empty'])
  assert.deepEqual(blank.properties.text.enum, [''])
  assert.deepEqual(transcript.properties.state.enum, ['read', 'partial'])
  const decode = (state: string, text: string) => decodeAnalysis(['text'], {
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ text: { state, text } }) } }],
  })[0]
  assert.deepEqual(decode('read', 'empty'), { field: 'text', status: 'valid', value: { state: 'read', text: 'empty' } })
  assert.deepEqual(decode('read', 'partial'), { field: 'text', status: 'valid', value: { state: 'read', text: 'partial' } })
  assert.equal(decode('empty', 'empty').status, 'invalid')
  assert.equal(decode('partial', 'abc').status, 'incomplete')
  assert.equal(miniCpmInstruction(['caption']), undefined)
  assert.equal(miniCpmInstruction(['text', 'tags']), undefined)
  assert.doesNotMatch(miniCpmInstruction(['tags'])!, /圆形|波浪|TIDAL|JULY/i)
})

test('an aligned title and subtitle can be read from either side without changing an upright or blank view', async () => {
  const poster = await sharp(Buffer.from(`<svg width="510" height="720" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <g font-family="sans-serif"><text x="58" y="132" font-size="42">HARBOUR</text>
    <text x="58" y="565" font-size="32">MAY</text></g></svg>`)).removeAlpha().png().toBuffer()
  for (const angle of [90, 270]) {
    const sideways = await sharp(poster).rotate(angle).png().toBuffer()
    const aligned = await orientTextView(sideways)
    assert.ok(aligned)
    assert.deepEqual(await sharp(aligned).raw().toBuffer(), await sharp(poster).raw().toBuffer())
  }
  assert.equal(await orientTextView(poster), undefined)
  assert.equal(await orientTextView(panel.find(x => x.stratum.includes('blank'))!.image), undefined)
})

test('optimized MiniCPM uses original pixels only for the corresponding OCR reading, other fields keep their view', async () => {
  const big = await analysisPanel(4096)
  const modelSha256 = '9'.repeat(64)
  const seen: string[] = []
  const result = await measurePanel(panel, {
    optimized: true, originals: big, modelSha256, signal, combined: false,
    async invoke(q) {
      const item = panel.find(x => x.id === q.input.assetId)!
      if (q.input.inputSha256 !== item.inputSha256) {
        assert.deepEqual(q.fields, ['text'])
        assert.equal(q.input.coverage, 'whole')
        assert.equal(q.input.assetRevision, item.sourceSha256)
        seen.push(item.id)
      }
      return controlResponse(q)
    },
  })
  assert.deepEqual(seen, panel.filter(x => x.stratum.includes('long') || x.stratum.includes('rotated')).map(x => x.id))
  assert.equal(result.calls.length, panel.length * 3)
  const partial = panel.find(x => !x.complete)!
  const other = big.find(x => x.id === partial.id)!
  await assert.rejects(measurePanel([partial], {
    optimized: true, originals: [{...other, sourceSha256: '1'.repeat(64)}], modelSha256, signal,
    combined: false, invoke: controlResponse,
  }), /ANALYSIS_CHANGED/)
})

test('orientation of short lines is stable when the image gains blank margins', async () => {
  const title = await sharp(Buffer.from(`<svg width="380" height="440" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <g font-family="sans-serif"><text x="42" y="55" font-size="38">NORTH</text>
    <text x="42" y="390" font-size="33">PORT</text></g></svg>`)).removeAlpha().png().toBuffer()
  for (const right of [0, 500]) {
    const poster = await sharp(title).extend({ right, background: '#fff' }).png().toBuffer()
    const sideways = await sharp(poster).rotate(90).png().toBuffer()
    const oriented = await orientTextView(sideways)
    assert.ok(oriented, 'right margin ' + right)
    assert.deepEqual(await sharp(oriented).raw().toBuffer(), await sharp(poster).raw().toBuffer())
    assert.equal(await orientTextView(poster), undefined)
  }
})
