import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createFormalTagStore } from './formal-tags.ts'
import { openLab } from './launch.ts'

// Run from the repository root under Electron, whose ABI matches the project's SQLite build.
process.chdir(resolve('experiments/gallery'))
const local = process.argv.includes('--local')
const dir = await mkdtemp(join(tmpdir(), 'dam-gallery-formal-'))
const model = local ? (await import('./local.ts')).tagModel : '测试替身'
const store = await createFormalTagStore({ dir, model })
const tagStore = {
  ...store,
  async close() {
    await store.close()
    await rm(dir, { recursive: true, force: true })
  },
}
await openLab({
  visible: true,
  local,
  tagStore,
  tagger: async () => ({
    tags: ['玻璃', '水珠', '特写'],
    model,
    elapsedMs: 0,
    rawLength: 0,
    formatValid: true,
  }),
})
