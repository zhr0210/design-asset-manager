import { corpus, brief } from './corpus.ts'
import { createLocalGemmaSession } from './local.ts'
import { Host } from './host.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const baseline: [string, string[]][] = [
  ['dew.png', ['0', '2']],
  [brief, ['0', '1']],
  ['82', ['3']],
  ['月亮', ['5']],
  ['green cosmetic bottle on a dark background', ['0', '1']],
  ['帆船与海鸥', []],
  ['天文', ['3']],
  ['未确认灵感', []],
]
const heldOut: typeof baseline = [
  ['桃色背景上的香水广告', ['2']],
  ['蓝色星球周围的轨道线', ['3']],
  ['golden sun reflected in the ocean', ['4']],
  ['crescent moon in a midnight sky', ['5']],
  ['雪山下的红色列车', []],
  ['a puppy sitting on a sofa', []],
]
const labels = [...baseline, ...heldOut]
const rows = await corpus()
const home = await mkdtemp(join(tmpdir(), 'gallery-quality-'))
const session = createLocalGemmaSession(home)
const scores: number[][] = []
const host = await Host.open({
  similarity: async (q) =>
    new Map(scores[labels.findIndex(([key]) => key === q)].slice(0, indexed).map((s, i) => [String(i), s])),
})
let indexed = rows.length
const client = host.connect('quality', ['search', 'preview', 'propose'])
async function measure(group: typeof labels) {
  const results = []
  for (const mode of ['text', 'rrf', 'guided'] as const) {
    const trials = []
    for (const [query, target] of group) {
      const page = await client.search({ query, mode })
      const ids = await Promise.all(
        page.items.map(async (a) => {
          const { sha } = await client.preview(a.ref)
          return rows.find((r) => r.sha === sha)!.id
        }),
      )
      const rank = ids.findIndex((id) => target.includes(id)) + 1
      trials.push({ query, target, ids, rank })
    }
    const positive = trials.filter((t) => t.target.length)
    const returned = trials.flatMap((t) => t.ids).length
    const correct = trials.flatMap((t) => t.ids.filter((id) => t.target.includes(id))).length
    results.push({
      mode,
      hit5: positive.filter((t) => t.rank && t.rank <= 5).length / positive.length,
      mrr: positive.reduce((sum, t) => sum + (t.rank ? 1 / t.rank : 0), 0) / positive.length,
      correct,
      returned,
      precision: returned ? correct / returned : null,
      falsePositiveQueries: trials.filter((t) => !t.target.length && t.ids.length).length,
      trials,
    })
  }
  return results
}
try {
  const start = performance.now()
  await session.warm(rows)
  const coldMs = performance.now() - start
  const hotMs = []
  for (const [query] of labels) {
    const before = performance.now()
    const result = await session.similarity(query, rows)
    hotMs.push(performance.now() - before)
    scores.push(rows.map((a) => result.get(a.id)!))
  }
  assert.equal(session.metrics.images, rows.length)
  assert.equal(session.metrics.texts, labels.length)
  assert.equal(session.metrics.starts, 1)
  await session.close()
  const restart = createLocalGemmaSession(home)
  try {
    const before = performance.now()
    const result = await restart.similarity(brief, rows)
    const restartMs = performance.now() - before
    assert.equal(restart.metrics.images, 0)
    assert.deepEqual([...result.values()], scores[1])
    const results = await measure(baseline)
    const validation = await measure(heldOut)
    const compact = ({ items, scope, coverage }: Awaited<ReturnType<typeof client.search>>) => ({
      scope,
      coverage,
      items: items.map(({ name, folder, version, reason }) => ({ name, folder, version, reason })),
    })
    const color = compact(await client.search({ query: brief, color: rows[1].color }))
    indexed = 1
    const partial = compact(await client.search({ query: brief }))
    const dew = await client.search({ query: 'dew.png', folder: '夜色', mode: 'text' })
    host.review(client.propose(dew.items[0].ref, '已确认'), true)
    const versions = compact(await client.search({ query: 'dew.png', mode: 'text' }))
    console.log(
      JSON.stringify(
        {
          encoder: session.metrics,
          coldMs,
          hotMs,
          restartMs,
          restart: restart.metrics,
          assets: rows.map(({ id, sha, color }) => ({ id, sha, color })),
          results,
          heldOut: validation,
          scores,
          checks: { color, partial, versions },
        },
        null,
        2,
      ),
    )
  } finally {
    await restart.close()
  }
} finally {
  await session.close()
  await host.close()
  await rm(home, { recursive: true, force: true })
}
