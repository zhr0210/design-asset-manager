import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { createSpaceMigration, retrievalView } from '../src/main/retrieval-workspace/space-migration'
import type { RetrievalQualification } from '../src/shared/contracts/retrieval-workspace.contract'
import { check, gate, next, old } from './test-support/retrieval-library'

await test('one selected asset is a trial and does not replace the space in use', () => check(async f => {
  const partial = await f.fill([f.assets[0].id])
  assert.equal(partial.spaceId, old.spaceId)
  assert.equal(partial.total, 2)
  assert.equal(f.entry(partial)?.indexed, 1)
  assert.equal((await f.query()).matches[0].asset.title, 'red')
  assert.equal(f.state.encodes.length, 3)
}))

await test('one reported space ID cannot hide a mismatched encoder', () => check(async f => {
  f.state.spoof = true
  await assert.rejects(f.query(),/SPACE_CHANGED/)
  await f.start()
  const failed = await f.wait()
  assert.equal(failed.jobs[0].state,'failed')
  assert.equal(f.entry(failed)?.indexed,0)
  f.state.spoof = false
  await f.fill()
  f.models.delete(old.spaceId)
  assert.equal((await f.review()).spaceId,old.spaceId)
  assert.equal((await f.query()).mode,'lexical-only')
  f.models.set(next.spaceId,{...next,imageRecipe:'different' as typeof next.imageRecipe})
  await assert.rejects(f.start(),/NOT_QUALIFIED/)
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
  await assert.rejects(f.start(),/BUSY/)
  await f.reopen()
  f.state.beforeImage=undefined
  assert.equal((await f.review()).jobs[0].state,'interrupted')
  await f.host().resumeRetrievalGeneration(f.scope(),id)
  assert.equal((await f.wait()).jobs[0].state,'complete')
  assert.equal(f.state.encodes.length,4)
  assert.equal((await f.review()).spaceId,old.spaceId)
}))

await test('a new job repairs a damaged index row from the saved vector, and a backup keeps both spaces', () => check(async f => {
  await f.fill()
  await f.host().close()
  const target = [next.spaceId, f.assets.find(asset=>asset.title==='red')!.id]
  const read = async (file:'index'|'canonical') => {
    const db = new Database((await f.registry())[file],{readonly:true})
    try { return db.prepare('SELECT vector FROM vectors WHERE space=? AND id=?').pluck().get(...target) as Buffer } finally { db.close() }
  }
  const db = new Database((await f.registry()).index)
  try {
    const bytes=Buffer.alloc(768*4)
    bytes.writeFloatLE(1, 12)
    db.prepare('UPDATE vectors SET vector=? WHERE space=? AND id=?').run(bytes,...target)
  } finally { db.close() }
  assert.notDeepEqual(await read('index'), await read('canonical'))
  await f.reopen()
  await f.fill()
  assert.deepEqual(await read('index'), await read('canonical'))
  const archive = await f.backup()
  assert.equal(archive.vectors,4)
  assert.equal((await f.review()).indexed,0,'a backup holds the vectors, not the index')
  const restored = await f.fill(undefined,old.spaceId)
  assert.equal(restored.spaceId,old.spaceId)
  assert.equal(restored.indexed,2)
  assert.equal(f.entry(restored)?.indexed,0)
  assert.equal(f.entry(await f.fill())?.indexed,2)
  assert.equal(f.state.encodes.length,4,'nothing is encoded again')
}))

await test('an interrupted job waits after a cold restart and rechecks only its original identities',()=>check(async f=>{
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
  assert.equal(f.entry(finished)?.indexed,1)
  assert.equal(finished.spaceId,old.spaceId)
}))

await test('a failed item can be identified and retried independently',()=>check(async f=>{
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
  assert.equal(f.entry(full)?.indexed,2)
  assert.equal(full.spaceId,old.spaceId)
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

await test('invalid encoder descriptors do not become a prepared space, even on first use',()=>check(async f=>{
  for(const change of [{normalization:'none'},{encoding:'float16'},{imageRecipe:'different'},{dimension:512},{fingerprint:'bad'}]){
    f.models.set(next.spaceId,{...next,...change} as RetrievalQualification)
    await assert.rejects(f.start(),/RETRIEVAL_NOT_QUALIFIED/)
    assert.equal((await f.review()).spaceId,old.spaceId)
    assert.equal(f.state.encodes.length,2)
  }
}))

await test('withdrawing only the prepared candidate does not disable the independent trusted serving space',()=>check(async f=>{
  await f.fill()
  f.models.delete(next.spaceId)
  const ready=await f.review()
  assert.equal(ready.selectedSpaceId,null)
  assert.equal(f.entry(ready,old.spaceId)?.runnerAvailable,true)
  assert.equal(f.entry(ready,next.spaceId)?.runnerAvailable,false)
  assert.equal((await f.query()).mode,'semantic')
  const held=await f.query()
  assert.ok(held.nextCursor)
  f.models.delete(old.spaceId)
  await assert.rejects(f.query(held.nextCursor),/ASSET_SEARCH_CURSOR_EXPIRED|RETRIEVAL_NOT_QUALIFIED/)
  assert.equal((await f.query()).mode,'lexical-only')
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
    const runtime={currentSpace:()=>next,qualificationForSpace:()=>old,
      embedImages:async()=>{throw Error('no inference during polling')},embedTexts:async()=>{throw Error('no inference during polling')}}
    const migration=createSpaceMigration({database,canonical,index:()=>index,indexGeneration:()=>'index',
      activeSpace:()=>old.spaceId,runtime:()=>runtime})
    const start=performance.now()
    const prior=migration.reviews()
    assert.ok(prior.every(row=>row.indexed===10001&&row.runnerAvailable))
    const calculated=performance.now()
    for(let i=0;i<30;i++)assert.deepEqual(migration.reviews(),prior)
    const end=performance.now()
    database.exec("UPDATE asset_lifecycle SET revision='replacement' WHERE design_asset_identity='asset:10001'")
    const after=migration.reviews()
    assert.ok(after.every(row=>row.indexed===10000))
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

await test('lookups that ask for one page leave no pages behind and never run out of places',()=>check(async f=>{
  f.state.current=old.spaceId
  const once=()=>f.host().searchSemanticPage({...f.scope(),query:'红色 red',tagScope:'confirmed-only',mode:'semantic',limit:1,retainSnapshot:false})
  for(let n=0;n<20;n++){
    const page=await once()
    assert.equal(page.matches.length,1)
    assert.equal(page.nextCursor,null)
  }
  for(let n=0;n<16;n++)assert.ok((await f.query()).nextCursor)
  await assert.rejects(f.query(),/RETRIEVAL_QUERY_BUSY/)
  assert.equal((await once()).matches.length,1,'open pages elsewhere do not block a lookup')
}))

await test('closing the library interrupts preparation, and a job paused by an older version still continues',()=>check(async f=>{
  const reached=gate()
  f.state.beforeImage=signal=>new Promise((_,reject)=>{reached.finish();signal.addEventListener('abort',()=>reject(signal.reason),{once:true})})
  await f.start()
  await reached.wait
  await f.reopen()
  f.state.beforeImage=undefined
  const {id,state}=(await f.review()).jobs[0]
  assert.equal(state,'interrupted')
  await f.host().close()
  const db=new Database((await f.registry()).canonical)
  try{db.prepare("UPDATE jobs SET state='paused',error=NULL WHERE id=?").run(id)}finally{db.close()}
  await f.reopen()
  assert.equal((await f.review()).jobs[0].state,'paused')
  await f.host().resumeRetrievalGeneration(f.scope(),id)
  assert.equal((await f.wait()).jobs[0].state,'complete')
}))

await test('a library indexed by a retired model opens, answers by words, is backed up whole, and moves over with one job',()=>check(async f=>{
  f.models.delete(old.spaceId)
  await f.reopen()
  assert.equal((await f.query()).mode,'lexical-only')
  const image=await f.host().searchSemanticPage({...f.scope(),query:'',tagScope:'confirmed-only',mode:'image',limit:5,imageAssetId:f.assets[0].id})
  assert.equal(image.matches.length,0)
  assert.ok(image.notice)
  assert.equal((await f.backup()).vectors,2)
  const before=(await f.review()).servingGeneration!
  await f.start()
  const ready=await f.wait()
  assert.equal(ready.spaceId,next.spaceId)
  assert.equal(ready.indexed,2)
  assert.ok(ready.servingGeneration!>before)
  assert.equal((await f.query()).mode,'semantic')
  const db=new Database((await f.registry()).canonical,{readonly:true})
  try{assert.equal(db.prepare('SELECT COUNT(*) FROM vectors WHERE space=?').pluck().get(old.spaceId),2)}finally{db.close()}
}))
