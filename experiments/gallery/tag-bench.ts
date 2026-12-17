import sharp from 'sharp'
import { corpus } from './corpus.ts'
import { createTagSession } from './local.ts'
import { tagModel } from './minicpm-session.ts'
import assert from 'node:assert/strict'
import { maxTagCount } from './sdk.ts'
import { readFile, writeFile, rename } from 'node:fs/promises'
function isJson(raw: string) {
  try {
    JSON.parse(raw)
    return true
  } catch {
    return false
  }
}
const assets = await corpus()
assert.deepEqual(
  assets.map((a) => a.sha),
  JSON.parse(await readFile('results/quality.json', 'utf8')).assets.map((a: { sha: string }) => a.sha),
)
const blank = (
  await sharp({ create: { width: 400, height: 500, channels: 3, background: 'white' } })
    .png()
    .toBuffer()
).toString('base64')
const session = createTagSession()
try {
  const start = performance.now()
  await session.warm()
  const coldMs = Math.round(performance.now() - start)
  const results = []
  for (const budget of [64, 96, 128]) {
    const rows = []
    for (const a of [...assets, { id: 'blank', name: 'white.png', png: blank }]) {
      const t = performance.now()
      let raw = ''
      try {
        const result = await session.infer(a.png, new AbortController().signal, budget, (r) => (raw = r))
        rows.push({
          id: a.id,
          name: a.name,
          raw,
          jsonValid: isJson(raw),
          rawTags: JSON.parse(raw).tags,
          ...result,
          elapsedMs: Math.round(performance.now() - t),
        })
      } catch (e) {
        if (!(e instanceof Error && ['TRUNCATED', 'FORMAT'].includes(e.message))) throw e
        rows.push({
          id: a.id,
          name: a.name,
          elapsedMs: Math.round(performance.now() - t),
          raw,
          jsonValid: isJson(raw),
          formatValid: false,
          error: e.message,
        })
      }
    }
    const posters = rows.slice(0, 6)
    const times = posters.map((r) => r.elapsedMs).sort((a, b) => a - b)
    const counts = posters.map((r) => ('tags' in r ? r.tags.length : 0))
    const truncations = posters.filter((r) => r.error === 'TRUNCATED').length
    const blankResult = rows.at(-1)!
    results.push({
      blankPassed: blankResult.formatValid && 'tags' in blankResult && blankResult.tags.length === 0,
      counts,
      meanTags: counts.reduce((a, b) => a + b, 0) / posters.length,
      truncations,
      budget,
      p50: times[2],
      p95: times[5],
      max: times[5],
      jsonValid: posters.filter((r) => r.jsonValid).length / posters.length,
      valid: posters.filter((r) => r.formatValid).length / 6,
      truncated: truncations / posters.length,
      rows,
    })
  }
  const recommended =
    results
      .filter((r) => r.valid === 1 && r.blankPassed && r.counts.every((n) => n >= 6 && n <= maxTagCount))
      .sort((a, b) => a.p50 - b.p50 || a.max - b.max)[0]?.budget ?? null
  if (process.argv.includes('--select') && recommended) {
    const file = new URL('./tag-budget.json', import.meta.url)
    const temp = new URL('./tag-budget.json.' + process.pid, import.meta.url)
    await writeFile(temp, JSON.stringify({ maxTokens: recommended }) + '\n')
    await rename(temp, file)
  }
  console.log(
    JSON.stringify({ recommended, model: tagModel, originalShaVerified: true, coldMs, results }, null, 2),
  )
} finally {
  await session.close()
}
