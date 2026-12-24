import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {createHash,randomUUID} from 'node:crypto'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import {createActiveLibraryHost} from '../src/main/library-lifecycle'
import {createProductionActiveLibraryHostDependencies} from '../src/main/library-lifecycle/production-active-library-dependencies'
import {backupClosedLibrary,restoreLibraryArchive} from '../src/main/library-lifecycle/closed-library-backup'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import {tracePixels} from '../src/main/image-tools/trace-pixels'

const hash=(data:string|Uint8Array)=>createHash('sha256').update(data).digest('hex')
const options={colors:4,detail:'balanced' as const,denoise:false}
const pixels=Buffer.alloc(32*36*4,255)
pixels.fill(0,128,512)
const document=tracePixels({width:32,height:36,data:pixels},options)

async function setup(t: test.TestContext) {
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-vector-library-')))
  const library=path.join(root,'Library'),backups=path.join(root,'Backup')
  const file=path.join(root,'Ink.png')
  await fs.mkdir(backups)
  await sharp(pixels,{raw:{width:32,height:36,channels:4}}).png().toFile(file)
  const selected={library,file}
  const hooks:{afterDdl?:()=>void;beforeCommit?:()=>void;afterCommit?:()=>void}={}
  const host=createActiveLibraryHost({...createProductionActiveLibraryHostDependencies({
    selectLibraryDirectory:async()=>({kind:'selected',directory:selected.library}),
    selectLocalFiles:async()=>({kind:'selected',files:[{filePath:selected.file}]})
  },{admission:createVisualAdmission({memory:()=>({free:16*1024**3,total:24*1024**3})})}),tagIntentTestHooks:hooks})
  t.after(async()=>{
    await host.close().catch(()=>{})
    await fs.rm(root,{recursive:true,force:true})
  })
  const create=await host.prepareCreate()
  if(create.kind!=='planned')throw Error('CREATE')
  await host.confirmCreate(create.plan.receipt)
  const copy=await host.prepareAddAssets()
  if(copy.kind!=='planned')throw Error('ADD')
  await host.dispatchAddAssets(copy.plan.receipt)
  const [source]=await host.listAssets()
  const scope={libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!}
  const context=await host.readVectorStatus(scope)
  const original=await host.readManagedOriginal(source.id,source.revision,source.thumbnailRef)
  const request={...scope,source:'original' as const,assetId:source.id,sourceRevision:source.revision,
    requestId:randomUUID(),options,document,fileName:'Ink-描摹.svg',previewGeneration:source.thumbnailRef,
    sourceHash:hash(original.bytes),sourceIdentity:original.identity,
    sessionToken:context.sessionToken,expectedSchemaVersion:context.schemaVersion,allowUpgrade:true}
  const database=()=>new Database(path.join(selected.library,'.dam','library.sqlite'))
  return {host,root,file,library,selected,scope,source,request,backups,database,hooks}
}

test('explicit v19 save of a checked trace, safe previews, independent restore and unchanged source',async t=>{
  const {host,root,library,file,selected,scope,source,request,backups,database}=await setup(t)
  assert.equal(request.expectedSchemaVersion,1)
  const cancel=new AbortController()
  cancel.abort()
  await assert.rejects(host.saveVector(request,cancel.signal))
  for(const invalid of [{allowUpgrade:false},{sourceHash:'9'.repeat(64)},{sourceIdentity:'changed'},
    {sessionToken:'gone'},{expectedSchemaVersion:2},{sourceRevision:'wrong'},{previewGeneration:'gone'},
    {document:document.replace('<path','<script/><path')},{fileName:'../out.svg'},{fileName:'x.png'},
    {options:{...options,colors:200}}]) await assert.rejects(host.saveVector({...request,...invalid}))
  assert.equal((await host.readVectorStatus(scope)).schemaVersion,1)
  assert.equal((await host.listAssets()).length,1)
  assert.equal((await host.listIntakeRecovery()).items.length,0)
  const saved=await host.saveVector(request)
  assert.notEqual(saved.assetId,source.id)
  assert.deepEqual(await host.saveVector(request),saved)
  await assert.rejects(host.saveVector({...request,document:document.replace('#ffffff','#202020')}))
  await assert.rejects(host.saveVector({...request,options:{...options,colors:8}}))
  const status=await host.readVectorStatus(scope,request.requestId)
  assert.equal(status.schemaVersion,19)
  assert.equal(status.outcome,'saved')
  assert.equal(status.assetId,saved.assetId)
  assert.equal(status.digest,hash(document))
  const verify=async()=>{
    const items=await host.listAssets()
    assert.equal(items.length,2)
    const trace=items.find(a=>a.id===saved.assetId)!
    assert.equal(trace.fileType,'svg')
    assert.equal(trace.fileName,request.fileName)
    assert.equal(trace.title,'Ink-描摹')
    assert.equal(trace.aiCaption,'')
    assert.deepEqual([trace.width,trace.height],[32,36])
    const context={...scope,assetId:trace.id,revision:trace.revision}
    const view=await host.readStoredVector(context)
    assert.equal(Buffer.from(view.bytes).toString(),document)
    assert.equal(view.fileName,request.fileName)
    assert.equal(view.info.sourceAssetId,source.id)
    assert.equal(view.info.sourceRevision,source.revision)
    assert.equal(view.info.sourceHash,request.sourceHash)
    assert.equal(view.info.digest,hash(document))
    assert.deepEqual(view.info.options,options)
    assert.equal(view.info.source,'original')
    const preview=await host.readPreview(trace.id)
    assert.equal((await sharp(preview).metadata()).format,'png')
    assert.deepEqual(await sharp(preview).raw().toBuffer(),await sharp(Buffer.from(document)).raw().toBuffer())
    const folder=path.join(selected.library,'.dam','required-previews')
    const name=trace.thumbnailRef.slice('preview:'.length).replace(/[^A-Za-z0-9._-]/gu,'-')+'.png'
    const held=path.join(folder,name)
    await fs.writeFile(held,await sharp({create:{width:32,height:36,channels:3,background:'red'}}).png().toBuffer())
    await assert.rejects(host.readPreview(trace.id),'A different valid PNG is not the checked preview')
    await fs.writeFile(held,preview)
    const focus=await host.readFocusMedia(context)
    assert.equal(focus.type,'image/png')
    assert.equal((await sharp(focus.bytes).metadata()).format,'png')
    assert.deepEqual((await host.searchAssets(['描摹'])).map(a=>a.id),[trace.id])
    assert.equal((await host.searchAssetPage({...scope,query:'描摹',mediaType:'image',limit:80,tagScope:'confirmed-only'})).total,1)
    assert.equal(hash(await fs.readFile(file)),request.sourceHash)
    const preserved=await host.readManagedOriginal(source.id,source.revision,source.thumbnailRef)
    assert.equal(hash(preserved.bytes),request.sourceHash)
    return context
  }
  const initial=await verify()
  const db=database()
  try {
    assert.equal(db.pragma('user_version',{simple:true}),19)
    assert.deepEqual(db.pragma('foreign_key_check'),[])
    assert.equal((db.prepare("SELECT count(*) FROM image_variant_intents WHERE state='completed'").pluck().get()),1)
  } finally {db.close()}
  for(const value of [document,document.replace('<path','<image/><path')]){
    selected.file=path.join(root,'outside.svg')
    await fs.writeFile(selected.file,value)
    const plan=await host.prepareAddAssets()
    if(plan.kind!=='planned')throw Error('ADD_OUTSIDE')
    assert.equal(plan.plan.confirmable,false,'No arbitrary SVG input even if it resembles a trace')
  }
  const plan=await host.prepareTrash({designAssetIdentity:saved.assetId,expectedRevision:initial.revision})
  const trash=await host.dispatchTrash({kind:'confirm-plan',planReceipt:plan.plan.receipt})
  await assert.rejects(host.readStoredVector(initial))
  await assert.rejects(host.saveVector(request))
  await host.dispatchTrash({kind:'restore-design-asset',designAssetIdentity:saved.assetId,expectedRevision:trash.revision})
  await assert.rejects(host.readStoredVector(initial))
  await verify()
  await host.close()
  await host.open()
  await assert.rejects(host.saveVector(request))
  await verify()
  await host.close()
  const copy=await backupClosedLibrary(library,backups)
  const restored=await restoreLibraryArchive(path.join(backups,copy.directoryName),backups)
  selected.library=path.join(backups,restored.directoryName)
  await host.open()
  await verify()
})

test('low space, failure during copy, recovery after reopening, and refusal of a replaced source file',async t=>{
  const {host,scope,request,library}=await setup(t)
  const open=fs.open
  let interrupted=false
  const mocked=t.mock.method(fs,'open',async(name:string,flags:string,mode?:number)=>{
    if (String(name).endsWith('.svg') && String(name).includes('intake-staging') && flags==='wx'){
      interrupted=true
      throw Object.assign(Error('no space'),{code:'ENOSPC'})
    }
    return open(name,flags,mode)
  })
  await assert.rejects(host.saveVector(request))
  mocked.mock.restore()
  assert.equal(interrupted,true)
  assert.equal((await host.listAssets()).length,1)
  assert.equal((await host.readVectorStatus(scope,request.requestId)).outcome,'absent')
  const write=fs.writeFile
  const fail=t.mock.method(fs,'writeFile',async(name:string,bytes:Buffer,options?:object)=>{
    if(String(name).includes('required-previews'))throw Object.assign(Error('no space'),{code:'ENOSPC'})
    return write(name,bytes,options)
  })
  await assert.rejects(host.saveVector(request))
  fail.mock.restore()
  assert.equal((await host.listAssets()).length,1)
  assert.equal((await host.readVectorStatus(scope,request.requestId)).outcome,'pending')
  await host.close()
  await host.open()
  const pending=await host.listIntakeRecovery()
  assert.equal(pending.items.length,1)
  assert.equal(pending.items[0].fileName,request.fileName)
  const plan=await host.prepareIntakeRecovery({id:pending.items[0].id})
  if(plan.kind!=='variant') throw Error('VARIANT')
  const result=await host.runIntakeRecovery(plan.receipt)
  assert.equal((await host.listIntakeRecovery()).items.length,0)
  const trace=(await host.listAssets()).find(a=>a.id===result.assetId)!
  const input={...scope,assetId:trace.id,revision:trace.revision}
  assert.equal(hash((await host.readStoredVector(input)).bytes),hash(document))
  const dir=path.join(library,'Originals','bucket-0001')
  const svg=(await fs.readdir(dir)).find(n=>n.endsWith('.svg'))!
  await fs.writeFile(path.join(dir,svg),document.replace('#ffffff','#444444'))
  await assert.rejects(host.readStoredVector(input))
  await assert.rejects(host.readVectorStatus(scope,request.requestId))
})

test('backup refuses to certify a replaced vector preview or missing proof of origin',async t=>{
  const {host,request,library,backups,database}=await setup(t)
  const saved=await host.saveVector(request)
  const row=(await host.listAssets()).find(item=>item.id===saved.assetId)!
  await host.close()
  const file=path.join(library,'.dam','required-previews',row.thumbnailRef.slice(8).replace(/[^A-Za-z0-9._-]/gu,'-')+'.png')
  const image=await fs.readFile(file)
  await fs.writeFile(file,await sharp({create:{width:32,height:36,channels:4,background:'green'}}).png().toBuffer())
  await assert.rejects(backupClosedLibrary(library,backups),'Mismatched checked PNG must not yield a verified backup')
  assert.deepEqual(await fs.readdir(backups),[])
  await fs.writeFile(file,image)
  const db=database()
  try {db.prepare("UPDATE assets SET image_metadata_json=NULL WHERE id=?").run(saved.assetId)}
  finally {db.close()}
  await assert.rejects(backupClosedLibrary(library,backups),'Do not certify a vector with missing provenance')
  assert.deepEqual(await fs.readdir(backups),[])
})

test('v18 rollback and retry retain work sets, saved search, checked usage and source bytes',async t=>{
  const {host,request,scope,source,hooks,library}=await setup(t)
  const target={...scope,assetId:source.id,assetRevision:source.revision}
  const old=await host.readAssetUsage(target)
  const entry={author:'Studio',source:'Ink',terms:'Test',version:'One',basis:'Test approval',expiresOn:'2028-01-01',checked:true}
  await host.saveAssetUsage({...target,sourceGeneration:old.sourceGeneration,entry,expectedRevision:0,sessionToken:old.sessionToken,
    requestId:'request:usage-vector',allowUpgrade:true})
  const device='device:test'
  const catalog=await host.readWorkSets(scope,device)
  const value={name:'References',columns:2,assetIds:[source.id]}
  await host.writeWorkSet({...scope,sessionToken:catalog.sessionToken,allowUpgrade:false,command:{kind:'create',value}},device)
  const smart=await host.readSmartFilters(scope)
  const criteria={query:'Ink',mode:'lexical',sort:'oldest',tagScope:'confirmed-only',mediaType:'image'} as const
  await host.writeSmartFilter({...scope,sessionToken:smart.sessionToken,allowUpgrade:false,requestId:'request:ink-logos',
    command:{kind:'create',name:'Ink logos',criteria}})
  const verify=async(version:number)=>{
    const usage=await host.readAssetUsage(target)
    assert.equal(usage.schemaVersion,version)
    assert.deepEqual(usage.entry,entry)
    assert.deepEqual((await host.readWorkSets(scope,device)).sets[0].assetIds,[source.id])
    assert.equal((await host.readSmartFilters(scope)).filters[0].criteria?.query,'Ink')
    assert.equal(hash((await host.readManagedOriginal(source.id,source.revision,source.thumbnailRef)).bytes),request.sourceHash)
  }
  const input={...request,expectedSchemaVersion:18}
  await verify(18)
  for(const point of ['afterDdl','beforeCommit'] as const) {
    hooks[point]=()=>{throw Error('STOP_UPGRADE')}
    await assert.rejects(host.saveVector(input),/STOP_UPGRADE/)
    delete hooks[point]
    await verify(18)
    assert.equal((await host.readVectorStatus(scope,input.requestId)).outcome,'absent')
  }
  hooks.afterCommit=()=>{throw Error('LOST_UPGRADE_REPLY')}
  await assert.rejects(host.saveVector(input),/ACK_UNCERTAIN/)
  delete hooks.afterCommit
  await verify(19)
  assert.equal((await host.readVectorStatus(scope,input.requestId)).outcome,'absent')
  const stored=await host.saveVector(input)
  await verify(19)
  assert.equal((await host.readVectorStatus(scope,input.requestId)).assetId,stored.assetId)
  const preview=await host.readPreview(source.id)
  const independent=await host.saveVector({...input,expectedSchemaVersion:19,allowUpgrade:false,requestId:randomUUID(),
    source:'preview',sourceIdentity:undefined,sourceHash:hash(preview)})
  assert.notEqual(independent.assetId,stored.assetId)
  const rows=(await host.listAssets()).filter(item=>item.fileName===input.fileName)
  assert.equal(rows.length,2)
  const row=rows.find(item=>item.id===independent.assetId)!
  const read=await host.readStoredVector({...scope,assetId:row.id,revision:row.revision})
  assert.equal(read.info.source,'preview')
  assert.equal(read.info.sourceHash,hash(preview))
  assert.equal((await fs.readdir(path.join(library,'Originals','bucket-0001'))).length,3)
  await host.close()
  await host.open()
  await verify(19)
})

test('partial ENOSPC does not leave orphan SVG staging or an invented receipt',async t=>{
  const {host,request,scope,library}=await setup(t)
  const open=fs.open
  let partial=false
  const intercept=t.mock.method(fs,'open',async(name:string,flags:string,mode?:number)=>{
    const handle=await open(name,flags,mode)
    if (String(name).endsWith('.svg') && String(name).includes('intake-staging') && flags==='wx') {
      t.mock.method(handle,'writeFile',async(bytes:Buffer)=>{
        await handle.write(bytes.subarray(0,17))
        partial=true
        throw Object.assign(Error('no space'),{code:'ENOSPC'})
      })
    }
    return handle
  })
  await assert.rejects(host.saveVector(request))
  intercept.mock.restore()
  assert.equal(partial,true)
  assert.deepEqual(await fs.readdir(path.join(library,'.dam','intake-staging')),[])
  assert.equal((await host.readVectorStatus(scope,request.requestId)).outcome,'absent')
  assert.equal((await host.listAssets()).length,1)
  const done=await host.saveVector(request)
  assert.equal((await host.readVectorStatus(scope,request.requestId)).assetId,done.assetId)
})

test('a visual correction can upgrade first and SVG intake continues at v20 without another schema change',async t=>{
  const {host,scope,source,request}=await setup(t)
  await host.enableVisualAi()
  const evidenceId='vision:mark'
  await host.saveVisualAiEvidence({id:evidenceId,assetId:source.id,assetRevision:source.revision,
    previewGeneration:source.thumbnailRef,inputSha256:'1'.repeat(64),inputScope:'controlled-preview-rgb',
    backendId:'synthetic',providerOrigin:'http://127.0.0.1',model:'read-fixture',purpose:'analyze',recipe:'visual-ai-v1',
    createdAt:new Date().toISOString(),output:{caption:'Logo',prompt:'Print',tags:[],ocrText:'INK'}})
  const read=()=>host.readOcr({...scope,assetId:source.id})
  const baseline=await read()
  await host.correctOcr({...scope,assetId:source.id,expectedAssetRevision:source.revision,expectedRevision:baseline.revision,
    expectedSchemaVersion:baseline.schemaVersion,sessionToken:baseline.sessionToken,allowUpgrade:true,evidenceId,text:'INK 07'})
  const before=await host.readVectorStatus(scope)
  assert.equal(before.schemaVersion,20)
  const saved=await host.saveVector({...request,expectedSchemaVersion:20,sessionToken:before.sessionToken,allowUpgrade:false})
  const status=await host.readVectorStatus(scope,request.requestId)
  assert.equal(status.schemaVersion,20)
  assert.equal(status.assetId,saved.assetId)
  assert.equal(status.outcome,'saved')
  assert.equal((await read()).editedText,'INK 07')
  assert.equal((await host.listAssets()).length,2)
})
