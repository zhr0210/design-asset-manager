import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analysisPrompt, decodeAnalysis, type AnalysisField } from '../src/main/background-analysis/analysis-fields'
import { parseCaption } from '../src/main/visual-ai/caption-recipe'
import { parseIndependentTags } from '../src/main/independent-tags/tag-recipe'

export const envelope = (value: unknown, reason = 'stop') => ({
  choices: [{ finish_reason: reason, message: { content: JSON.stringify(value) } }],
})
const all: AnalysisField[] = ['tags', 'caption', 'style', 'text']
const answer = {
  tags: [' Ａ ', 'a', '海报'],
  caption: '  明亮的几何图形  ',
  style: ['平面设计'],
  text: { state: 'read', text: ' JULY\nPIER 09 ' },
}

test('the prompt and single-field recipe mention only the requested outputs', () => {
  for (const field of all) {
    const prompt = analysisPrompt([field])
    assert.ok(prompt.includes('"' + field + '"'))
    for (const other of all.filter(name => name !== field)) assert.ok(!prompt.includes('"' + other + '"'))
    const result = decodeAnalysis([field], envelope({ [field]: answer[field] }))
    assert.equal(result.length, 1)
    assert.equal(result[0].status, 'valid')
  }
  assert.doesNotMatch(analysisPrompt(['tags']), /OCR|转录|逐字|描述|风格/)
  assert.throws(() => analysisPrompt([]))
  assert.throws(() => analysisPrompt(['text', 'text']))
  assert.throws(() => analysisPrompt(['notes' as AnalysisField]))
})

test('an authorized response keeps suggestions separate from a description and preserves visible text', () => {
  assert.deepEqual(decodeAnalysis(all, envelope(answer)), [
    { field: 'tags', status: 'valid', value: parseIndependentTags(envelope({ tags: answer.tags })) },
    { field: 'caption', status: 'valid', value: parseCaption(envelope({ caption: answer.caption })) },
    { field: 'style', status: 'valid', value: ['平面设计'] },
    { field: 'text', status: 'valid', value: answer.text },
  ])
  assert.deepEqual(
    decodeAnalysis(['tags', 'caption', 'text'], envelope({ tags: answer.tags, caption: ' '.repeat(47) })),
    [
      { field: 'tags', status: 'valid', value: ['Ａ', '海报'] },
      { field: 'caption', status: 'invalid' },
      { field: 'text', status: 'missing' },
    ],
  )
  assert.deepEqual(
    decodeAnalysis(
      all,
      envelope({ tags: 42, caption: '确有文字', style: ['a', 'b', 'c', 'd', 'e'], text: null }),
    ).map(v => v.status),
    ['invalid', 'valid', 'invalid', 'invalid'],
  )
})

test('no text needs an explicit complete empty observation, never a damaged field or invented coordinates', () => {
  const empty = { state: 'empty', text: '' }
  assert.deepEqual(decodeAnalysis(['text'], envelope({ text: empty })), [
    { field: 'text', status: 'valid', value: empty },
  ])
  for (const text of [
    '',
    null,
    {},
    { state: 'empty', text: ' ' },
    { state: 'read', text: ' ' },
    { ...empty, confidence: 1 },
    { ...empty, boxes: [] },
    { state: 'read', text: 'a'.repeat(16001) },
    { state: 'read', text: 'A\u0000B' },
  ]) {
    assert.deepEqual(decodeAnalysis(['text'], envelope({ text })), [{ field: 'text', status: 'invalid' }])
  }
  for (const text of ['', '片段']) {
    assert.deepEqual(decodeAnalysis(['text'], envelope({ text: { state: 'partial', text } })), [
      { field: 'text', status: 'incomplete' },
    ])
  }
})

test('refusals, unrequested fields, tool requests, omitted finish status and truncated envelopes cannot authorize any field', () => {
  const ok = envelope(answer).choices[0]
  for (const value of [
    null,
    {},
    envelope({ tags: [], notes: 'not requested' }),
    { choices: [ok, ok] },
    envelope(answer, 'length'),
    { choices: [{ message: ok.message }] },
    { choices: [{ ...ok, message: { ...ok.message, refusal: 'no' } }] },
    { choices: [{ ...ok, message: { ...ok.message, tool_calls: [{}] } }] },
    { choices: [{ ...ok, message: { content: '{"tags":[], "text":' } }] },
    {
      choices: [
        { ...ok, message: { content: '{"tags":[], "text":{"state":"partial","state":"empty","text":""}}' } },
      ],
    },
  ])
    assert.throws(() => decodeAnalysis(all, value))
  assert.throws(() => decodeAnalysis(['tags'], envelope(answer)))
  assert.throws(() => decodeAnalysis(['tags'], envelope({ tags: [], colors: ['#000'] })))
})
