import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs/promises'
import syncFS from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { backupClosedLibrary, restoreLibraryArchive } from '../src/main/library-lifecycle/closed-library-backup'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'
import { createSpaceMigration, retrievalView } from '../src/main/retrieval-workspace/space-migration'
import { createVisualAdmission } from '../src/main/visual-ai/visual-admission'
import type { RetrievalCoverage, RetrievalQualification } from '../src/shared/contracts/retrieval-workspace.contract'

const qualification = (space: string, fingerprint: string): RetrievalQualification => ({
  spaceId: space.repeat(64), fingerprint: fingerprint.repeat(64), dimension: 768,
  encoding: 'float32-le', normalization: 'l2', distance: 'cosine',
  imageRecipe: 'siglip2-rgb-224-v1', textRecipe: 'siglip2-original-text-64-v1',
  validationRecipe: 'public-subjects-and-colour-report-v1', imageChecks: { correct: 2, total: 2 },
  languages: (['zh','en','mixed'] as const).map(language => ({ language, correct: 2, total: 2 })),
  testedAt: '2026-12-01T00:00:00Z', peakRamBytes: 1000
})
const old = qualification('a','c')
const next = qualification('b','d')
const vector = (space: string, red: boolean) => {
  const top = (space === old.spaceId ? 0 : 2) + (red ? 0 : 1)
  return Array.from({ length: 768 }, (_, i) => i === top ? 1 : 0)
}
function gate() {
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
    return { state, models, review, entry, switchTo, wait, start, fill, add, trash, restore, assets, query, reopen,
      host: () => host, scope, registry, backup, dispose }
  } catch (error) { await dispose(); throw error }
}

async function check(run: (value:Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const value = await fixture()
  try { await run(value) } finally { await value.dispose() }
}

await test('one selected asset is a trial, never a whole-library migration', () => check(async f => {
  const partial = await f.fill([f.assets[0].id])
  await assert.rejects(f.switchTo(), /RETRIEVAL_SPACE_INCOMPLETE/)
  assert.equal((await f.review()).spaceId, old.spaceId)
  assert.equal((await f.query()).matches[0].asset.title, 'red')
  const candidate = f.entry(partial)!
  assert.equal(candidate.indexed, 1)
  assert.equal(candidate.missing, 1)
  assert.equal(partial.total, 2)
  assert.equal(candidate.readyToSwitch, false)
  assert.ok(candidate.estimatedPeakBytes >= 2 * 2 * 768 * 4)
  assert.equal(f.state.encodes.length, 3)
}))

await test('equal totals after a removal and addition do not satisfy either direction of switching', () => check(async f => {
  const full = await f.fill()
  const blue = f.assets.find(asset => asset.title === 'blue')!
  const was = await f.trash(blue.id)
  const now = await f.add('new')
  assert.equal(now.length, full.total)
  await assert.rejects(f.switchTo(next.spaceId, full), /RETRIEVAL_SPACE_(INCOMPLETE|CHANGED)/)
  assert.equal(f.entry(await f.review())!.indexed, 1)
  await f.fill()
  await assert.rejects(f.switchTo(), /RETRIEVAL_SPACE_INCOMPLETE/)
  const both = await f.fill(undefined, old.spaceId)
  assert.equal(f.state.encodes.length, 6)
  await assert.rejects(f.switchTo(next.spaceId, full), /RETRIEVAL_SPACE_CHANGED/)
  assert.ok(f.entry(both)?.readyToSwitch)
  await f.reopen()
  assert.equal((await f.review()).spaceId, old.spaceId)
  assert.equal((await f.switchTo()).spaceId, next.spaceId)
  await f.reopen()
  assert.equal((await f.review()).spaceId, next.spaceId)
  await f.restore(blue.id, was.revision)
  assert.equal(f.entry(await f.review(),old.spaceId)!.missing, 1)
  await assert.rejects(f.switchTo(old.spaceId), /INCOMPLETE/)
  await f.fill()
  await f.fill(undefined,old.spaceId)
  const before = f.state.encodes.length
  await f.trash(blue.id)
  assert.equal((await f.switchTo(old.spaceId)).spaceId, old.spaceId)
  const result = await f.query(undefined, 'red', 8)
  assert.deepEqual(result.matches.map(match=>match.asset.title).sort(), ['new','red'])
  assert.equal(before, f.state.encodes.length)
}))

await test('a switch fences outstanding searches and cursors even after switching back', () => check(async f => {
  await f.fill()
  const first = await f.query()
  assert.ok(first.nextCursor)
  const hold = gate(), entered = gate()
  f.state.beforeQuery = async text => { if (text === 'slow') { entered.finish(); await hold.wait } }
  const stale = f.query(undefined,'slow').then(()=>'accepted',()=> 'rejected')
  await entered.wait
  try {
    await f.switchTo()
    await f.switchTo(old.spaceId)
  } finally { hold.finish() }
  assert.equal(await stale,'rejected')
  await assert.rejects(f.query(first.nextCursor!),/ASSET_SEARCH_CURSOR_EXPIRED/)
  assert.equal((await f.query()).matches[0].asset.title,'red')
}))

await test('one reported space ID cannot hide a mismatched encoder or a revoked rollback runner', () => check(async f => {
  f.state.spoof = true
  await assert.rejects(f.query(),/SPACE_CHANGED/)
  await f.start()
  const failed = await f.wait()
  assert.equal(failed.jobs[0].state,'failed')
  assert.equal(f.entry(failed)?.indexed,0)
  f.state.spoof = false
  const ready = await f.fill()
  f.models.delete(old.spaceId)
  await assert.rejects(f.switchTo(next.spaceId,ready), /NOT_QUALIFIED|SPACE_CHANGED/)
  assert.equal((await f.review()).spaceId,old.spaceId)
  assert.equal((await f.query()).mode,'lexical-only')
  f.models.set(old.spaceId,old)
  f.models.set(next.spaceId,{...next,imageRecipe:'different' as typeof next.imageRecipe})
  await assert.rejects(f.switchTo(next.spaceId,ready), /NOT_QUALIFIED|SPACE_CHANGED/)
}))

await test('a disk failure and an interrupted generation preserve completed work and require an explicit resume', () => check(async f => {
  await f.fill([f.assets[0].id])
  f.state.shortage = true
  await f.start()
  const failed = await f.wait()
  assert.equal(failed.jobs[0].state,'failed')
  assert.equal(failed.jobs[0].error,'RETRIEVAL_STORAGE_FULL')
  assert.equal(f.entry(failed)?.indexed,1)
  assert.equal((await f.query()).mode,'semantic')
  f.state.shortage = false
  await f.reopen()
  const id = failed.jobs[0].id
  assert.equal((await f.review()).jobs[0].state,'failed')
  const entered=gate()
  f.state.beforeImage = async signal => {
    entered.finish()
    await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}))
    signal.throwIfAborted()
  }
  await f.host().resumeRetrievalGeneration(f.scope(),id)
  await entered.wait
  await assert.rejects(f.switchTo(),/BUSY/)
  await f.host().pauseRetrievalGeneration(f.scope(),id)
  f.state.beforeImage=undefined
  await f.reopen()
  assert.equal((await f.review()).jobs[0].state,'paused')
  await f.host().resumeRetrievalGeneration(f.scope(),id)
  assert.equal((await f.wait()).jobs[0].state,'complete')
  assert.equal(f.state.encodes.length,4)
  assert.equal((await f.review()).spaceId,old.spaceId)
}))

await test('migration compares actual derived bytes with canonical vectors and restores both spaces from a closed backup', () => check(async f => {
  await f.fill()
  await f.host().close()
  const db = new Database((await f.registry()).index)
  try {
    const bytes=Buffer.alloc(768*4)
    bytes.writeFloatLE(1, 12)
    db.prepare('UPDATE vectors SET vector=? WHERE space=? AND id=?').run(bytes,next.spaceId,f.assets.find(asset=>asset.title==='red')!.id)
  } finally { db.close() }
  await f.reopen()
  await assert.rejects(f.switchTo(), /RETRIEVAL_(INDEX_INVALID|SPACE_INCOMPLETE)/)
  assert.equal((await f.review()).spaceId,old.spaceId)
  await f.host().rebuildRetrievalIndex()
  await f.switchTo()
  const archive = await f.backup()
  assert.equal(archive.vectors,4)
  const available = await f.host().rebuildRetrievalIndex()
  assert.equal(available.spaceId,next.spaceId)
  assert.equal(f.entry(available,old.spaceId)?.indexed,2)
  assert.equal((await f.switchTo(old.spaceId)).spaceId,old.spaceId)
  assert.equal(f.state.encodes.length,4)
}))

await test('a roster change while probing prevents commit and a completed round trip retires the old review',()=>check(async f=>{
  const all=await f.fill()
  const entered=gate(), hold=gate()
  f.state.beforeQuery=async()=>{entered.finish();await hold.wait}
  const attempt=f.switchTo()
  await entered.wait
  try{
    await assert.rejects(f.start(),/BUSY/)
    await assert.rejects(f.host().rebuildRetrievalIndex(),/BUSY/)
    await f.add('during-probe')
  }finally{hold.finish()}
  await assert.rejects(attempt,/SPACE_CHANGED/)
  f.state.beforeQuery=undefined
  assert.equal((await f.review()).spaceId,old.spaceId)
  await assert.rejects(f.host().startRetrievalGeneration({...f.scope(),selection:'whole-library',targetSpaceId:next.spaceId,
    reviewId:f.entry(all)!.reviewId}),/SPACE_CHANGED/)
  await f.fill()
  const fresh=await f.fill(undefined,old.spaceId)
  await f.switchTo()
  await f.switchTo(old.spaceId)
  await assert.rejects(f.switchTo(next.spaceId,fresh),/SPACE_CHANGED/)
}))

await test('an interrupted job stays paused after a cold restart and rechecks only its original identities',()=>check(async f=>{
  const trial=await f.fill([f.assets[0].id])
  await f.host().close()
  const db=new Database((await f.registry()).canonical)
  try{
    db.prepare("UPDATE jobs SET state='running',completed=0 WHERE id=?").run(trial.jobs[0].id)
    db.prepare("UPDATE items SET state='running' WHERE job=?").run(trial.jobs[0].id)
  }finally{db.close()}
  await f.reopen()
  const interrupted=await f.review()
  assert.equal(interrupted.jobs[0].state,'interrupted')
  assert.equal(f.state.encodes.length,3)
  await f.add('after-restart')
  await f.host().resumeRetrievalGeneration(f.scope(),trial.jobs[0].id)
  const finished=await f.wait()
  assert.equal(f.state.encodes.length,3)
  assert.equal(finished.jobs[0].total,1)
  assert.equal(f.entry(finished)?.missing,2)
  assert.equal(finished.spaceId,old.spaceId)
}))

await test('a failed item can be identified and retried independently, a weak qualification cannot replace the current space',()=>check(async f=>{
  f.state.failOne=true
  await f.start()
  const partial=await f.wait()
  const failure=partial.jobs[0].failures
  assert.equal(failure?.length,1)
  assert.equal(failure![0].code,'RETRIEVAL_IMAGE_UNSUPPORTED')
  assert.ok(f.assets.some(asset=>asset.id===failure![0].id))
  await f.host().resumeRetrievalGeneration(f.scope(),partial.jobs[0].id)
  const full=await f.wait()
  assert.equal(f.state.encodes.length,4)
  f.models.set(next.spaceId,{...next,imageChecks:{correct:0,total:2}})
  await assert.rejects(f.switchTo(next.spaceId,full),/NOT_QUALIFIED/)
  assert.equal(f.entry(await f.review())?.readyToSwitch,false)
  assert.equal((await f.review()).spaceId,old.spaceId)
}))

await test('recycled targets do not count as indexed, and reusing completed inputs never republishes the unchanged index',()=>check(async f=>{
  const entered=gate(),hold=gate()
  f.state.beforeImage=async()=>{entered.finish();await hold.wait}
  const [first,second]=[...f.assets].sort((a,b)=>a.id<b.id?-1:1)
  await f.start()
  await entered.wait
  try{
    assert.equal((await f.query()).matches[0].asset.title,'red')
    await f.trash(second.id)
  }finally{hold.finish()}
  const status=await f.wait()
  assert.equal(status.jobs[0].completed,2)
  assert.equal(status.jobs[0].skipped,1)
  assert.equal(status.total,1)
  assert.equal(f.entry(status)?.indexed,1)
  assert.equal(f.state.encodes.length,3)
  const db=new Database((await f.registry()).index,{readonly:true})
  try{
    const version=db.pragma('data_version',{simple:true})
    const same=await f.fill([first.id])
    assert.equal(same.jobs[0].completed,1)
    assert.equal(f.state.encodes.length,3)
    assert.equal(db.pragma('data_version',{simple:true}),version)
  }finally{db.close()}
}))

await test('a report alone cannot substitute for live paired image and multilingual subject checks on both runners',()=>check(async f=>{
  const at=await f.fill()
  for(const id of [next.spaceId,old.spaceId]){
    f.state.brokenSpace=id
    for(const language of ['zh','en','mixed']){
      f.state.brokenLanguage=language
      await assert.rejects(f.switchTo(next.spaceId,at),/RETRIEVAL_CAPABILITY_FAILED/)
      assert.equal((await f.review()).spaceId,old.spaceId)
    }
    f.state.brokenLanguage=''
    f.state.brokenImages=true
    await assert.rejects(f.switchTo(next.spaceId,at),/RETRIEVAL_CAPABILITY_FAILED/)
    f.state.brokenImages=false
  }
  f.state.imageProbes.length=0
  await f.switchTo()
  assert.deepEqual(f.state.imageProbes,[old.spaceId,old.spaceId,next.spaceId,next.spaceId])
  assert.equal(f.state.encodes.length,4)
}))

await test('invalid encoder descriptors do not become a prepared space, even on first use',()=>check(async f=>{
  for(const change of [{normalization:'none'},{encoding:'float16'},{imageRecipe:'different'},{dimension:512},{fingerprint:'bad'}]){
    f.models.set(next.spaceId,{...next,...change} as RetrievalQualification)
    await assert.rejects(f.start(),/RETRIEVAL_NOT_QUALIFIED/)
    assert.equal((await f.review()).spaceId,old.spaceId)
    assert.equal(f.state.encodes.length,2)
  }
}))

await test('disk exhaustion during creation of a replacement index never latches recovering or replaces a usable index',()=>check(async f=>{
  const index=(await f.registry()).index
  const open=syncFS.openSync
  try{
    syncFS.openSync=((file,flags,mode)=>{
      if(typeof file==='string'&&path.dirname(file)===path.dirname(index)&&path.basename(file).startsWith('asset-vector-index-')&&flags==='wx')
        throw Object.assign(Error('simulated capacity'),{code:'ENOSPC'})
      return open(file,flags,mode)
    }) as typeof open
    await assert.rejects(f.host().rebuildRetrievalIndex(),/RETRIEVAL_STORAGE_FULL/)
  }finally{syncFS.openSync=open}
  assert.equal((await f.registry()).index,index)
  assert.equal((await f.review()).state,'ready')
  assert.equal((await f.query()).matches[0].asset.title,'red')
  assert.equal((await f.host().rebuildRetrievalIndex()).state,'ready')
  assert.notEqual((await f.registry()).index,index)
  assert.equal(f.state.encodes.length,2)
}))

await test('withdrawing only the prepared candidate does not disable the independent trusted serving space',()=>check(async f=>{
  await f.fill()
  f.models.delete(next.spaceId)
  const ready=await f.review()
  assert.equal(ready.selectedSpaceId,null)
  assert.equal(f.entry(ready,old.spaceId)?.runnerAvailable,true)
  assert.equal(f.entry(ready,next.spaceId)?.runnerAvailable,false)
  assert.equal((await f.query()).mode,'semantic')
  await assert.rejects(f.switchTo(),/NOT_QUALIFIED/)
  const held=await f.query()
  assert.ok(held.nextCursor)
  f.models.delete(old.spaceId)
  await assert.rejects(f.query(held.nextCursor),/ASSET_SEARCH_CURSOR_EXPIRED|RETRIEVAL_NOT_QUALIFIED/)
  assert.equal((await f.query()).mode,'lexical-only')
}))

await test('a replacement index retains the old file and includes its space when estimating another rebuild',()=>check(async f=>{
  await f.fill()
  const saved=await f.registry()
  const base=await f.review()
  await f.host().rebuildRetrievalIndex()
  const estimate=f.entry(await f.review())!.estimatedPeakBytes
  const older=await fs.stat(saved.index)
  assert.ok(older.size>0)
  assert.ok(estimate>=f.entry(base)!.estimatedPeakBytes+older.size,JSON.stringify({estimate,older:older.size}))
}))

await test('10,001 pairs: unchanged polls reuse counts, a same-size replacement invalidates both spaces',()=>{
  const database=new Database(':memory:'),canonical=new Database(':memory:'),index=new Database(':memory:')
  try{
    database.exec(`
      CREATE TABLE assets(id TEXT PRIMARY KEY,file_type TEXT);
      CREATE TABLE asset_lifecycle(design_asset_identity TEXT PRIMARY KEY,lifecycle_state TEXT,revision TEXT);
      CREATE TABLE promotion_links(design_asset_identity TEXT PRIMARY KEY,candidate_identity TEXT);
      CREATE TABLE asset_candidates(candidate_identity TEXT PRIMARY KEY,grid_thumbnail_ref TEXT);
      WITH RECURSIVE numbers(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM numbers WHERE i<10001)
        INSERT INTO assets SELECT 'asset:'||i,'png' FROM numbers;
      INSERT INTO asset_lifecycle SELECT id,'active','initial' FROM assets;
      INSERT INTO promotion_links SELECT id,id FROM assets;
      INSERT INTO asset_candidates SELECT id,id FROM assets;`)
    canonical.exec('CREATE TABLE spaces(id TEXT PRIMARY KEY,qualification TEXT)')
    for(const model of [old,next])canonical.prepare('INSERT INTO spaces VALUES(?,?)').run(model.spaceId,JSON.stringify(model))
    const samples=Array.from({length:10001},(_,i)=>{
      const id='asset:'+(i+1)
      return {id,view:retrievalView({id,revision:'initial',thumbnailRef:id})}
    })
    for(const db of [canonical,index]){
      db.exec('CREATE TABLE vectors(space TEXT,id TEXT,view TEXT,vector BLOB,PRIMARY KEY(space,id,view))')
      const put=db.prepare('INSERT INTO vectors VALUES(?,?,?,zeroblob(3072))')
      db.transaction(()=>{for(const q of [old,next])for(const s of samples)put.run(q.spaceId,s.id,s.view)})()
    }
    const runtime={currentSpace:()=>next,qualificationForSpace:()=>old,subjectImages:async()=>[],
      embedImages:async()=>{throw Error('no inference during polling')},embedTexts:async()=>{throw Error('no inference during polling')}}
    const migration=createSpaceMigration({database,canonical,index:()=>index,indexGeneration:()=>'index',retainedIndexBytes:()=>0,
      generation:'scope',activeSpace:()=>old.spaceId,runtime:()=>runtime,assertAuthority:()=>{}})
    const start=performance.now()
    const prior=migration.reviews(10001,false)
    assert.equal(prior[1].readyToSwitch,true)
    const calculated=performance.now()
    for(let i=0;i<30;i++)assert.deepEqual(migration.reviews(10001,false),prior)
    const end=performance.now()
    database.exec("UPDATE asset_lifecycle SET revision='replacement' WHERE design_asset_identity='asset:10001'")
    const after=migration.reviews(10001,false)
    assert.ok(after.every(row=>row.indexed===10000&&row.stored===10000&&!row.readyToSwitch))
    assert.notEqual(after[1].reviewId,prior[1].reviewId)
    console.log(JSON.stringify({assets:10001,spaces:2,firstMs:calculated-start,cachedMeanMs:(end-calculated)/30,changedMs:performance.now()-end}))
  }finally{index.close();canonical.close();database.close()}
})

await test('a storage failure that also prevents saving the terminal job state can be reviewed and resumed',()=>check(async f=>{
  const db=new Database((await f.registry()).canonical)
  try{
    db.exec(`CREATE TRIGGER cannot_save_failed BEFORE UPDATE OF state ON jobs
      WHEN NEW.state='failed' BEGIN SELECT RAISE(ABORT,'capacity exhausted'); END;`)
    f.state.shortage=true
    await f.start()
    const job=(await f.wait()).jobs[0]
    assert.equal(job.state,'interrupted')
    assert.equal(job.error,'RETRIEVAL_STORAGE_FULL')
    assert.equal((await f.review()).spaceId,old.spaceId)
    db.exec('DROP TRIGGER cannot_save_failed')
    f.state.shortage=false
    await f.host().resumeRetrievalGeneration(f.scope(),job.id)
    const after=await f.wait()
    assert.equal(after.jobs[0].state,'complete')
    assert.equal(f.entry(after)?.indexed,2)
    assert.equal(f.state.encodes.length,4)
  }finally{db.close()}
}))
