import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import {backupClosedLibrary,restoreLibraryArchive} from '../src/main/library-lifecycle/closed-library-backup'
import {createActiveLibraryHost} from '../src/main/library-lifecycle'
import {createProductionActiveLibraryHostDependencies} from '../src/main/library-lifecycle/production-active-library-dependencies'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import {parseAssetSemanticSearch} from '../src/shared/contracts/retrieval-workspace.contract'
import type {RetrievalQualification} from '../src/shared/contracts/retrieval-workspace.contract'

const vector=(index:number)=>Array.from({length:768},(_,i)=>i===index?1:0)
const space:RetrievalQualification={fingerprint:'a'.repeat(64),spaceId:'b'.repeat(64),dimension:768,encoding:'float32-le',normalization:'l2',distance:'cosine',
  imageRecipe:'siglip2-rgb-224-v1',textRecipe:'siglip2-original-text-64-v1',testedAt:'2026-10-07T00:00:00Z',peakRamBytes:1000,
  languages:['zh','en','mixed'].map(language=>({language:language as 'zh'|'en'|'mixed',correct:2,total:2}))}

/** Listing and search have two places of their own; a lookup only waits when both are taken. */
async function holdLookups(admission:ReturnType<typeof createVisualAdmission>){
  const held=await Promise.all([1,2].map(()=>admission.reserveLocalWork('index',1,new AbortController().signal)))
  return{release(){for(const permit of held)permit.release()}}
}

await test('Host canonical image vectors support filtered multilingual fixture queries and stable paging; derived rebuilding and reopening never re-embed',async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-retrieval-host-'))),library=path.join(root,'library')
  const sources=['red','blue','green'].map(v=>path.join(root,v+'.png'))
  for(const [i,file] of sources.entries())await sharp({create:{width:100,height:100,channels:3,background:['#ee1010','#1010ee','#10ee10'][i]}}).png().toFile(file)
  const originals=await Promise.all(sources.map(f=>fs.readFile(f)))
  let imageCalls=0,textCalls=0,retrievalAvailable=true
  let imageGate:{entered():void;release:Promise<void>}|undefined
  // Host filtering/cursor/rebuild fixture, not a desktop pressure measurement.
  const admission=createVisualAdmission({policy:{mode:'quiet',reserveFraction:.1},
    memory:()=>({free:16*1024**3,total:24*1024**3})})
  // A deterministic dependency fixture tests Host effects/filtering/recovery;
  // it is never provided by Main and proves no real multilingual model quality.
  const runtime={currentSpace:()=>space,
    embedImages:async(images:Uint8Array[])=>{imageCalls+=images.length;if(imageGate){imageGate.entered();await imageGate.release}return{space,vectors:await Promise.all(images.map(async bytes=>{
      const {channels}=await sharp(bytes).stats();return vector(channels[0].mean>channels[1].mean&&channels[0].mean>channels[2].mean?0:channels[2].mean>channels[1].mean?1:2)}))}},
    embedTexts:async(texts:string[])=>{textCalls+=texts.length;return{space,vectors:texts.map(()=>vector(0))}}}
  const host=createActiveLibraryHost(createProductionActiveLibraryHostDependencies({selectLibraryDirectory:async()=>({kind:'selected',directory:library}),
    selectLocalFiles:async()=>({kind:'selected',files:sources.map(filePath=>({filePath}))})},{retrievalRuntime:()=>retrievalAvailable?runtime:undefined,admission}))
  const scope=()=>({libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!})
  const query=(text:string,tagQueries?:string[],cursor?:string)=>host.searchSemanticPage({...scope(),query:text,mode:'semantic',tagScope:'includes-pending',tagQueries,limit:1,cursor})
  try{
    const plan=await host.prepareCreate();if(plan.kind!=='planned')throw Error('fixture');await host.confirmCreate(plan.plan.receipt)
    const add=await host.prepareAddAssets();if(add.kind!=='planned')throw Error('fixture');await host.dispatchAddAssets(add.plan.receipt)
    const assets=await host.listAssets(),red=assets.find(a=>a.title==='red')!
    // Current tag receipts on two non-red assets: a red-first vector query
    // must filter this dynamic folder before ranking/pagination, not afterwards.
    for(const asset of assets.filter(a=>a.id!==red.id)){
      const tagScope={...scope(),assetId:asset.id},context=await host.readTagIntentContext(tagScope)
      const requestId='folder-tags-'+asset.title
      await host.saveTagIntent({...tagScope,sessionToken:context.sessionToken,expectedSchemaVersion:context.schemaVersion,
        allowUpgrade:true,requestId,assetRevision:asset.revision,previewGeneration:asset.thumbnailRef,
        backendId:'synthetic',model:'synthetic',backendBindingSha256:'a'.repeat(64),recipeId:'independent-tags-v1',recipeVersion:'1'})
      if(context.schemaVersion<10)await host.enableTagExecution({...tagScope,sessionToken:context.sessionToken,expectedSchemaVersion:9,allowUpgrade:true})
      const claim=await host.claimTagExecution({...tagScope,sessionToken:context.sessionToken,requestId,inputSha256:'b'.repeat(64),origin:'tags-only'})
      await host.markTagExecutionSent({...tagScope,sessionToken:context.sessionToken,requestId,attemptToken:claim.attemptToken})
      await host.commitTagExecution({...tagScope,sessionToken:context.sessionToken,requestId,attemptToken:claim.attemptToken,tags:['咖啡']})
    }
    await host.startRetrievalGeneration({...scope(),selection:'whole-library'})
    for(let i=0;i<300;i++){const value=await host.readRetrievalCoverage();if(value.jobs[0]?.state==='complete')break;await new Promise(r=>setTimeout(r,10))}
    const initialCoverage=await host.readRetrievalCoverage()
    if(initialCoverage.indexed!==3)process.stdout.write(JSON.stringify({initialCoverage,imageCalls})+'\n')
    assert.equal(initialCoverage.indexed,3);assert.equal(imageCalls,3)
    const first=await query('red 红色');assert.equal(first.matches[0].asset.id,red.id);assert.equal(first.mode,'semantic')
    assert.ok(first.matches[0].explanation?.evidence.some(e=>e.kind==='semantic'));assert.ok(first.nextCursor)
    const second=await query('red 红色',undefined,first.nextCursor!);assert.notEqual(second.matches[0].asset.id,red.id)
    assert.equal(textCalls,1,'Paging the frozen plan must not run the query model again')
    const dynamic={...scope(),query:'red',mode:'semantic' as const,tagScope:'includes-pending' as const,limit:1,aiFolderId:'ai:tag:咖啡'}
    const folderFirst=await host.searchSemanticPage(dynamic)
    assert.equal(folderFirst.total,2)
    assert.notEqual(folderFirst.matches[0].asset.id,red.id)
    assert.ok(folderFirst.nextCursor)
    const folderSecond=await host.searchSemanticPage({...dynamic,cursor:folderFirst.nextCursor!})
    assert.equal(folderSecond.total,2);assert.equal(folderSecond.matches.length,1)
    assert.notEqual(folderSecond.matches[0].asset.id,red.id)
    assert.notEqual(folderSecond.matches[0].asset.id,folderFirst.matches[0].asset.id)
    await assert.rejects(host.searchSemanticPage({...dynamic,aiFolderId:'ai:analyzed',cursor:folderFirst.nextCursor!}))
    const {mode:dynamicMode,...dynamicLexical}=dynamic
    assert.equal((await host.searchAssetPage({...dynamicLexical,query:''})).total,2)
    for(const aiFolderId of ['ai:analyzed','ai:pending'])assert.equal((await host.searchAssetPage({...dynamicLexical,query:'',aiFolderId})).total,2)
    for(const aiFolderId of ['ai:tag:','ai:other','ai:tag: Coffee','ai:tag:coffee\n'])await assert.rejects(host.searchSemanticPage({...dynamic,aiFolderId}))
    const dynamicHybrid=await host.searchSemanticPage({...dynamic,query:'咖啡',mode:'hybrid',limit:100})
    assert.equal(dynamicHybrid.total,2);assert.ok(dynamicHybrid.matches.every(m=>m.asset.id!==red.id))
    const blueFolder=await host.searchSemanticPage({...dynamic,limit:100,color:{hex:'#1010EE',minimumPercentage:99,tolerance:15}})
    assert.equal(blueFolder.total,1);assert.equal(blueFolder.matches[0].asset.title,'blue')
    const tag=await host.createTag({name:'保留'});await host.addTagToAsset(red.id,tag.id)
    const filtered=await query('a red object',['tag:保留']);assert.equal(filtered.total,1);assert.equal(filtered.matches[0].asset.id,red.id)
    const colorInput={...scope(),query:'red 红色',mode:'semantic' as const,tagScope:'includes-pending' as const,limit:100,color:{hex:'#1010EE',minimumPercentage:99,tolerance:15}}
    const blueOnly=await host.searchSemanticPage(colorInput)
    assert.equal(blueOnly.total,1);assert.equal(blueOnly.matches[0].asset.title,'blue','Colour is a hard condition, even when the vector query ranks red first')
    assert.equal(blueOnly.colors?.measured,3);assert.equal(blueOnly.colors?.total,3)
    assert.ok(blueOnly.matches[0].explanation?.evidence.some(e=>e.kind==='color'))
    assert.equal((await host.searchSemanticPage({...colorInput,color:{hex:'#FFFFFF',minimumPercentage:99,tolerance:15}})).total,0)
    const org=await host.readOrganization(scope()),folder=await host.writeOrganization({...scope(),sessionToken:org.sessionToken,expectedRevision:org.revision,allowUpgrade:true,command:{kind:'create',folderKind:'assets',parentId:null,name:'蓝色范围',assetIds:[assets.find(a=>a.title==='blue')!.id]}})
    const inFolder=await host.searchSemanticPage({...scope(),folderId:folder.folders.find(f=>f.name==='蓝色范围')!.id,query:'a red object',mode:'semantic',tagScope:'includes-pending',limit:100})
    assert.equal(inFolder.total,1);assert.equal(inFolder.matches[0].asset.title,'blue','Semantic ranking cannot widen the explicit folder condition')
    const hard={...scope(),query:'red',tagScope:'confirmed-only' as const,limit:1,untagged:true,unclassified:true}
    for(const mode of ['semantic','hybrid'] as const){
      const result=await host.searchSemanticPage({...hard,mode})
      assert.equal(result.total,1)
      assert.equal(result.matches[0].asset.title,'green')
      assert.equal((await host.searchSemanticPage({...hard,mode,mediaType:'video'})).total,0)
    }
    assert.throws(()=>parseAssetSemanticSearch({...hard,mode:'semantic',sort:'oldest'}))
    retrievalAvailable=false
    const pureImage=await host.searchSemanticPage({...scope(),mode:'image',imageAssetId:red.id,query:'',tagScope:'confirmed-only',limit:10})
    assert.equal(pureImage.total,0)
    assert.deepEqual(pureImage.matches,[])
    assert.match(pureImage.notice!,/以图/)
    assert.equal((await host.searchSemanticPage({...hard,mode:'semantic'})).total,0)
    const fallback=await host.searchSemanticPage({...scope(),folderId:folder.folders.find(f=>f.name==='蓝色范围')!.id,query:'red',mode:'semantic',tagScope:'includes-pending',limit:100})
    assert.equal(fallback.mode,'lexical-only')
    assert.equal(fallback.total,0,'An unavailable semantic model must not broaden the chosen folder in lexical fallback')
    assert.deepEqual(fallback.matches,[])
    const fallbackSlot=await holdLookups(admission)
    const cancelledFallback=host.searchSemanticPage({...scope(),query:'red',mode:'semantic',tagScope:'includes-pending',limit:100,queryId:'cancelled-fallback'})
    const fallbackSettled=cancelledFallback.then(()=>({returned:true}),()=>({returned:false}))
    let fallbackDeadline:ReturnType<typeof setTimeout>|undefined
    try{
      for(let i=0;i<100&&admission.resourceStatus().waiting===0;i++)await new Promise(resolve=>setTimeout(resolve,5))
      assert.ok(admission.resourceStatus().waiting>0)
      await host.cancelSemanticQuery(scope(),'cancelled-fallback')
      const outcome=await Promise.race([fallbackSettled,new Promise<never>((_,reject)=>{fallbackDeadline=setTimeout(()=>reject(Error('Lexical-only fallback must respect query cancellation')),1500)})])
      assert.equal(outcome.returned,false)
    }finally{clearTimeout(fallbackDeadline);fallbackSlot.release();await fallbackSettled}
    retrievalAvailable=true
    const otherLookup=await admission.reserveLocalWork('index',1,new AbortController().signal)
    const hybridQuery=host.searchSemanticPage({...scope(),query:'red',mode:'hybrid',tagScope:'includes-pending',limit:100,queryId:'single-slot-hybrid'})
    let queryDeadline:ReturnType<typeof setTimeout>|undefined
    try{
      const hybrid=await Promise.race([hybridQuery,new Promise<never>((_,reject)=>{queryDeadline=setTimeout(()=>reject(Error('Hybrid search must complete while only one request slot is available')),1500)})])
      assert.equal(hybrid.matches[0].asset.id,red.id)
      assert.equal(hybrid.matches[0].explanation?.lane,'hybrid')
      assert.equal(admission.resourceStatus().requests,0)
    }finally{
      otherLookup.release()
      clearTimeout(queryDeadline)
      await host.cancelSemanticQuery(scope(),'single-slot-hybrid')
      await hybridQuery.catch(()=>{})
    }
    const vectorRegistry=path.join(library,'.dam/.dam-asset-retrieval.json')
    const beforeCancelledIndex=JSON.parse(await fs.readFile(vectorRegistry,'utf8')).index
    const heldSlot=await holdLookups(admission)
    const cancelled=host.searchSemanticPage({...scope(),query:'red',mode:'semantic',tagScope:'includes-pending',limit:100,queryId:'cancelled-index-admission'})
    const settled=cancelled.then(()=>({returned:true}),()=>({returned:false}))
    try{
      for(let i=0;i<100&&admission.resourceStatus().waiting===0;i++)await new Promise(resolve=>setTimeout(resolve,5))
      assert.ok(admission.resourceStatus().waiting>0)
      await host.cancelSemanticQuery(scope(),'cancelled-index-admission')
      assert.equal((await settled).returned,false)
    }finally{heldSlot.release()}
    await host.rebuildRetrievalIndex()
    assert.notEqual(JSON.parse(await fs.readFile(vectorRegistry,'utf8')).index,beforeCancelledIndex)
    // Windows will refuse this physical rename if an obsolete SQLite reader is
    // still pinned after cancelled admission. Never touch the current index.
    await fs.rename(path.join(library,'.dam',beforeCancelledIndex),path.join(library,'.dam',beforeCancelledIndex+'.retired-check'))
    const generation=first.coverage.indexGeneration
    const rebuilt=await host.rebuildRetrievalIndex();assert.notEqual(rebuilt.indexGeneration,generation);assert.equal(imageCalls,3)
    await host.close()
    const archive=await backupClosedLibrary(library,root)
    assert.equal(archive.vectors,3)
    const restored=await restoreLibraryArchive(path.join(root,archive.directoryName),root)
    const separate=path.join(root,restored.directoryName)
    assert.ok(!(await fs.readdir(path.join(separate,'.dam'))).some(f=>f.startsWith('asset-vector-index-')))
    const replica=createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
      selectLibraryDirectory:async()=>({kind:'selected',directory:separate}),selectLocalFiles:async()=>({kind:'cancelled'})
    },{admission}))
    try{
      await replica.open()
      const s={libraryIdentity:replica.inspect().identity!,generation:replica.inspect().generation!}
      assert.equal((await replica.searchAssetPage({...s,query:'red',tagScope:'confirmed-only',limit:1})).total,1)
      const status=await replica.rebuildRetrievalIndex()
      assert.equal(status.indexed,3)
      assert.equal(status.spaceId,space.spaceId)
      assert.equal(imageCalls,3,'Restoring canonical vectors needs no model or inference')
    } finally {await replica.close()}
    const canonicalPath=path.join(separate,'.dam',JSON.parse(await fs.readFile(path.join(separate,'.dam','.dam-asset-retrieval.json'),'utf8')).canonical)
    const damaged=new Database(canonicalPath,{fileMustExist:true})
    try{damaged.prepare('UPDATE spaces SET qualification=?').run(JSON.stringify({...space,dimension:512}))}finally{damaged.close()}
    await assert.rejects(backupClosedLibrary(separate,root),'A mismatched model space cannot be advertised as recoverable')
    await host.reopen()
    assert.equal((await query('红色画面')).matches[0].asset.id,red.id);assert.equal(imageCalls,3,'Reopening keeps canonical results')
    const canonicalFile=path.join(library,'.dam',JSON.parse(await fs.readFile(vectorRegistry,'utf8')).canonical)
    const savedVectors=()=>{const database=new Database(canonicalFile,{readonly:true,fileMustExist:true})
      try{return database.prepare<[],{space:string;id:string;view:string;input_sha:string;vector:Buffer;created_at:string}>('SELECT * FROM vectors ORDER BY space,id,view').all()
        .map(({vector,...metadata})=>({...metadata,vectorSha256:createHash('sha256').update(vector).digest('hex')}))}finally{database.close()}}
    const canonicalBeforeReuse=savedVectors()
    await host.startRetrievalGeneration({...scope(),selection:'selected',assetIds:[red.id]})
    for(let i=0;i<300;i++){if((await host.readRetrievalCoverage()).jobs[0]?.state==='complete')break;await new Promise(r=>setTimeout(r,10))}
    assert.equal(imageCalls,3,'An unchanged canonical input is reused by an explicit coverage request')
    assert.deepEqual(savedVectors(),canonicalBeforeReuse,'Reusing vectors must preserve the original canonical bytes and generation time')
    const imageQuery={...scope(),query:'',mode:'image' as const,imageAssetId:red.id,tagScope:'includes-pending' as const,limit:1}
    const imagePage=await host.searchSemanticPage(imageQuery)
    assert.ok(imagePage.nextCursor)
    assert.equal(imageCalls,3,'a library example must use its current canonical vector without another model run')
    const folderId=folder.folders.find(f=>f.name==='蓝色范围')!.id
    const local=await host.searchSemanticPage({...imageQuery,folderId},'desktop')
    assert.equal(local.matches[0].asset.title,'blue')
    const grant='query-file:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const request={...scope(),mode:'image' as const,externalGrant:grant,query:'',folderId,tagScope:'includes-pending' as const,limit:1}
    const closed=new AbortController()
    closed.abort()
    await assert.rejects(host.searchSemanticPage(request,'browser',originals[0],closed.signal))
    assert.equal(imageCalls,3,'revocation before reaching the Host must prevent image encoding')
    await assert.rejects(host.searchSemanticPage({...imageQuery,imageRevision:'obsolete'}),/EXPIRED/)
    const external=await host.searchSemanticPage(request,'browser',originals[0],new AbortController().signal)
    assert.deepEqual(external.matches,local.matches,'both image routes observe the same hard filter and explain the same rankings')
    assert.equal(external.total,local.total)
    assert.ok(external.matches[0].explanation?.evidence.some(e=>e.kind==='image-example'))
    assert.ok(!JSON.stringify(external).includes(grant))
    assert.equal(imageCalls,4)
    assert.deepEqual(savedVectors(),canonicalBeforeReuse,'a temporary example has no new durable vector')
    let entered!:()=>void,release!:()=>void
    const enteredPromise=new Promise<void>(resolve=>{entered=resolve})
    imageGate={entered,release:new Promise<void>(resolve=>{release=resolve})}
    const access=new AbortController()
    const lostReceipt=assert.rejects(host.searchSemanticPage(request,'browser',originals[0],access.signal))
    try{
      await enteredPromise
      access.abort()
    }finally{release();await lostReceipt;imageGate=undefined}

    const lock=await holdLookups(admission)
    const pendingImage=host.searchSemanticPage({...imageQuery,queryId:'source-changed-during-ranking'})
    const pendingResult=pendingImage.then(()=>({returned:true,error:''}),error=>({returned:false,error:String(error)}))
    try{
      for(let i=0;i<120&&admission.resourceStatus().waiting===0;i++)await new Promise(resolve=>setTimeout(resolve,5))
      assert.ok(admission.resourceStatus().waiting>0)
      const context=(await host.readAssetContext([red.id])).assets[0]
      const trash=await host.prepareTrash({designAssetIdentity:red.id,expectedRevision:context.revision})
      if(trash.kind!=='planned')throw Error('fixture trash')
      await host.dispatchTrash({kind:'move-design-asset-to-trash',planReceipt:trash.plan.receipt,designAssetIdentity:red.id,expectedRevision:context.revision})
      lock.release()
      const outcome=await pendingResult
      assert.equal(outcome.returned,false,'An in-flight image query must reject when its library source is no longer active')
      assert.match(outcome.error,/RETRIEVAL_QUERY_IMAGE_EXPIRED/)
      await assert.rejects(host.searchSemanticPage({...imageQuery,cursor:imagePage.nextCursor!}),/RETRIEVAL_QUERY_IMAGE_EXPIRED/)
    }finally{lock.release();await pendingResult}
  }finally{await host.close();admission.invalidate();assert.deepEqual(await Promise.all(sources.map(f=>fs.readFile(f))),originals);await fs.rm(root,{recursive:true,force:true})}
})

await test('text search keeps only relevant pictures and answers with text matches while the encoder is still loading',async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-retrieval-relevance-'))),library=path.join(root,'library')
  // [closeness to the query, closeness to the everyday baseline words]: 'unrelated' is close to everything and has the highest raw score.
  const shades={near:[.66,.54],close:[.64,.55],far:[.56,.55],unrelated:[.68,.68]},names=Object.keys(shades) as Array<keyof typeof shades>
  for(const [i,name] of names.entries())await sharp({create:{width:40+i,height:40,channels:3,background:'#888'}}).png().toFile(path.join(root,name+'.png'))
  const gemma:RetrievalQualification={...space,imageRecipe:'embeddinggemma2-rgb-1024-white-v1',textRecipe:'embeddinggemma2-search-query-v1'}
  const admission=createVisualAdmission({policy:{mode:'quiet',reserveFraction:.1},memory:()=>({free:16*1024**3,total:24*1024**3})})
  let slow=false,release=()=>{},baselineCalls=0
  const described:string[]=[]
  const runtime={currentSpace:()=>gemma,
    embedDocuments:async(texts:string[])=>{assert.ok(texts.length<=8);described.push(...texts)
      return{space:gemma,vectors:texts.map(text=>{const query=/far|unrelated/.test(text)?.70:.50,value=vector(0);value[0]=query;value[1]=.50;value[2]=Math.sqrt(1-query**2-.25);return value})}},
    // Each picture is recognised by its width and placed at chosen distances from the query and baseline axes.
    embedImages:async(images:Uint8Array[])=>({space:gemma,vectors:await Promise.all(images.map(async bytes=>{
      const [query,usual]=shades[names[(await sharp(bytes).metadata()).width!-40]],value=vector(0);value[0]=query;value[1]=usual;value[2]=Math.sqrt(1-query**2-usual**2);return value}))}),
    embedTexts:async(texts:string[])=>{assert.ok(texts.length<=8);if(texts.length>1){baselineCalls++;return{space:gemma,vectors:texts.map(()=>vector(1))}}if(slow)await new Promise<void>(resolve=>{release=resolve});return{space:gemma,vectors:texts.map(()=>vector(0))}}}
  const host=createActiveLibraryHost(createProductionActiveLibraryHostDependencies({selectLibraryDirectory:async()=>({kind:'selected',directory:library}),
    selectLocalFiles:async()=>({kind:'selected',files:names.map(name=>({filePath:path.join(root,name+'.png')}))})},{retrievalRuntime:()=>runtime,admission}))
  const scope=()=>({libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!})
  const search=(query:string,mode:'semantic'|'hybrid')=>host.searchSemanticPage({...scope(),query,mode,tagScope:'includes-pending',limit:10})
  try{
    const plan=await host.prepareCreate();if(plan.kind!=='planned')throw Error('fixture');await host.confirmCreate(plan.plan.receipt)
    const add=await host.prepareAddAssets();if(add.kind!=='planned')throw Error('fixture');await host.dispatchAddAssets(add.plan.receipt)
    await host.startRetrievalGeneration({...scope(),selection:'whole-library'})
    for(let i=0;i<300&&(await host.readRetrievalCoverage()).jobs[0]?.state!=='complete';i++)await new Promise(r=>setTimeout(r,10))
    assert.deepEqual((await search('意图','semantic')).matches.map(m=>m.asset.title),['near','close'])
    const both=(await search('unrelated','hybrid')).matches.map(m=>m.asset.title)
    assert.deepEqual([...both].sort(),['close','near','unrelated'],'a file name match stays even when the picture is not similar')
    slow=true
    const started=performance.now(),waiting=await search('far','hybrid')
    assert.ok(performance.now()-started<4000)
    assert.deepEqual(waiting.matches.map(m=>m.asset.title),['far'])
    assert.ok(waiting.retryAfterMs&&waiting.notice)
    const patient=host.searchSemanticPage({...scope(),query:'意图',mode:'hybrid',patient:true,tagScope:'includes-pending',limit:10})
    setTimeout(()=>{slow=false;release()},1800)
    assert.deepEqual((await patient).matches.map(m=>m.asset.title),['near','close'],'an agent waits for the encoder instead of being told nothing matches')
    assert.match((await search('意图','semantic')).matches[0].explanation!.evidence.at(-1)!.label,/cosine 0\.660/)
    assert.equal(baselineCalls,3,'the baseline words are encoded once and kept')
    const settled=await search('far','hybrid')
    assert.equal(settled.retryAfterMs,undefined);assert.equal(settled.matches.length,3)

    while(await host.refreshRetrievalWords(scope()));
    assert.deepEqual([...described].sort(),['close','far','near','unrelated'])
    const found=async(extra={})=>(await host.searchSemanticPage({...scope(),query:'意图',mode:'semantic',tagScope:'includes-pending',limit:10,...extra})).matches.map(m=>m.asset.title)
    assert.deepEqual(await found(),['near','far','unrelated','close'],'its own words bring in a picture that does not look like the query')
    assert.deepEqual(await found({fields:['ocr']}),['near','close'],'words from other fields do not count when one text source is chosen')
    assert.equal(await host.refreshRetrievalWords(scope()),false)
    assert.equal(described.length,4,'unchanged words are not encoded again')
    const far=(await host.listAssets()).find(a=>a.title==='far')!
    await host.updateAssetCaption(far.id,'新的描述')
    assert.deepEqual(await found(),['near','unrelated','close'],'words that were edited stop counting at once')
    while(await host.refreshRetrievalWords(scope()));
    assert.equal(described.at(-1),'far\n新的描述');assert.equal(described.length,5)
    assert.equal((await found())[1],'far')
  }finally{release();await host.close();await fs.rm(root,{recursive:true,force:true})}
})
