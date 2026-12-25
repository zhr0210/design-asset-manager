import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'

test('a damaged file does not hold back the others, and dispatching again adds nothing twice', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-partial-')))
  const directory = path.join(root, 'library')
  const image = (background: string) => sharp({ create: { width: 640, height: 480, channels: 3, background } }).jpeg().toBuffer()
  const files = ['a.jpg', 'b.jpg', 'c.jpg'].map(name => path.join(root, name))
  await fs.writeFile(files[0], await image('#336699'))
  // The header is intact, so only making the preview can tell.
  await fs.writeFile(files[1], (await image('#663399')).subarray(0, 300))
  await fs.writeFile(files[2], await image('#996633'))
  const host = createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
    selectLibraryDirectory: async () => ({ kind: 'selected', directory }),
    selectLocalFiles: async () => ({ kind: 'selected', files: files.map(filePath => ({ filePath })) })
  }))
  try {
    const create = await host.prepareCreate()
    assert.equal(create.kind, 'planned')
    if (create.kind === 'planned') await host.confirmCreate(create.plan.receipt)
    const add = await host.prepareAddAssets()
    if (add.kind !== 'planned') throw Error('add failed')
    assert.equal(add.plan.summary.eligibleCount, 3)
    const batch = await host.dispatchAddAssets(add.plan.receipt)
    assert.deepEqual(batch.items.map(item => item.state === 'promoted'), [true, false, true])
    await host.dispatchAddAssets(add.plan.receipt)
    assert.equal((await host.listAssets()).length, 2)
    assert.deepEqual((await host.listIntakeRecovery()).items.map(item => item.fileName), ['b.jpg'])
  } finally {
    await host.close()
    await fs.rm(root, { recursive: true, force: true })
  }
})
