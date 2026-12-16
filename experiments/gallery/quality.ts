import { corpus, brief } from './corpus.ts'
import { gemma } from './local.ts'
import { Host } from './host.ts'

const rows = await corpus()
const labels: [string, string[]][] = [
  ['dew.png', ['0', '2']],
  [brief, ['0', '1']],
  ['82', ['3']],
  ['月亮', ['5']],
  ['green cosmetic bottle on a dark background', ['0', '1']],
  ['帆船与海鸥', []],
  ['天文', ['3']],
  ['未确认灵感', []],
]
const start = performance.now()
const { scores, ...encoder } = await gemma(
  rows.map((a) => a.png),
  labels.map(([q]) => q),
)
let indexed = rows.length
const host = await Host.open({
  similarity: async (q) =>
    new Map(scores[labels.findIndex(([key]) => key === q)].slice(0, indexed).map((s, i) => [String(i), s])),
})
const client = host.connect('quality', ['search', 'preview', 'propose'])
const results = []
for (const mode of ['text', 'rrf', 'guided'] as const) {
  const trials = []
  for (const [query, target] of labels) {
    const time = performance.now()
    const page = await client.search({ query, mode })
    const ms = performance.now() - time
    const ids = await Promise.all(
      page.items.map(async (a) => {
        const { sha } = await client.preview(a.ref)
        return rows.find((r) => r.sha === sha)!.id
      }),
    )
    const rank = ids.findIndex((id) => target.includes(id)) + 1
    trials.push({ query, target, ids, rank, ms })
  }
  const positive = trials.filter((t) => t.target.length)
  results.push({
    mode,
    trials,
    hit5: positive.filter((t) => t.rank && t.rank <= 5).length / positive.length,
    mrr: positive.reduce((sum, t) => sum + (t.rank ? 1 / t.rank : 0), 0) / positive.length,
  })
}
// Separate scope checks, excluded from the predeclared quality denominator.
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
      encoder,
      results,
      scores,
      checks: { color, partial, versions },
      elapsed: performance.now() - start,
      peakKB: process.resourceUsage().maxRSS,
    },
    null,
    2,
  ),
)
host.close()
