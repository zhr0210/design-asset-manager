import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { createActiveLibraryHost } from '../../src/main/library-lifecycle'
import { backupClosedLibrary, restoreLibraryArchive } from '../../src/main/library-lifecycle/closed-library-backup'
import { createProductionActiveLibraryHostDependencies } from '../../src/main/library-lifecycle/production-active-library-dependencies'
import { createVisualAdmission } from '../../src/main/visual-ai/visual-admission'
import type { RetrievalCoverage, RetrievalQualification } from '../../src/shared/contracts/retrieval-workspace.contract'

const qualification = (space: string, fingerprint: string): RetrievalQualification => ({
  spaceId: space.repeat(64), fingerprint: fingerprint.repeat(64), dimension: 768,
  encoding: 'float32-le', normalization: 'l2', distance: 'cosine',
  imageRecipe: 'siglip2-rgb-224-v1', textRecipe: 'siglip2-original-text-64-v1',
  validationRecipe: 'public-subjects-and-colour-report-v1', imageChecks: { correct: 2, total: 2 },
  languages: (['zh','en','mixed'] as const).map(language => ({ language, correct: 2, total: 2 })),
  testedAt: '2026-12-01T00:00:00Z', peakRamBytes: 1000
})
export const old = qualification('a','c')
export const next = qualification('b','d')
const vector = (space: string, red: boolean) => {
  const top = (space === old.spaceId ? 0 : 2) + (red ? 0 : 1)
  return Array.from({ length: 768 }, (_, i) => i === top ? 1 : 0)
}
export function gate() {
  let finish!: () => void
  const wait = new Promise<void>(resolve => { finish = resolve })
  return { wait, finish }
}

async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-space-')))
  let library = path.join(root, 'library')
  const admission = createVisualAdmission({ memory: () => ({ free: 12 * 1024 ** 3, total: 16 * 1024 ** 3 }) })
  const models = new Map([[old.spaceId, structuredClone(old)], [next.spaceId, structuredClone(next)]])
  const state = {
    current: old.spaceId, spoof: false, shortage: false, failOne: false,
    beforeImage: undefined as undefined | ((signal: AbortSignal) => Promise<void>),
    beforeQuery: undefined as undefined | ((text: string, signal: AbortSignal) => Promise<void>),
    encodes: [] as string[], probes: [] as string[], imageProbes: [] as string[],
    brokenLanguage: '', brokenSpace: '', brokenImages: false
  }
  const runtime = {
    subjectImages: () => Promise.all(['red','blue'].map(background=>
      sharp({create:{width:24,height:24,channels:3,background}}).jpeg().toBuffer())),
    currentSpace: () => models.get(state.current) ?? null,
    qualificationForSpace: (spaceId: string) => models.get(spaceId) ?? null,
    async embedImages(images: Uint8Array[], signal: AbortSignal, _priority?: string, id = state.current) {
      const space = models.get(id)
      if (!space) throw Error('RETRIEVAL_NOT_QUALIFIED')
      await state.beforeImage?.(signal)
      if (state.shortage) throw Object.assign(new Error('no space available'), { code: 'ENOSPC' })
      if (state.failOne) { state.failOne = false; throw Error('RETRIEVAL_IMAGE_UNSUPPORTED') }
      const vectors = await Promise.all(images.map(async image => {
        const { channels } = await sharp(image).stats()
        if(images.length===2){
          state.imageProbes.push(id)
          if (state.brokenImages&&id===state.brokenSpace) return vector(id,true)
        }else state.encodes.push(id)
        return vector(id, channels[0].mean > channels[2].mean)
      }))
      return { space: state.spoof ? { ...space, fingerprint: 'f'.repeat(64) } : space, vectors }
    },
    async embedTexts(texts: string[], signal: AbortSignal, _priority?: string, id = state.current) {
      const space = models.get(id)
      if (!space) throw Error('RETRIEVAL_NOT_QUALIFIED')
      state.probes.push(id)
      await state.beforeQuery?.(texts[0], signal)
      return { space: state.spoof ? { ...space, fingerprint: 'f'.repeat(64) } : space,
        vectors: texts.map((_,i) => {
          const language=texts[0].includes('portrait')?'mixed':texts[0].includes('astronaut')?'en':'zh'
          return vector(id, (state.brokenLanguage===language&&id===state.brokenSpace)?i!==0:i===0)
        }) }
    }
  }
  let paths: string[] = []
  const createHost = () => createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
    selectLibraryDirectory: async () => ({ kind:'selected', directory:library }),
    selectLocalFiles: async () => ({ kind:'selected', files:paths.map(filePath => ({filePath})) })
  }, { retrievalRuntime: () => runtime, admission }))
  let host = createHost()
  const scope = () => ({ libraryIdentity:host.inspect().identity!, generation:host.inspect().generation! })
  const review = () => host.readRetrievalCoverage()
  const entry = (value: RetrievalCoverage, id = next.spaceId) => value.spaces?.find(row => row.spaceId === id)
  const switchTo = async (id = next.spaceId, at?: RetrievalCoverage) =>
    host.switchRetrievalSpace(scope(), id, entry(at ?? await review(), id)?.reviewId ?? '0'.repeat(64))
  const wait = async () => {
    for (let index = 0; index < 500; index++) {
      const status = await review()
      if (status.jobs[0]?.state !== 'running') return status
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw Error('generation did not settle')
  }
  const start = async (ids?: string[], targetSpaceId?: string) =>
    host.startRetrievalGeneration({ ...scope(), ...(ids ? { selection:'selected' as const, assetIds:ids } :
      { selection:'whole-library' as const }), ...(targetSpaceId && { targetSpaceId }) })
  const fill = async (ids?: string[], targetSpaceId?: string) => {
    await start(ids, targetSpaceId)
    const done = await wait()
    assert.equal(done.jobs[0].state, 'complete', JSON.stringify(done.jobs[0]))
    return done
  }
  const add = async (...names: string[]) => {
    paths = []
    for (const name of names) {
      const file = path.join(root, name + '.png')
      await sharp({create:{width:40+name.length,height:56,channels:3,
        background:name === 'red' ? '#ff1111' : name === 'blue' ? '#0011ff' : '#22aaee'}}).png().toFile(file)
      paths.push(file)
    }
    const result = await host.prepareAddAssets()
    assert.equal(result.kind, 'planned')
    await host.dispatchAddAssets(result.plan.receipt)
    return host.listAssets()
  }
  const trash = async (id: string) => {
    const { revision } = (await host.readAssetContext([id])).assets[0]
    const { plan } = await host.prepareTrash({ designAssetIdentity:id, expectedRevision:revision })
    return host.dispatchTrash({ kind:'move-design-asset-to-trash', planReceipt:plan.receipt, designAssetIdentity:id, expectedRevision:revision })
  }
  const restore = async (id: string, expectedRevision: string) =>
    host.dispatchTrash({ kind:'restore-design-asset', designAssetIdentity:id, expectedRevision })
  const query = (cursor?: string, query = '红色 red', limit = 1) =>
    host.searchSemanticPage({ ...scope(), query, tagScope:'confirmed-only', mode:'semantic', limit, cursor })
  const reopen = async () => {
    await host.close()
    host = createHost()
    await host.open()
  }
  const registry = async () => {
    const control = path.join(library, '.dam')
    const info = JSON.parse(await fs.readFile(path.join(control,'.dam-asset-retrieval.json'),'utf8'))
    return { canonical:path.join(control, info.canonical), index:path.join(control,info.index) }
  }
  const backup = async () => {
    await host.close()
    const archive = await backupClosedLibrary(library, root)
    const restored = await restoreLibraryArchive(path.join(root,archive.directoryName),root)
    library = path.join(root,restored.directoryName)
    host = createHost()
    await host.open()
    return archive
  }
  const dispose = async () => {
    await host.close()
    admission.invalidate()
    await fs.rm(root,{recursive:true,force:true})
  }
  try {
    const result = await host.prepareCreate()
    assert.equal(result.kind, 'planned')
    await host.confirmCreate(result.plan.receipt)
    const assets = await add('red', 'blue')
    await fill()
    state.current = next.spaceId
    return { state, models, admission, review, entry, switchTo, wait, start, fill, add, trash, restore, assets, query, reopen,
      host: () => host, scope, registry, backup, dispose }
  } catch (error) { await dispose(); throw error }
}

export async function check(run: (value:Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const value = await fixture()
  try { await run(value) } finally { await value.dispose() }
}
