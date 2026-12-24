import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'

// These are Host effects/lifecycle tests, independent of desktop load.
const fixtureAdmission=()=>createVisualAdmission({memory:()=>({free:16*1024**3,total:24*1024**3})})

async function fixture(admission?:ReturnType<typeof createVisualAdmission>, count=3) {
  const resources=admission??fixtureAdmission()
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-search-host-'))), library = path.join(root,'library')
  const files = Array.from({length:count},(_,i)=>path.join(root,`generated-${i+1}.png`))
  for (const file of files) await sharp({create:{width:32,height:24,channels:3,background:'#aabbcc'}}).png().toFile(file)
  const sourceBytes = await Promise.all(files.map(file=>fs.readFile(file)))
  const host = createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
    selectLibraryDirectory: async()=>({kind:'selected',directory:library}),
    selectLocalFiles:async()=>({kind:'selected',files:files.map(filePath=>({filePath}))}),
  },{admission:resources}))
  const plan = await host.prepareCreate(); if (plan.kind!=='planned') throw Error('fixture')
  await host.confirmCreate(plan.plan.receipt)
  const add = await host.prepareAddAssets(); if (add.kind!=='planned') throw Error('fixture')
  await host.dispatchAddAssets(add.plan.receipt)
  const scope = {libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!}
  const query = (text:string,limit=100,cursor?:string) => host.searchAssetPage({...scope,query:text,tagScope:'includes-pending',limit,...(cursor?{cursor}:{})})
  return { root,library,host,scope,query,close:async()=>{
    await host.close()
    resources.invalidate()
    assert.deepEqual(await Promise.all(files.map(file=>fs.readFile(file))),sourceBytes)
    assert.equal(path.dirname(root),await fs.realpath(os.tmpdir()))
    assert.ok(path.basename(root).startsWith('dam-search-host-'))
    await fs.rm(root,{recursive:true,force:true})
  } }
}

await test('AI folders include unpaged assets, ignore stale generations and track manual confirmation',async()=>{
  const f=await fixture(undefined,101)
  try {
    const { host,scope }=f
    const first=await f.query('')
    assert.equal(first.matches.length,100)
    const last=(await f.query('',100,first.nextCursor!)).matches[0].asset
    const target={...scope,assetId:last.id},context=await host.readTagIntentContext(target)
    const common={...target,sessionToken:context.sessionToken,allowUpgrade:true}
    const requestId='folder-tags-last'
    await host.saveTagIntent({...common,requestId,expectedSchemaVersion:context.schemaVersion,assetRevision:last.revision,
      previewGeneration:last.thumbnailRef,backendId:'synthetic',model:'synthetic',backendBindingSha256:'a'.repeat(64),
      recipeId:'independent-tags-v1',recipeVersion:'1'})
    await host.enableTagExecution({...common,expectedSchemaVersion:9})
    const claim=await host.claimTagExecution({...target,sessionToken:common.sessionToken,requestId,inputSha256:'b'.repeat(64),origin:'tags-only'})
    const attempt={...target,sessionToken:common.sessionToken,requestId,attemptToken:claim.attemptToken}
    await host.markTagExecutionSent(attempt)
    await host.commitTagExecution({...attempt,tags:['末页唯一']})
    const directory=await host.readAiFolders(scope)
    for(const id of ['ai:analyzed','ai:pending','ai:tag:末页唯一']){
      const summary=directory.find(f=>f.id===id)
      assert.equal(summary?.count,1)
      assert.deepEqual(summary?.coverIds,[last.id])
      const page=await host.searchAssetPage({...scope,query:'',tagScope:'confirmed-only',aiFolderId:id,limit:100})
      assert.equal(page.total,1)
      assert.equal(page.matches[0].asset.id,last.id)
    }
    await assert.rejects(host.readAiFolders({...scope,generation:'wrong-generation'}))
    const tag=await host.createTag({name:'末页唯一'})
    await host.batchAddTagsToAssets([last.id],[tag.id],scope)
    assert.equal((await host.readAiFolders(scope)).find(f=>f.id==='ai:pending')?.count,0)
    assert.equal((await host.readAiFolders(scope)).find(f=>f.id==='ai:tag:末页唯一')?.count,1)
    await host.close()
    await host.reopen()
    assert.equal((await host.readAiFolders(scope)).find(f=>f.id==='ai:pending')?.count,0)
    assert.ok((await host.listAssetTags(last.id)).some(item=>item.tagId===tag.id))
  } finally { await f.close() }
})

await test('Host applies each quick condition before paging, even if the only match is row 81',async()=>{
  const f=await fixture(undefined,81)
  try {
    const page=await f.query('',80)
    assert.equal(page.total,81)
    const firstIds=page.matches.map(m=>m.asset.id)
    const last=(await f.query('',80,page.nextCursor!)).matches[0].asset
    const tag=await f.host.createTag({name:'入选'})
    await f.host.batchAddTagsToAssets(firstIds,[tag.id])
    const org=await f.host.readOrganization(f.scope)
    const created=await f.host.writeOrganization({...f.scope,sessionToken:org.sessionToken,expectedRevision:org.revision,
      allowUpgrade:true,command:{kind:'create',folderKind:'assets',parentId:null,name:'入选',assetIds:firstIds}})
    const folderId=created.folders.find(v=>v.name==='入选')!.id
    // Media metadata fixture only. No video decoding or MP4 intake is asserted.
    const db=new Database(path.join(f.library,'.dam','library.sqlite'),{fileMustExist:true})
    try {db.prepare('UPDATE assets SET file_type=? WHERE id=?').run('mp4',last.id)} finally {db.close()}
    await f.host.rebuildSearchIndex()
    const base={...f.scope,query:'',tagScope:'confirmed-only' as const,limit:80}
    for(const condition of [{untagged:true},{unclassified:true},{mediaType:'video' as const},
        {untagged:true,unclassified:true,mediaType:'video' as const}]){
      for(const options of [{},{limit:1,sort:'oldest' as const},{query:'generated',limit:17},{retainSnapshot:false}]){
        const found=await f.host.searchAssetPage({...base,...condition,...options})
        assert.equal(found.total,1)
        assert.deepEqual(found.matches.map(m=>m.asset.id),[last.id])
        assert.equal(found.nextCursor,null)
      }
      assert.equal((await f.host.searchAssetPage({...base,...condition,folderId})).total,0)
    }
    const parse=JSON.parse
    let projections=0
    JSON.parse=(value,reviver)=>{
      if(typeof value==='string'&&value.includes('"thumbnailRef"')&&value.includes('"tagAliases"'))projections++
      return parse(value,reviver)
    }
    const first=await f.host.searchAssetPage({...base,limit:1,mediaType:'image'}).finally(()=>{JSON.parse=parse})
    assert.ok(projections<=1,`one thumbnail should not decode ${projections} full search documents`)
    assert.equal(first.total,80)
    assert.ok(first.nextCursor)
    await assert.rejects(f.host.searchAssetPage({...base,limit:1,mediaType:'video',cursor:first.nextCursor!}))
    for(const invalid of [{untagged:1},{unclassified:'yes'},{mediaType:'*'},{sort:'random'}]){
      await assert.rejects(f.host.searchAssetPage({...base,...invalid} as never))
    }
  } finally {await f.close()}
})

await test('Host color filtering measures controlled previews, persists coverage and enforces percentage without a model',async()=>{
  const f=await fixture()
  try {
    const input={...f.scope,query:'',tagScope:'includes-pending' as const,limit:1,color:{hex:'#AABBCC',minimumPercentage:99,tolerance:15}}
    const page=await f.host.searchAssetPage(input)
    assert.equal(page.total,3)
    assert.equal(page.matches.length,1)
    assert.equal(page.colors?.measured,3)
    assert.equal(page.colors?.unavailable,0)
    assert.equal(page.matches[0].explanation?.evidence.find(e=>e.kind==='color')?.match,'measured')
    assert.ok(page.matches[0].explanation?.evidence.some(e=>e.label.includes('100.00%')))
    assert.equal((await f.host.searchAssetPage({...input,color:{hex:'#FF0000',minimumPercentage:1,tolerance:15}})).total,0)
    await assert.rejects(f.host.searchAssetPage({...input,color:{...input.color,minimumPercentage:101}}))
    await assert.rejects(f.host.searchAssetPage({...input,color:{...input.color,extra:'not allowed'}}))
    await f.host.close();await f.host.reopen()
    const scope={libraryIdentity:f.host.inspect().identity!,generation:f.host.inspect().generation!}
    const reopened=await f.host.searchAssetPage({...input,...scope,limit:100})
    assert.equal(reopened.total,3);assert.equal(reopened.colors?.measured,3)
    const asset=reopened.matches[0].asset
    const trash=await f.host.prepareTrash({designAssetIdentity:asset.id,expectedRevision:asset.revision})
    if(trash.kind!=='planned')throw Error('fixture')
    await f.host.dispatchTrash({kind:'move-design-asset-to-trash',planReceipt:trash.plan.receipt,designAssetIdentity:asset.id,expectedRevision:asset.revision})
    assert.equal((await f.host.searchAssetPage({...input,...scope,limit:100})).total,2)
  }finally{await f.close()}
})

await test('Host color pages revalidate lifecycle after an awaited resource grant',async()=>{
 let release!:()=>void,entered!:()=>void
 const base=fixtureAdmission(),gate=new Promise<void>(resolve=>{release=resolve})
 const started=new Promise<void>(resolve=>{entered=resolve});let foreground=0
 const admission={...base,reserveLocalWork:async(...args:Parameters<typeof base.reserveLocalWork>)=>{
   const permit=await base.reserveLocalWork(...args)
   if(args[0]==='index'&&args[3]==='foreground'&&++foreground===2){entered();await gate}
   return permit
 }}
 const f=await fixture(admission)
 try{
   const target=(await f.host.listAssets())[0]
   const pending=f.host.searchAssetPage({...f.scope,query:'',tagScope:'includes-pending',limit:100,color:{hex:'#AABBCC',minimumPercentage:99,tolerance:15}})
   await started
   const plan=await f.host.prepareTrash({designAssetIdentity:target.id,expectedRevision:target.revision})
   if(plan.kind!=='planned')throw Error('fixture')
   await f.host.dispatchTrash({kind:'move-design-asset-to-trash',planReceipt:plan.plan.receipt,designAssetIdentity:target.id,expectedRevision:target.revision})
   release()
   const page=await pending
   assert.ok(page.matches.every(match=>match.asset.id!==target.id),'A held colour page must never return an asset trashed while it waits')
   assert.equal(page.matches.length,2)
 }finally{release();await f.close()}
})

await test('a filled color page rechecks earlier hits after a later page-fill iteration waits',async()=>{
 let release!:()=>void,entered!:()=>void,removeMiddle!:()=>Promise<void>
 const gate=new Promise<void>(resolve=>{release=resolve}),started=new Promise<void>(resolve=>{entered=resolve})
 const base=fixtureAdmission();let enabled=false,foreground=0
 const admission={...base,reserveLocalWork:async(...args:Parameters<typeof base.reserveLocalWork>)=>{
   const permit=await base.reserveLocalWork(...args)
   if(enabled&&args[0]==='index'&&args[3]==='foreground'){
     foreground++
     if(foreground===2)await removeMiddle()
     if(foreground===3){entered();await gate}
   }
   return permit
 }}
 const f=await fixture(admission)
 try{
   const order=(await f.query('',100)).matches.map(match=>match.asset)
   const trash=async(asset:typeof order[number])=>{const plan=await f.host.prepareTrash({designAssetIdentity:asset.id,expectedRevision:asset.revision})
     if(plan.kind!=='planned')throw Error('fixture');await f.host.dispatchTrash({kind:'move-design-asset-to-trash',planReceipt:plan.plan.receipt,designAssetIdentity:asset.id,expectedRevision:asset.revision})}
   removeMiddle=()=>trash(order[1]);enabled=true
   const pending=f.host.searchAssetPage({...f.scope,query:'',tagScope:'includes-pending',limit:2,color:{hex:'#AABBCC',minimumPercentage:99,tolerance:15}})
   await started;await trash(order[0]);release()
   const page=await pending
   assert.deepEqual(page.matches.map(match=>match.asset.id),[order[2].id],'The complete page must be current after its last await, including earlier accumulated hits')
 }finally{release();await f.close()}
})

await test('Host text source scopes distinguish names, confirmed aliases and human descriptions; row-only edits retain frozen paging',async()=>{
 const f=await fixture()
 try{
   const first=await f.query('generated',1),remaining=(await f.host.listAssets()).filter(a=>a.id!==first.matches[0].asset.id)
   const id=remaining[0].id
   await f.host.updateAssetCaption(id,'中文咖啡与唯一人工词')
   const input={...f.scope,query:'唯一人工词',tagScope:'includes-pending' as const,limit:100}
   assert.deepEqual((await f.host.searchAssetPage({...input,fields:['description']})).matches.map(m=>m.asset.id),[id])
   assert.equal((await f.host.searchAssetPage({...input,fields:['name']})).matches.length,0)
   const tag=await f.host.createTag({name:'已确认主题'});await f.host.addTagToAsset(id,tag.id);await f.host.createTagAlias(tag.id,'独立别名词')
   assert.equal((await f.host.searchAssetPage({...input,query:'独立别名词',fields:['tags']})).matches.length,1)
   assert.equal((await f.host.searchAssetPage({...input,query:'独立别名词',fields:['ai-tags']})).matches.length,0)
   await assert.rejects(f.host.searchAssetPage({...input,fields:['not-a-field']}))
   const second=await f.query('generated',1,first.nextCursor!)
   const third=second.nextCursor?await f.query('generated',1,second.nextCursor):{matches:[]}
   const matches=[...second.matches,...third.matches]
   assert.equal(matches.length,2,'Updating metadata must refresh rows without silently losing members of an existing snapshot')
   assert.ok(matches.some(m=>m.asset.id===id&&m.asset.aiCaption==='中文咖啡与唯一人工词'))
 }finally{await f.close()}
})

await test('Host search indexes Chinese cross-field edits and aliases, excludes stale hits, and pages a stable query snapshot',async()=>{
  const f = await fixture()
  try {
    const first = await f.query('generated',1)
    assert.equal(first.total,3); assert.equal(first.matches.length,1); assert.ok(first.nextCursor)
    const second = await f.query('generated',1,first.nextCursor!)
    assert.notEqual(first.matches[0].asset.id,second.matches[0].asset.id)
    const id = first.matches[0].asset.id
    await f.host.updateAssetCaption(id,'青绿色咖啡杯放在木桌上')
    const combined = await f.query('咖啡 generated')
    assert.deepEqual(combined.matches.map(match=>match.asset.id),[id])
    assert.ok(combined.matches[0].explanation?.evidence.some(e=>e.kind==='description'))
    const tag = await f.host.createTag({name:'中文标签'})
    await f.host.addTagToAsset(id,tag.id); await f.host.createTagAlias(tag.id,'coffee')
    assert.deepEqual((await f.query('coffee')).matches.map(match=>match.asset.id),[id])
    const frozen = await f.query('coffee',1)
    await f.host.updateAssetCaption(id,'红色杯子'); await f.host.removeTagAlias(tag.id,'coffee')
    assert.equal((await f.query('咖啡')).matches.length,0)
    assert.equal((await f.query('coffee')).matches.length,0)
    const context = (await f.host.readAssetContext([id])).assets[0]
    const trash = await f.host.prepareTrash({designAssetIdentity:id,expectedRevision:context.revision})
    if (trash.kind!=='planned') throw Error('fixture')
    await f.host.dispatchTrash({kind:'move-design-asset-to-trash',planReceipt:trash.plan.receipt,designAssetIdentity:id,expectedRevision:context.revision})
    assert.equal((await f.query('generated')).total,2)
    assert.equal((await f.host.readSearchIndex()).state,'ready')
    await assert.rejects(f.host.searchAssetPage({...f.scope,query:'other',tagScope:'includes-pending',limit:1,cursor:first.nextCursor!}))
    assert.equal(frozen.matches[0].asset.id,id)
    for(let refresh=0;refresh<25;refresh++)assert.equal((await f.query('generated')).total,2,
      'Completed one-page queries must not exhaust the snapshot budget during analysis notifications')
  } finally { await f.close() }
})
await test('Host folder search counts only canonical members and rechecks membership for a later frozen page',async()=>{
 const f=await fixture();try{
   const ids=(await f.host.listAssets()).map(a=>a.id),before=await f.host.readOrganization(f.scope)
   const created=await f.host.writeOrganization({...f.scope,sessionToken:before.sessionToken,expectedRevision:before.revision,allowUpgrade:true,command:{kind:'create',folderKind:'assets',parentId:null,name:'范围',assetIds:ids.slice(0,2)}})
   const folderId=created.folders.find(v=>v.name==='范围')!.id,input={...f.scope,query:'generated',tagScope:'includes-pending' as const,folderId,limit:1}
   const page=await f.host.searchAssetPage(input);assert.equal(page.total,2);assert.ok(page.nextCursor)
   const removed=ids.slice(0,2).find(id=>id!==page.matches[0].asset.id)!
   await f.host.writeOrganization({...f.scope,sessionToken:created.sessionToken,expectedRevision:created.revision,allowUpgrade:false,command:{kind:'remove-assets',folderId,assetIds:[removed]}})
   assert.equal((await f.host.searchAssetPage({...input,cursor:page.nextCursor!})).matches.length,0)
   assert.equal((await f.host.searchAssetPage({...input,limit:100})).total,1)
 }finally{await f.close()}
})

await test('owned derived index generations rebuild and recover corrupted data while source content and ordinary reopen remain usable',async()=>{
  const f=await fixture()
  try {
    const before=await f.query('generated',1), oldGeneration=before.index.indexGeneration
    const rebuilt=await f.host.rebuildSearchIndex()
    assert.equal(rebuilt.state,'ready'); assert.notEqual(rebuilt.indexGeneration,oldGeneration)
    assert.equal((await f.query('generated',1,before.nextCursor!)).matches.length,1)
    await f.host.close(); await f.host.reopen()
    assert.equal((await f.query('generated')).total,3)
    await f.host.close()
    const owner=JSON.parse(await fs.readFile(path.join(f.library,'.dam','.dam-asset-search.json'),'utf8'))
    assert.match(owner.file,/^asset-search-[a-f0-9-]{36}\.sqlite$/)
    const derived=path.resolve(f.library,'.dam',owner.file)
    assert.equal(path.dirname(derived),path.resolve(f.library,'.dam'))
    await fs.writeFile(derived,'controlled corruption of a disposable derived index')
    await f.host.reopen()
    assert.equal((await f.host.listAssets()).length,3)
    assert.equal((await f.query('generated')).total,3)
    assert.equal(await fs.readFile(derived,'utf8'),'controlled corruption of a disposable derived index')
  } finally { await f.close() }
})

await test('row refreshes do not retain unused paging snapshots or consume existing user cursors',async()=>{
 const f=await fixture()
 try{
   const user=await f.query('generated',1);assert.ok(user.nextCursor)
   const input={...f.scope,query:'generated',tagScope:'includes-pending' as const,limit:1,retainSnapshot:false}
   for(let refresh=0;refresh<25;refresh++){
     const page=await f.host.searchAssetPage(input)
     assert.equal(page.total,3);assert.equal(page.matches.length,1)
     assert.equal(page.nextCursor,null,'Row refresh never promises a cursor its consumer discards')
   }
   assert.equal((await f.query('generated',1,user.nextCursor!)).matches.length,1,'Existing user paging survives row refreshes')
   await assert.rejects(f.host.searchAssetPage({...input,retainSnapshot:'no'}))
   await assert.rejects(f.host.searchAssetPage({...input,cursor:user.nextCursor!}))
 }finally{await f.close()}
})
await test('transient refreshes remain available at the retained-snapshot limit without weakening that limit',async()=>{
 const f=await fixture()
 try{
   const pages=[]
   for(let n=0;n<16;n++)pages.push(await f.query('generated',1))
   await assert.rejects(f.query('generated',1),'The retained query bound stays at 16')
   const refresh=await f.host.searchAssetPage({...f.scope,query:'generated',tagScope:'includes-pending',limit:1,retainSnapshot:false})
   assert.equal(refresh.total,3);assert.equal(refresh.nextCursor,null)
   for(const page of pages)assert.equal((await f.query('generated',1,page.nextCursor!)).matches.length,1)
   await assert.rejects(f.query('generated',1),'Refreshing rows does not evict or exceed retained query leases')
 }finally{await f.close()}
})

await test('unfiltered transient row pages match ordinary ordering and recheck lifecycle after resource admission',async()=>{
 const base=fixtureAdmission();let enabled=false,remove!:()=>Promise<void>
 const admission={...base,reserveLocalWork:async(...args:Parameters<typeof base.reserveLocalWork>)=>{
  const permit=await base.reserveLocalWork(...args)
  if(enabled&&args[0]==='index'&&args[3]==='foreground'){enabled=false;await remove()}
  return permit
 }}
 const f=await fixture(admission)
 try{
  const input={...f.scope,query:'',tagScope:'includes-pending' as const,limit:1}
  const ordinary=await f.host.searchAssetPage(input)
  const transient=await f.host.searchAssetPage({...input,retainSnapshot:false})
  assert.equal(transient.total,ordinary.total);assert.deepEqual(transient.matches,ordinary.matches);assert.equal(transient.nextCursor,null)
  const asset=ordinary.matches[0].asset
  remove=async()=>{const plan=await f.host.prepareTrash({designAssetIdentity:asset.id,expectedRevision:asset.revision});if(plan.kind!=='planned')throw Error('fixture');await f.host.dispatchTrash({kind:'move-design-asset-to-trash',planReceipt:plan.plan.receipt,designAssetIdentity:asset.id,expectedRevision:asset.revision})}
  enabled=true
  const fresh=await f.host.searchAssetPage({...input,retainSnapshot:false})
  assert.equal(fresh.matches.length,1);assert.notEqual(fresh.matches[0].asset.id,asset.id,'Transient page may not return an asset removed during admission')
  assert.equal((await f.host.searchAssetPage({...input,query:'generated-1',retainSnapshot:false})).total, (await f.host.searchAssetPage({...input,query:'generated-1'})).total,'Filtered transient queries retain their own exact membership')
 }finally{await f.close()}
})
