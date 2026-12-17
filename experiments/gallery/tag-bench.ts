import sharp from 'sharp'
import { corpus } from './corpus.ts'
import { createTagSession } from './local.ts'
import { tagModel } from './minicpm-session.ts'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
  for (const budget of [32, 48, 64]) {
    const rows = []
    for (const a of [...assets, { id: 'blank', name: 'white.png', png: blank }]) {
      const t = performance.now()
      try {
        let rawTags: string[] = []
        const result = await session.infer(
          a.png,
          new AbortController().signal,
          budget,
          (r) => (rawTags = r.tags),
        )
        rows.push({
          id: a.id,
          name: a.name,
          rawTags,
          ...result,
          elapsedMs: Math.round(performance.now() - t),
        })
      } catch (e) {
        if (!(e instanceof Error && ['TRUNCATED', 'FORMAT'].includes(e.message))) throw e
        rows.push({
          id: a.id,
          name: a.name,
          elapsedMs: Math.round(performance.now() - t),
          formatValid: false,
          error: e.message,
        })
      }
    }
    const posters = rows.slice(0, 6)
    const times = posters.map((r) => r.elapsedMs).sort((a, b) => a - b)
    results.push({
      budget,
      p50: (times[2] + times[3]) / 2,
      max: times[5],
      valid: posters.filter((r) => r.formatValid).length / 6,
      truncated: posters.filter((r) => r.error === 'TRUNCATED').length / 6,
      rows,
    })
  }
  console.log(JSON.stringify({ model: tagModel, originalShaVerified: true, coldMs, results }, null, 2))
} finally {
  await session.close()
}
