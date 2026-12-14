import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateReadings, checkSplit, type LabelledItem, type Observation } from './test-support/analysis-score'

const item = (id: string, text: string, tags: string[] = []): LabelledItem => ({
  id,
  series: 'S' + id,
  sourceSha256: id.padStart(64, '0'),
  stratum: [text ? 'mixed' : 'blank'],
  partition: 'development',
  truth: { tags, text },
})
const samples = [item('1', 'A\nA\nB', ['a', 'b']), item('2', 'é 🔵', ['c']), item('3', ''), item('4', '')]
const answers: Observation[] = [
  { id: '1', tags: ['Ａ', 'a', 'x'], reading: { state: 'read', text: 'A\r\nB' } },
  { id: '2', tags: ['c'], reading: { state: 'read', text: 'e\u0301 🔵' } },
  { id: '3', tags: [], reading: { state: 'empty', text: '' } },
  { id: '4', tags: [], reading: { state: 'read', text: 'artifact' } },
]

test('duplicate labels and lines are counted against their own denominators, blank errors are separate', () => {
  const scores = evaluateReadings(samples, answers)
  assert.equal(scores.tagPrecision, 2 / 3)
  assert.equal(scores.tagRecall, 2 / 3)
  assert.equal(scores.characterErrorRate, 2 / 8)
  assert.equal(scores.missingLineRate, 1 / 4)
  assert.equal(scores.blankFalsePositiveRate, 1 / 2)
  assert.equal(scores.incompleteText, 0)
  assert.equal(scores.tagMissing, 0)
  assert.equal(scores.extraLines, 0)
  assert.equal(scores.characters, 8)
})
test('failed, truncated and unobserved answers remain in the sample, missing coverage is not a correct blank', () => {
  const scores = evaluateReadings(samples, [])
  assert.equal(scores.tagMissing, 4)
  assert.equal(scores.incompleteText, 4)
  assert.equal(scores.tagPrecision, null)
  assert.equal(scores.tagRecall, 0)
  assert.equal(scores.characterErrorRate, 1)
  assert.equal(scores.missingLineRate, 1)
  assert.equal(scores.blankFalsePositiveRate, null)
  assert.equal(scores.blankMissing, 2)
  assert.equal(
    evaluateReadings([samples[0]], [{ id: '1', reading: { state: 'read', text: 'B\nA\nA' } }]).missingLineRate,
    1 / 3,
  )
  const extra = evaluateReadings([samples[0]], [{ id: '1', reading: { state: 'read', text: 'A\nA\nB\nB' } }])
  assert.equal(extra.extraLines, 1)
  assert.equal(extra.characterErrorRate, 2 / 5)
})
test('case, punctuation and spaces matter and an OCR false positive cannot become a true negative', () => {
  const score = evaluateReadings([item('5', 'Jul. 1')], [{ id: '5', reading: { state: 'read', text: 'jul1' } }])
  assert.equal(score.characterErrorRate, 3 / 6)
  assert.equal(score.blankFalsePositiveRate, null)
  assert.equal(score.tagRecall, null)
  assert.throws(() => evaluateReadings([samples[0]], answers))
  assert.throws(() => evaluateReadings(samples, [...answers, answers[0]]))
  assert.throws(() => evaluateReadings(samples, [{ id: '3', reading: { state: 'read', text: '' } }]))
})
test('a byte-identical image or another edition of a series cannot cross the blind split', () => {
  const held = { ...item('5', 'MAY'), partition: 'held-out' as const }
  checkSplit([...samples, held])
  assert.throws(() => checkSplit([...samples, { ...held, series: 'S1' }]), /SPLIT/)
  assert.throws(() => checkSplit([...samples, { ...held, sourceSha256: samples[2].sourceSha256 }]), /SPLIT/)
  assert.throws(() => checkSplit([...samples, samples[0]]), /SPLIT/)
})
