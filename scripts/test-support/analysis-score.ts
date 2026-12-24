import type { Reading } from '../../src/main/background-analysis/analysis-fields'

export const strata = ['chinese', 'english', 'mixed', 'blank', 'long', 'small', 'rotated', 'transparent'] as const
export interface LabelledItem {
  id: string
  series: string
  sourceSha256: string
  stratum: (typeof strata)[number][]
  partition: 'development' | 'held-out'
  truth: { tags: string[]; text: string }
}
export interface Observation {
  id: string
  tags?: string[]
  reading?: Reading
  caption?: string
  style?: string[]
}

export function checkSplit(items: readonly LabelledItem[]) {
  const ids = new Set<string>(),
    series = new Map<string, string>(),
    digests = new Map<string, string>()
  for (const item of items) {
    if (
      !item.series.trim() ||
      !item.id.trim() ||
      !/^[a-f0-9]{64}$/.test(item.sourceSha256) ||
      ids.has(item.id) ||
      (series.has(item.series) && series.get(item.series) !== item.partition) ||
      (digests.has(item.sourceSha256) && digests.get(item.sourceSha256) !== item.partition)
    )
      throw Error('ANALYSIS_SPLIT_INVALID')
    ids.add(item.id)
    series.set(item.series, item.partition)
    digests.set(item.sourceSha256, item.partition)
  }
}

function normalize(text: string) {
  return text.replace(/\r\n?/g, '\n').normalize('NFC')
}
function tags(values: string[]) {
  return new Set(values.map(tag => tag.normalize('NFKC').trim().toLowerCase()).filter(Boolean))
}

// Ordered lines use insertions and deletions only. Character replacements cost one.
function distance(a: string[], b: string[], substitution: number): number {
  if (b.length > a.length) return distance(b, a, substitution)
  const row = Uint32Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 0; i < a.length; i++) {
    let previous = row[0]
    row[0] = i + 1
    for (let j = 0; j < b.length; j++) {
      const before = row[j + 1]
      row[j + 1] = Math.min(before + 1, row[j] + 1, previous + (a[i] === b[j] ? 0 : substitution))
      previous = before
    }
  }
  return row[b.length]
}
const rate = (n: number, total: number) => (total ? n / total : null)
export function evaluateReadings(
  items: readonly LabelledItem[],
  answers: readonly Observation[],
  fields: readonly string[] = ['tags', 'text'],
) {
  checkSplit(items)
  const tag = fields.includes('tags'),
    ocr = fields.includes('text')
  const allowed = new Set(items.map(item => item.id))
  const byId = new Map<string, Observation>()
  for (const answer of answers) {
    const reading = answer.reading
    if (
      !allowed.has(answer.id) ||
      byId.has(answer.id) ||
      (reading &&
        !((reading.state === 'empty' && reading.text === '') || (reading.state === 'read' && reading.text.trim())))
    )
      throw Error('ANALYSIS_ANSWER_INVALID')
    byId.set(answer.id, answer)
  }
  let predicted = 0,
    targets = 0,
    hits = 0,
    tagMissing = 0,
    incompleteText = 0,
    characters = 0,
    errors = 0,
    lines = 0,
    missing = 0,
    extraLines = 0,
    blankMissing = 0,
    blanks = 0,
    falsePositives = 0
  for (const item of items) {
    const answer = byId.get(item.id)
    if (tag) {
      if (!answer?.tags) tagMissing++
      const proposed = tags(answer?.tags ?? []),
        truth = tags(item.truth.tags)
      predicted += proposed.size
      targets += truth.size
      for (const tag of proposed) if (truth.has(tag)) hits++
    }
    if (!ocr) continue
    const expected = normalize(item.truth.text)
    const actual = normalize(answer?.reading?.text ?? '')
    if (!answer?.reading) incompleteText++
    if (!expected) {
      blanks++
      if (!answer?.reading) blankMissing++
      else if (actual) falsePositives++
      continue
    }
    const reference = [...expected]
    characters += reference.length
    errors += distance(reference, [...actual], 1)
    const expectedLines = expected.split('\n'),
      gotLines = actual ? actual.split('\n') : []
    const matched = (expectedLines.length + gotLines.length - distance(expectedLines, gotLines, 2)) / 2
    lines += expectedLines.length
    missing += expectedLines.length - matched
    extraLines += gotLines.length - matched
  }
  return {
    images: items.length,
    tagMissing: tag ? tagMissing : null,
    predicted: tag ? predicted : null,
    targets: tag ? targets : null,
    hits: tag ? hits : null,
    tagPrecision: rate(hits, predicted),
    tagRecall: rate(hits, targets),
    incompleteText: ocr ? incompleteText : null,
    characters: ocr ? characters : null,
    errors: ocr ? errors : null,
    characterErrorRate: rate(errors, characters),
    lines: ocr ? lines : null,
    missing: ocr ? missing : null,
    extraLines: ocr ? extraLines : null,
    missingLineRate: rate(missing, lines),
    blanks: ocr ? blanks : null,
    blankMissing: ocr ? blankMissing : null,
    falsePositives: ocr ? falsePositives : null,
    blankFalsePositiveRate: rate(falsePositives, blanks - blankMissing),
  }
}
