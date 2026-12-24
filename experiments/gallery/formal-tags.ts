import { createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createActiveLibraryHost } from '../../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../../src/main/library-lifecycle/production-active-library-dependencies'
import { createTagDecisionController } from '../../src/main/independent-tags/tag-decision-controller'
import { createVisualAdmission } from '../../src/main/visual-ai/visual-admission'
import type { Asset } from './corpus.ts'
import type { TagResult } from './sdk.ts'
import { confirmed, type TagProjection, type TagStore } from './tags.ts'

const backendId = 'dam-gallery-lab'
const fileName = (a: Pick<Asset, 'id'>) => 'gallery-' + a.id + '.png'

/** The library lives in a fixed child folder, so a user's own library cannot be passed in by mistake. */
export async function createFormalTagStore({
  dir,
  model,
}: {
  dir: string
  model: string
}): Promise<TagStore> {
  const directory = join(realpathSync(dir), 'formal-library')
  let files: { filePath: string }[] = []
  const host = createActiveLibraryHost(
    createProductionActiveLibraryHostDependencies({
      selectLibraryDirectory: async () => ({ kind: 'selected', directory }),
      selectLocalFiles: async () => ({ kind: 'selected', files }),
    }),
  )
  try {
    if (existsSync(directory)) await host.open()
    else {
      const created = await host.prepareCreate()
      if (created.kind !== 'planned') throw Error('UNAVAILABLE')
      await host.confirmCreate(created.plan.receipt)
    }
    if (host.inspect().state !== 'ready') throw Error('UNAVAILABLE')
  } catch (error) {
    await host.close()
    throw error
  }
  const admission = createVisualAdmission()
  const decisions = createTagDecisionController({
    host,
    admission,
    // The gallery keeps inference outside this library and serializes its writes, so there is nothing to drain.
    visuals: { suspendAndDrain: async () => {}, resume() {} },
    changed() {},
  })
  const ids = new Map<string, string>()
  async function index() {
    ids.clear()
    for (const row of await host.listAssets()) ids.set(row.fileName, row.id)
  }
  function scope(a: Asset) {
    const assetId = ids.get(fileName(a))
    const { identity, generation } = host.inspect()
    if (!assetId || !identity || !generation) throw Error('UNAVAILABLE')
    return { libraryIdentity: identity, generation, assetId }
  }
  async function add(a: Asset, name: string) {
    const tag = await host.createTag({ name })
    await host.addTagToAsset(scope(a).assetId, tag.id)
  }
  async function include(assets: readonly Asset[]) {
    const missing = assets.filter((a) => !ids.has(fileName(a)))
    if (!missing.length) return
    const source = await mkdtemp(join(realpathSync(tmpdir()), 'dam-gallery-import-'))
    try {
      files = missing.map((a) => ({ filePath: join(source, fileName(a)) }))
      for (const [i, a] of missing.entries()) await writeFile(files[i].filePath, Buffer.from(a.png, 'base64'))
      const copy = await host.prepareAddAssets()
      if (copy.kind !== 'planned') throw Error('UNAVAILABLE')
      await host.dispatchAddAssets(copy.plan.receipt)
    } finally {
      files = []
      await rm(source, { recursive: true, force: true })
    }
    await index()
    if (missing.some((a) => !ids.has(fileName(a)))) throw Error('UNAVAILABLE')
  }
  async function read(a: Asset): Promise<TagProjection> {
    const target = scope(a)
    const rows = await host.listAssetTags(target.assetId)
    const { current } = await host.readTagExecution(target)
    return {
      tags: [...new Set(rows.filter((r) => r.status === 'confirmed').map((r) => r.tagName))],
      pendingTags: (current?.pendingTags ?? []).map((tag) => ({
        tag,
        model: current!.model,
        at: Date.parse(current!.createdAt),
      })),
    }
  }
  await index()
  let closing: Promise<void> | undefined
  return {
    include,
    read,
    async seed(a) {
      const { tags } = await read(a)
      for (const tag of confirmed(a)) if (!tags.includes(tag)) await add(a, tag)
    },
    async begin(a, requestId) {
      const target = scope(a)
      const { sessionToken, schemaVersion, asset } = await host.readTagIntentContext(target)
      const authority = { ...target, sessionToken }
      await host.saveTagIntent({
        ...authority,
        expectedSchemaVersion: schemaVersion,
        allowUpgrade: schemaVersion < 9,
        requestId,
        assetRevision: asset.revision,
        previewGeneration: asset.previewGeneration,
        backendId,
        model,
        backendBindingSha256: createHash('sha256')
          .update(backendId + '\0' + model)
          .digest('hex'),
        recipeId: 'independent-tags-v1',
        recipeVersion: '1',
      })
      const saved = await host.readTagIntentContext(target)
      if (saved.schemaVersion < 10)
        await host.enableTagExecution({
          ...authority,
          expectedSchemaVersion: saved.schemaVersion,
          allowUpgrade: true,
        })
      const { attemptToken } = await host.claimTagExecution({
        ...authority,
        requestId,
        inputSha256: a.sha,
        origin: 'tags-only',
      })
      const attempt = { ...authority, requestId, attemptToken }
      await host.markTagExecutionSent(attempt)
      return {
        async commit(result: TagResult, signal: AbortSignal) {
          if (result.model !== model) throw Error('UNAVAILABLE')
          await host.commitTagExecution({ ...attempt, tags: result.tags }, signal)
        },
        finish: (state) => host.finishTagExecution({ ...attempt, state }),
      }
    },
    async decide(owner, a, tag, decision, check) {
      const target = scope(a)
      const { current } = await host.readTagExecution(target)
      if (!current?.pendingTags.includes(tag)) throw Error('CONFLICT')
      const review = await decisions.prepare(owner, {
        ...target,
        evidenceId: current.evidenceId,
        tag,
        decision,
      })
      try {
        check()
      } catch (error) {
        decisions.discard(owner, review.receipt)
        throw error
      }
      await decisions.confirm(owner, review.receipt)
    },
    add,
    async remove(a, name) {
      const { assetId } = scope(a)
      const rows = (await host.listAssetTags(assetId)).filter(
        (r) => r.status === 'confirmed' && r.tagName === name,
      )
      if (!rows.length) throw Error('CONFLICT')
      for (const row of rows) await host.removeTagFromAsset(assetId, row.tagId)
    },
    cancel: (owner) => decisions.cancelOwner(owner),
    close: () =>
      (closing ??= (async () => {
        decisions.invalidate()
        admission.invalidate()
        await host.close()
      })()),
  }
}
