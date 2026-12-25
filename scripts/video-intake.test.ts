import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'
import type { WorkVideoRuntime } from '../src/main/work-mode/windows-video-runtime'

// Adds an MP4 through the production Host with a controlled decoder; real codecs are checked elsewhere.
// macOS numbers its file systems in the order they load, so APFS is not the same number on every Mac.
const statfs = fs.statfs
if (process.platform === 'darwin') console.log('File system number on this Mac:', (await statfs(os.tmpdir())).type)
fs.statfs = (async (target: string, options?: { bigint?: boolean }) => {
  const volume = await (statfs as any)(target, options)
  volume.type = typeof volume.type === 'bigint' ? 1026n : 1026
  return volume
}) as typeof fs.statfs
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-video-intake-')))
const video = path.join(root, 'controlled-codec-input.mp4')
await fs.writeFile(video, Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypisom'), 0, 0, 0, 0, ...Buffer.from('fixture')]))
const png = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#e63327' } }).png().toBuffer()
const metadata = { protocol: 1 as const, durationTicks: 20_000_000, width: 32, height: 24, fpsNumerator: 24, fpsDenominator: 1, actualTicks: 0 }

try {
  for (const family of ['macos-avfoundation', 'windows-media-foundation']) {
    let readable = true
    const runtime: WorkVideoRuntime = {
      probe: async () => { if (!readable) throw Error('VIDEO_UNREADABLE'); return metadata },
      frame: async (_file, ticks) => ({ metadata: { ...metadata, actualTicks: ticks }, png })
    }
    const library = path.join(root, family)
    const host = createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
      selectLibraryDirectory: async () => ({ kind: 'selected', directory: library }),
      selectLocalFiles: async () => ({ kind: 'selected', files: [{ filePath: video }] })
    }, { videoRuntime: runtime }))
    try {
      const plan = await host.prepareCreate()
      assert.equal(plan.kind, 'planned')
      if (plan.kind !== 'planned') throw Error('CREATE_PLAN')
      await host.confirmCreate(plan.plan.receipt)
      const state = host.inspect()
      const scope = { libraryIdentity: state.identity!, generation: state.generation! }
      await assert.rejects(host.workMediaStatus({ ...scope, generation: 'generation:other' }), { code: 'library-generation-conflict' })
      let status = await host.workMediaStatus(scope)
      await host.enableBasicAnalysis({ ...scope, sessionToken: status.sessionToken, expectedSchemaVersion: 1, allowUpgrade: true }, new AbortController().signal)
      status = await host.workMediaStatus(scope)
      await host.enableWorkMedia({ ...scope, sessionToken: status.sessionToken, expectedSchemaVersion: 14, allowUpgrade: true })
      const intake = await host.prepareAddAssets()
      assert.equal(intake.kind, 'planned')
      if (intake.kind !== 'planned') throw Error('INTAKE_PLAN')
      assert.equal(intake.plan.confirmable, true)
      await host.dispatchAddAssets(intake.plan.receipt)
      const clip = (await host.listAssets())[0]
      const preview = await sharp(await host.readPreview(clip.id)).metadata()
      assert.deepEqual([preview.width, preview.height], [32, 24])
      readable = false
      const refused = await host.prepareAddAssets()
      assert.ok(refused.kind !== 'planned' || !refused.plan.confirmable, 'an unreadable video cannot be added')
      assert.equal((await host.listAssets()).length, 1)
    } finally {
      await host.close()
    }
  }
  console.log('Video intake: enable, add, first-frame preview and refusal passed with a controlled decoder.')
} finally {
  assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()))
  assert.ok(path.basename(root).startsWith('dam-video-intake-'))
  await fs.rm(root, { recursive: true, force: true })
}
