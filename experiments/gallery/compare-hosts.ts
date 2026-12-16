import {
  registerGovernedAsset,
  createManagedRelationships,
} from '../../scripts/asset-trash-sqlite-test-support'
import { mkdtemp, rm, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { createActiveLibraryHost } from '../../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../../src/main/library-lifecycle/production-active-library-dependencies'
import { createVisualAdmission } from '../../src/main/visual-ai/visual-admission'
import { Host } from './host.ts'
import { corpus } from './corpus.ts'

const home = await realpath(await mkdtemp(join(tmpdir(), 'gallery-comparison-')))
const directory = join(home, 'synthetic')
const admission = createVisualAdmission({ memory: () => ({ free: 16 * 1024 ** 3, total: 24 * 1024 ** 3 }) })
const production = createActiveLibraryHost(
  createProductionActiveLibraryHostDependencies(
    {
      selectLibraryDirectory: async () => ({ kind: 'selected', directory }),
      selectLocalFiles: async () => ({ kind: 'selected', files: [] }),
    },
    { admission },
  ),
)
const lab = await Host.open({ size: 10000 })
try {
  const rows = await corpus()
  const created = await production.prepareCreate()
  assert.equal(created.kind, 'planned')
  await production.confirmCreate(created.plan.receipt)
  // Only the just-created temporary library is seeded. No media reads in this benchmark.
  const db = new Database(join(directory, '.dam', 'library.sqlite'), { fileMustExist: true })
  try {
    const seed = db.prepare('UPDATE assets SET file_name=?,title=? WHERE id=?')
    const projections = new Map()
    db.transaction(() => {
      for (let i = 0; i < 10000; i++) {
        const id = String(i)
        const row = rows[i % rows.length]
        registerGovernedAsset(
          db,
          projections,
          id,
          'r-' + id,
          createManagedRelationships(id, { promotion: true }),
          true,
        )
        seed.run(row.name, row.name, id)
      }
    })()
  } finally {
    db.close()
  }
  const start = performance.now()
  assert.equal((await production.rebuildSearchIndex()).state, 'ready')
  const buildMs = performance.now() - start
  const scope = {
    libraryIdentity: production.inspect().identity!,
    generation: production.inspect().generation!,
  }
  const client = lab.connect('benchmark', ['search'])
  const runs = { production: [] as number[], prototype: [] as number[] }
  for (let i = 0; i < 12; i++) {
    const query = i % 2 ? 'dew.png' : 'mist.png'
    for (const name of i % 4 < 2
      ? (['production', 'prototype'] as const)
      : (['prototype', 'production'] as const)) {
      const time = performance.now()
      const result =
        name === 'production'
          ? await production.searchAssetPage({ ...scope, query, tagScope: 'confirmed-only', limit: 100 })
          : await client.search({ query, mode: 'text' })
      runs[name].push(performance.now() - time)
      assert.equal(result.total, i % 2 ? 3334 : 1667)
      assert.equal('items' in result ? result.items.length : result.matches.length, 100)
    }
  }
  const metrics = Object.fromEntries(
    Object.entries(runs).map(([name, raw]) => {
      const sorted = [...raw].sort((a, b) => a - b)
      return [
        name,
        {
          raw,
          n: raw.length,
          p50: sorted[5],
          p95: sorted[11],
          max: sorted.at(-1),
          over200: raw.filter((ms) => ms > 200).length,
        },
      ]
    }),
  )
  console.log(JSON.stringify({ node: process.version, buildMs, metrics }, null, 2))
} finally {
  await production.close()
  await lab.close()
  admission.invalidate()
  await rm(home, { recursive: true, force: true })
}
