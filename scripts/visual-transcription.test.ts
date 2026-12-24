import {runAnalysis, type AnalysisPorts, type FieldRequest} from '../src/main/background-analysis/analysis-run'
import {createOcrController} from '../src/main/ocr/ocr-controller'
import {readWorkImagePositions} from '../src/main/work-mode/work-image-processing'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import {createActiveLibraryHost} from '../src/main/library-lifecycle'
import {createProductionActiveLibraryHostDependencies} from '../src/main/library-lifecycle/production-active-library-dependencies'
import {backupClosedLibrary,restoreLibraryArchive} from '../src/main/library-lifecycle/closed-library-backup'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import type {OcrCorrection,OcrCommit,OcrSnapshot} from '../src/shared/contracts/asset-ocr.contract'

async function setup(t:test.TestContext,format:'png'|'jpeg'|'webp'='png') {
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-transcription-')))
  const file=path.join(root,'Poster.'+format),library=path.join(root,'library'),backups=path.join(root,'backups')
  await fs.mkdir(backups)
  const sample=sharp({create:{width:480,height:360,channels:4,background:'#1784cc80'}})
  await sample.withMetadata({orientation:6}).toFormat(format).toFile(file)
  const selected={library}
  const hooks:{beforeCommit?:()=>void;afterCommit?:()=>void}={}
  const host=createActiveLibraryHost({...createProductionActiveLibraryHostDependencies({
    selectLibraryDirectory:async()=>({kind:'selected',directory:selected.library}),
    selectLocalFiles:async()=>({kind:'selected',files:[{filePath:file}]})
  },{admission:createVisualAdmission({memory:()=>({free:16*1024**3,total:24*1024**3})})}),tagIntentTestHooks:hooks})
  t.after(async()=>{await host.close().catch(()=>{});await fs.rm(root,{recursive:true,force:true})})
  const plan=await host.prepareCreate()
  if(plan.kind!=='planned')throw Error('CREATE')
  await host.confirmCreate(plan.plan.receipt)
  const intake=await host.prepareAddAssets()
  if(intake.kind!=='planned')throw Error('INTAKE')
  await host.dispatchAddAssets(intake.plan.receipt)
  const [asset]=await host.listAssets()
  const scope=()=>({libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!,assetId:asset.id})
  const read=()=>host.readOcr(scope())
  const match=async(query:string)=>{
    const {libraryIdentity,generation}=scope()
    return (await host.searchAssetPage({libraryIdentity,generation,query,tagScope:'confirmed-only',fields:['ocr'],limit:10})).total
  }
  await host.enableVisualAi()
  const seed=(id:string,ocrText:string,index:number)=>host.saveVisualAiEvidence({id,assetId:asset.id,assetRevision:asset.revision,
    previewGeneration:asset.thumbnailRef,inputSha256:'1'.repeat(64),inputScope:'controlled-preview-rgb',
    backendId:'synthetic',providerOrigin:'http://127.0.0.1',model:'read-fixture',purpose:'analyze',recipe:'visual-ai-v1',
    createdAt:new Date(1727000000000+index).toISOString(),output:{caption:'Geometric poster',prompt:'Print',tags:[],ocrText}})
  const edit=(snapshot:OcrSnapshot,text:string|null,allowUpgrade=false):OcrCorrection=>({...scope(),
    sessionToken:snapshot.sessionToken,expectedRevision:snapshot.revision,evidenceId:snapshot.evidence?.id??snapshot.visual!.id,
    expectedAssetRevision:snapshot.assetRevision,expectedSchemaVersion:snapshot.schemaVersion,allowUpgrade,text})
  const dedicated=(snapshot:OcrSnapshot):OcrCommit=>({...scope(),sessionToken:snapshot.sessionToken,
    expectedRevision:snapshot.revision,allowUpgrade:false,evidence:{id:'ocr:empty',assetId:asset.id,
      assetRevision:asset.revision,sourceRef:asset.thumbnailRef,inputSha256:'3'.repeat(64),createdAt:new Date().toISOString(),
      observation:{engine:'rapidocr-onnxruntime',version:'1.4.4',recipe:'rapidocr-preview-v1',width:360,height:480,threshold:.5,
        elapsedMs:2,modelSha256:{det:'a'.repeat(64),cls:'b'.repeat(64),rec:'c'.repeat(64)},blocks:[]}}})
  const version=async()=>(await host.readAssetContext([asset.id])).schemaVersion
  return {host,hooks,asset,read,match,seed,edit,dedicated,version,selected,library,backups}
}

test('an omitted legacy OCR field never erases a previous transcription or certifies an empty result',async t=>{
  const {host,read,match,seed,edit,version}=await setup(t)
  await seed('vision:none','',1)
  assert.equal((await read()).visual,undefined)
  await seed('vision:read','JUNE',2)
  const old=await read()
  assert.equal(old.visual?.id,'vision:read')
  assert.equal(old.evidence,null)
  assert.equal(await match('JUNE'),1)
  await seed('vision:later','JULV',3)
  await seed('vision:caption-only','',4)
  const latest=await read()
  assert.equal(latest.visual?.text,'JULV')
  assert.equal(latest.visual?.model,'read-fixture')
  assert.equal((await host.listAssets())[0].aiOcrText,'JULV')
  await assert.rejects(host.correctOcr(edit(old,'wrong',true)),/OCR_RESULT_CONFLICT/)
  await assert.rejects(host.correctOcr(edit(latest,'JULY')),/OCR_.*UPGRADE_REQUIRED/)
  await assert.rejects(host.correctOcr(edit(latest,'x'.repeat(16001),true)),/OCR_TEXT_INVALID/)
  assert.equal(await version(),2)
})

test('reviewed correction is atomic, visible to search and preserved across restore without inventing positions',async t=>{
  const {host,hooks,asset,read,match,seed,edit,version,selected,library,backups}=await setup(t)
  await seed('vision:poster','JULV',1)
  const initial=await read()
  assert.equal(initial.visual?.text,'JULV')
  assert.equal(await match('JULV'),1)
  const save=edit(initial,'JULY 七月版',true)
  hooks.beforeCommit=()=>{throw Error('simulated storage failure')}
  await assert.rejects(host.correctOcr(save))
  delete hooks.beforeCommit
  assert.equal(await version(),2)
  assert.equal((await read()).editedText,null)
  assert.equal(await match('JULY'),0)
  const updated=await host.correctOcr(save)
  assert.equal(updated.visual?.id,'vision:poster')
  assert.equal(updated.editedText,'JULY 七月版')
  assert.equal(updated.evidence,null)
  assert.equal(await version(),20)
  assert.equal(await match('七月版'),1)
  assert.equal(await match('JULV'),0)
  assert.equal((await host.listAssets())[0].ocr,undefined)
  await assert.rejects(host.correctOcr(save),/OCR_RESULT_CONFLICT/)
  const trash=await host.prepareTrash({designAssetIdentity:asset.id,expectedRevision:asset.revision})
  const archived=await host.dispatchTrash({kind:'confirm-plan',planReceipt:trash.plan.receipt})
  await assert.rejects(read(),/OCR_ASSET_UNAVAILABLE/)
  await host.dispatchTrash({kind:'restore-design-asset',designAssetIdentity:asset.id,expectedRevision:archived.revision})
  assert.equal((await read()).editedText,'JULY 七月版')
  await assert.rejects(host.correctOcr(edit(updated,'outdated change')),/OCR_SOURCE_CHANGED/)
  await host.close()
  const db=new Database(path.join(library,'.dam','library.sqlite'),{readonly:true})
  try {
    assert.deepEqual(db.pragma('foreign_key_check'),[])
    assert.equal(db.prepare('SELECT count(*) FROM asset_ocr_evidence').pluck().get(),0)
  }finally{db.close()}
  const copy=await backupClosedLibrary(library,backups)
  const restored=await restoreLibraryArchive(path.join(backups,copy.directoryName),backups)
  selected.library=path.join(backups,restored.directoryName)
  await host.open()
  assert.equal(await match('JULY'),1)
  const recovered=await read()
  assert.equal(recovered.editedText,'JULY 七月版')
  assert.equal(recovered.visual?.text,'JULV')
  await assert.rejects(host.correctOcr(edit(updated,'stale')),/OCR_SCOPE_EXPIRED/)
  const blank=await host.correctOcr(edit(recovered,''))
  assert.equal((await host.listAssets())[0].aiOcrText,'')
  assert.equal(await match('JULY'),0)
  assert.equal(await match('JULV'),0)
  const reverted=await host.correctOcr(edit(blank,null))
  assert.equal(reverted.editedText,null)
  assert.equal(await match('JULV'),1)
})

test('the first full dedicated read carries the manual decision and undo exposes a valid empty observation',async t=>{
  const {host,read,seed,edit,dedicated,match}=await setup(t)
  await seed('vision:poster','JULV',1)
  const initial=await read()
  assert.ok(initial.visual)
  const updated=await host.correctOcr(edit(initial,'JULY',true))
  await assert.rejects(host.commitOcr(dedicated(initial)),/OCR_RESULT_CONFLICT/)
  const withBoxes=await host.commitOcr(dedicated(updated))
  assert.equal(withBoxes.editedText,'JULY')
  assert.equal(withBoxes.evidence?.id,'ocr:empty')
  assert.equal(await match('JULY'),1)
  await assert.rejects(host.correctOcr(edit(updated,'old')),/OCR_RESULT_CONFLICT/)
  const reset=await host.correctOcr(edit(withBoxes,null))
  assert.equal(reset.editedText,null)
  assert.equal((await host.listAssets())[0].aiOcrText,'')
  assert.equal(await match('JULV'),0)
})

for(const format of ['jpeg','webp','png'] as const) test('mask positions match the real OCR input after normalization of '+format,async t=>{
  const {host,asset,read,edit,dedicated}=await setup(t,format)
  const scope={libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!,assetId:asset.id,setId:'set:current'}
  const template=dedicated(await read()).evidence.observation
  const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex')
  let received=''
  const controller=createOcrController({host,changed:()=>{},runtime:{configure:async()=>{},current:async()=>({
    label:'Controlled OCR',fingerprint:'fixture',
    run:async bytes=>{
      received=sha(bytes)
      const image=await sharp(bytes).metadata()
      assert.equal(image.format,'png')
      assert.equal(image.hasAlpha,false)
      return {...template,width:image.width!,height:image.height!,blocks:[{text:'JULY',confidence:.9,
        polygon:[[.1,.2],[.6,.2],[.6,.3],[.1,.3]]}]}
    }
  })}})
  const plan=await controller.prepare({libraryIdentity:scope.libraryIdentity,generation:scope.generation,assetIds:[asset.id]})
  await controller.run(plan.receipt)
  for(let i=0;i<100&&(await controller.status()).job?.state==='running';i++)await new Promise(r=>setTimeout(r,10))
  assert.equal((await controller.status()).job?.state,'completed')
  const before=await read()
  assert.equal(before.evidence?.inputSha256,received)
  assert.notEqual(received,sha(await host.readPreview(asset.id)))
  const pos=await readWorkImagePositions(host,scope,asset,asset.width!,asset.height!)
  assert.equal(pos?.blocks[0]?.text,'JULY')
  assert.ok(pos!.blocks[0].rect.x<.1&&pos!.blocks[0].rect.y<.2)
  assert.equal(await readWorkImagePositions({readOcr:host.readOcr,readPreview:async()=>
    sharp({create:{width:asset.width!,height:asset.height!,channels:3,background:'#111'}}).png().toBuffer()
  },scope,asset,asset.width!,asset.height!),undefined)
  await host.correctOcr(edit(before,'Changed text'))
  assert.equal(await readWorkImagePositions(host,scope,asset,asset.width!,asset.height!),undefined)
})

test('a local reread uses one current managed original and leaves the v2 library and its search text untouched',async t=>{
  const {host,seed,read,match,version,asset,dedicated}=await setup(t)
  await seed('vision:review','WHOLE',1)
  const baseline=await read(),sample=dedicated(baseline).evidence.observation
  const c=createOcrController({host,changed:()=>{throw Error('must not signal a write')},runtime:{configure:async()=>{},
    current:async()=>({fingerprint:'reread',label:'Fixture',run:async bytes=>{
      const input=await sharp(bytes).metadata()
      assert.equal(input.width,360);assert.equal(input.height,240)
      return {...sample,height:240,blocks:[{text:'FOOTER',confidence:.93,polygon:[[.2,.2],[.5,.2],[.5,.3],[.2,.3]]}]}
    }})}})
  const plan=await c.prepare({libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!,
    assetIds:[asset.id],region:{left:0,top:50,width:100,height:50}})
  assert.equal(plan.requiresUpgrade,false)
  const job=await c.run(plan.receipt)
  assert.equal(job.supplement?.text,'FOOTER',JSON.stringify(job))
  assert.equal(await version(),2)
  assert.deepEqual(await read(),baseline)
  assert.equal(await match('WHOLE'),1)
  assert.equal(await match('FOOTER'),0)
})

test('a lost v20 acknowledgement still retires pre-v16 local fields and announces only the scope',async t=>{
  const {host,read,seed,edit,hooks,match,version}=await setup(t)
  await seed('vision:once','JULV',1)
  const input=edit(await read(),'JULY',true)
  const events:unknown[]=[],retired:string[]=[]
  const c=createOcrController({host,runtime:{configure:async()=>{},current:async()=>null},changed:s=>{events.push(s)},
    onRetired:async identity=>{retired.push(identity)}})
  hooks.afterCommit=()=>{throw Error('lost confirmation')}
  await assert.rejects(c.correct(input),/ACK_UNCERTAIN/)
  delete hooks.afterCommit
  assert.equal(await version(),20)
  assert.equal((await read()).editedText,'JULY')
  assert.equal(await match('JULY'),1)
  assert.deepEqual(retired,[input.libraryIdentity])
  assert.deepEqual(events,[{libraryIdentity:input.libraryIdentity,generation:input.generation,assetId:input.assetId}])
  await assert.rejects(c.correct(input),/OCR_RESULT_CONFLICT/)
  assert.equal(retired.length,1)
  assert.equal((await read()).revision,1)
})

test('a controlled joint answer interrupted after the tag commit resumes from Host receipts and manual text',async t=>{
  const {host,asset,seed,read,edit,match}=await setup(t,'png')
  await seed('prior-reading','JULV',1)
  const auth=()=>({libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!,assetId:asset.id})
  const before=await read()
  await host.enableBasicAnalysis({...auth(),sessionToken:before.sessionToken,expectedSchemaVersion:before.schemaVersion!,allowUpgrade:true})
  const {asset:original,sessionToken}=await host.readTagIntentContext(auth())
  const modelSha256=createHash('sha256').update('controlled-field-test').digest('hex')
  const source={assetRevision:original.revision,previewGeneration:original.previewGeneration}
  const actualPreview=await host.readVisualPreview({...auth(),...source,sessionToken})
  const digest=createHash('sha256').update(actualPreview).digest('hex')
  const backend={backendId:'fixture',model:'fixture-only'}
  const nextCaption=(token:string)=>({...auth(),...source,...backend,requestId:'field-caption',sessionToken:token,
    capability:'caption' as const,recipe:'caption-v1',location:'local' as const,bindingSha256:modelSha256})
  await host.saveTagIntent({...auth(),...source,...backend,sessionToken,expectedSchemaVersion:14,allowUpgrade:false,
    requestId:'field-tags',backendBindingSha256:modelSha256,recipeId:'independent-tags-v1',recipeVersion:'1'})
  await host.beginBasicRequest(nextCaption(sessionToken))
  const sent:string[][]=[]
  const execute=async(interrupt:boolean)=>{
    const stop=new AbortController()
    const {sessionToken:token}=await host.readVisualSession(auth())
    const input={...auth(),...source,sessionToken:token,inputSha256:digest,view:'complete',coverage:'whole' as const,preprocessing:'controlled-preview',
      modelSha256,authorization:'explicit-fixture',recipe:'fixture-only'}
    const requests:FieldRequest[]=(['tags','caption','text'] as const).map(field=>({
      input,id:'field-'+field,signal:stop.signal,field
    }))
    const ports:AnalysisPorts={
      async inspect(r){
        const latest=await host.readTagIntentContext(auth())
        if(latest.sessionToken!==token||latest.asset.revision!==input.assetRevision||
          latest.asset.previewGeneration!==input.previewGeneration)return 'stale'
        if(r.field==='text')return (await read()).editedText===null?'needed':'human'
        if(r.field==='tags')return (await host.readTagEffectReceipt({...auth(),sessionToken:token,requestId:r.id})).receipt?'stored':'needed'
        const item=(await host.readBasicAttempts(auth())).items.find(entry=>entry.requestId===r.id)
        if(!item||!item.sourceMatches)return 'unknown'
        return item.hasReceipt?'stored':item.attemptId===null?'needed':'unknown'
      },
      async read(src){return host.readVisualPreview(src)},
      async invoke(q){
        sent.push([...q.fields])
        const reply={tags:['几何'],caption:'蓝色图形',text:{state:'read',text:'JUN'}}
        const content=JSON.stringify(Object.fromEntries(q.fields.map(f=>[f,reply[f as keyof typeof reply]])))
        return {choices:[{finish_reason:'stop',message:{content}}]}
      },
      async commit(r,value,callId,signal){
        assert.ok(callId)
        if(value.field==='tags'){
          const scope={...auth(),sessionToken:token,requestId:r.id}
          const {attemptToken}=await host.claimTagExecution({...scope,origin:'tags-only',inputSha256:digest})
          await host.markTagExecutionSent({...scope,attemptToken})
          await host.commitTagExecution({...scope,attemptToken,tags:value.value},signal)
          if(interrupt)stop.abort()
          return 'stored'
        }
        if(value.field==='caption'){
          const claim=await host.claimBasicAnalysis({...nextCaption(token),inputSha256:digest})
          await host.markBasicAnalysisSent(claim)
          await host.commitCaption(claim,value.value,signal)
          return 'stored'
        }
        assert.fail('No other field is eligible to write')
      }
    }
    return runAnalysis(requests,ports,{combined:true,retryMissing:true,signal:stop.signal})
  }
  const first=await execute(true)
  assert.equal(first.calls.length,1)
  assert.deepEqual(first.results.map(r=>r.status),['stored','cancelled','cancelled'])
  assert.deepEqual((await host.readTagExecution(auth())).current?.tags,['几何'])
  assert.equal((await host.readCaptions(auth())).length,0)
  await host.correctOcr(edit(await read(),'JULY',true))
  await host.close()
  await host.reopen()
  assert.notEqual((await read()).sessionToken,sessionToken)
  const recovered=await execute(false)
  assert.equal(recovered.calls.length,1)
  assert.deepEqual(recovered.results.map(r=>r.status),['stored','stored','human'])
  assert.deepEqual(sent,[['tags','caption','text'],['caption']])
  await host.close()
  await host.reopen()
  assert.equal((await execute(false)).calls.length,0)
  assert.equal((await host.readTagExecution(auth())).jobs.length,1)
  assert.deepEqual((await host.readCaptions(auth())).map(c=>c.caption),['蓝色图形'])
  assert.equal((await read()).editedText,'JULY')
  assert.equal(await match('JULY'),1)
  assert.equal(await match('JUN'),0)
})
