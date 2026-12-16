import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import {createActiveLibraryCommands} from '../src/main/local-host/active-library-commands'
import {createActiveLibraryHost} from '../src/main/library-lifecycle'
import {createProductionActiveLibraryHostDependencies} from '../src/main/library-lifecycle/production-active-library-dependencies'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import {backupClosedLibrary,restoreLibraryArchive} from '../src/main/library-lifecycle/closed-library-backup'
import {CREATIVE_READ,CREATIVE_SAVE,type CreativeApproval,type CreativeSave} from '../src/shared/contracts/creative-notes.contract'

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-creative-')))
const library=path.join(root,'Library'),backups=path.join(root,'Backup')
let selected=library,source=''
const admission=createVisualAdmission({memory:()=>({free:16*1024**3,total:24*1024**3})})
let duringUpgrade: Promise<PromiseSettledResult<number>[]> | undefined
const host=createActiveLibraryHost({...createProductionActiveLibraryHostDependencies({
  selectLibraryDirectory:async()=>({kind:'selected',directory:selected}),
  selectLocalFiles:async()=>({kind:'selected',files:[{filePath:source}]})
},{admission}),tagIntentTestHooks:{afterDdl(){
  duringUpgrade=Promise.allSettled([host.readRetrievalCoverage().then(value=>value.total)])
}}})
try{
 await fs.mkdir(backups)
 const create=await host.prepareCreate()
 if(create.kind!=='planned')throw Error()
 await host.confirmCreate(create.plan.receipt)
 for(const color of ['red','blue']){
  source=path.join(root,color+'.png')
  await sharp({create:{width:40,height:36,channels:3,background:color}}).png().toFile(source)
  const plan=await host.prepareAddAssets()
  if(plan.kind!=='planned')throw Error()
  await host.dispatchAddAssets(plan.plan.receipt)
 }
 const assets=await host.listAssets(),active=host.inspect()
 const a=assets.find(x=>x.fileName==='blue.png')!,b=assets.find(x=>x.id!==a.id)!
 const scope={libraryIdentity:active.identity!,generation:active.generation!}
 const target={...scope,assetId:a.id,assetRevision:a.revision,field:'prompt' as const}
 const view=await host.readCreativeNote(target)
 assert.equal(view.schemaVersion,1)
 assert.equal(view.entry,null)
 const origin={index:2,engine:'Splash' as const,quant:'UD-IQ3_XXS' as const,fingerprint:'a'.repeat(64),controlled:true}
 const save:CreativeSave={...target,mode:'review',ticket:'ticket:session',sessionToken:view.sessionToken,
   requestId:'request:creative:1',expectedRevision:0,expectedSchemaVersion:1,sourceGeneration:view.sourceGeneration,allowUpgrade:true,text:'夜光海报密语 zephyrcreative'}
 let valid=true
 const proof:CreativeApproval={target,ticket:'ticket:session',origin,suggestedText:'海报初稿',current:()=>valid,
   sources:[b,a].map(row=>({assetId:row.id,revision:row.revision,preview:row.thumbnailRef!}))}
 const command=(input:CreativeSave)=>host.saveCreativeNote(input,proof)
 const deny=createActiveLibraryCommands({host})
 assert.equal((await deny.invoke(CREATIVE_SAVE,save)).success,false)
 await assert.rejects(command({...save,allowUpgrade:false}),/升级/)
 await assert.rejects(command({...save,expectedSchemaVersion:20}),/变化/)
 await assert.rejects(command({...save,sessionToken:'wrong'}),/切换|会话/)
 await assert.rejects(command({...save,sourceGeneration:'sha256:'+'d'.repeat(64)}),/版本|变化/)
 await assert.rejects(command({...save,field:'idea'}))
 await assert.rejects(host.saveCreativeNote({...save,mode:'revise',ticket:undefined} as any))
 await assert.rejects(host.saveCreativeNote(save,{...proof,sources:[{...proof.sources[0],revision:'changed'},proof.sources[1]]}))
 valid=false
 await assert.rejects(command(save))
 valid=true
 const original=await fs.readFile(source)
 const files=await fs.readdir(path.join(library,'Originals'),{recursive:true,withFileTypes:true})
 const file=files.find(x=>x.isFile()&&x.name.startsWith(view.sourceGeneration.slice(7)))
 const choices=files.filter(x=>x.isFile()).map(x=>path.join(x.parentPath,x.name))
 const match=await Promise.all(choices.map(async x=>(await fs.readFile(x)).equals(original)))
 const owned=file?path.join(file.parentPath,file.name):choices[match.indexOf(true)]
 assert.deepEqual(await fs.readFile(owned),original)
 const replacement=Buffer.from(original);replacement[35]^=1
 await fs.writeFile(owned,replacement)
 try{await assert.rejects(command(save),/原件|版本|核对/)}finally{await fs.writeFile(owned,original)}
 assert.equal((await host.readCreativeNote(target)).schemaVersion,1)
 let retired=0
 const commands=createActiveLibraryCommands({host,authorizeCreative:async()=>proof,onWorkSetFieldsRetired:async()=>{
   if(++retired===1)throw Error('interruption after commit')
 }})
 assert.equal((await commands.invoke(CREATIVE_SAVE,save)).code,'LIBRARY_OPERATION_FAILED')
 assert.deepEqual(await duringUpgrade,[{status:'fulfilled',value:2}],'A coverage poll must see both originals after the upgrade settles')
 const readback=await commands.invoke(CREATIVE_READ,{...target,requestId:save.requestId})
 assert.equal(readback.success,true)
 assert.equal(retired,2)
 const saved=readback.value
 assert.equal(saved.schemaVersion,21)
 assert.deepEqual(saved.receipt,{requestId:save.requestId,revision:1})
 assert.deepEqual(saved.entry,{text:save.text,origin,edited:true})
 assert.doesNotMatch(JSON.stringify(saved),/ticket:session|海报初稿|private/)
 assert.deepEqual(await command(save),saved)
 await assert.rejects(command({...save,text:'重复编号不同内容'}),/请求/)
 const adopted={...save,requestId:'request:again',expectedRevision:1,expectedSchemaVersion:21,allowUpgrade:false}
 await assert.rejects(command(adopted),/已保存|已使用/)
 const next:CreativeSave={...target,expectedRevision:1,expectedSchemaVersion:21,allowUpgrade:false,mode:'revise',
   sessionToken:saved.sessionToken,sourceGeneration:view.sourceGeneration,requestId:'request:manual',text:'人工修改 zephyrcreative'}
 const changed=await host.saveCreativeNote(next)
 assert.equal(changed.entry?.text,next.text)
 assert.equal(changed.revision,2)
 assert.equal(changed.entry?.edited,true)
 assert.deepEqual(changed.entry?.origin,origin)
 const replayed=await command(save)
 assert.equal(replayed.revision,2)
 assert.equal(replayed.receipt?.revision,1)
 assert.equal(replayed.entry?.text,next.text)
 const concurrent={...save,requestId:'request:other',ticket:'fresh',expectedRevision:1,expectedSchemaVersion:21}
 await assert.rejects(host.saveCreativeNote(concurrent,{...proof,ticket:'fresh'}),/变化/)
 assert.equal((await host.readCreativeNote({...target,requestId:'request:other'})).receipt,undefined)
 assert.equal((await host.readCreativeNote({...target,field:'idea',requestId:save.requestId})).receipt,undefined)
 assert.equal((await host.readCreativeNote({...target,field:'idea'})).entry,null)
 const idea={...save,requestId:'request:idea',ticket:'idea',field:'idea' as const,expectedSchemaVersion:21,allowUpgrade:false,text:'调暗背景，保持轮廓'}
 const localOrigin={...origin,controlled:false,repository:'local/vision-gguf',quant:'Q4_K_M'}
 const second=await host.saveCreativeNote(idea,{...proof,origin:localOrigin,target:{...target,field:'idea'},ticket:'idea',suggestedText:idea.text})
 assert.equal(second.entry?.edited,false)
 assert.equal((await host.readCreativeNote(target)).entry?.text,next.text)
 assert.deepEqual(await host.listAssets(),assets.map(asset=>({...asset,tagAnalysis:null})))
 assert.equal((await host.searchAssetPage({...scope,query:'zephyrcreative',tagScope:'includes-pending',limit:80})).total,0)
 assert.equal((await host.searchAssets(['zephyrcreative'])).length,0)
 const closing=host.close()
 const queued=host.readRetrievalCoverage()
 await Promise.all([closing,assert.rejects(queued,{code:'library-generation-conflict'})])
 const db=new Database(path.join(library,'.dam','library.sqlite'),{readonly:true})
 try{
  assert.equal(db.prepare('SELECT COUNT(*) FROM creative_receipts').pluck().get(),3)
  assert.equal(db.prepare('SELECT COUNT(*) FROM creative_notes').pluck().get(),2)
 }finally{db.close()}
 const backup=await backupClosedLibrary(library,backups)
 const restored=await restoreLibraryArchive(path.join(backups,backup.directoryName),backups)
 selected=path.join(backups,restored.directoryName)
 await host.open()
 assert.equal((await host.readCreativeNote(target)).entry?.text,next.text)
 const restoredIdea=await host.readCreativeNote({...target,field:'idea'})
 assert.equal(restoredIdea.entry?.text,idea.text)
 assert.deepEqual(restoredIdea.entry?.origin,localOrigin)
 assert.deepEqual((await host.readCreativeNote(target)).entry?.origin,origin)
 await assert.rejects(host.saveCreativeNote(next),/会话|切换/)
 const current=await host.inspectTrash(a.id)
 const plan=await host.prepareTrash({designAssetIdentity:a.id,expectedRevision:current.revision})
 const trash=await host.dispatchTrash({kind:'confirm-plan',planReceipt:plan.plan.receipt})
 await assert.rejects(host.readCreativeNote(target),/变化|版本/)
 await host.dispatchTrash({kind:'restore-design-asset',designAssetIdentity:a.id,expectedRevision:trash.revision})
 const restoredAsset=(await host.listAssets()).find(x=>x.id===a.id)!
 const currentTarget={...target,assetRevision:restoredAsset.revision}
 assert.notEqual(currentTarget.assetRevision,target.assetRevision)
 const stale=await host.readCreativeNote(currentTarget)
 assert.match(stale.problem||'',/版本/)
 await assert.rejects(host.saveCreativeNote({...next,...currentTarget,sessionToken:stale.sessionToken,expectedRevision:2,requestId:'request:after-trash'}))
 await host.close()
 const opaque=new Database(path.join(selected,'.dam','library.sqlite'))
 try{opaque.exec('UPDATE creative_notes SET format_version=2')}finally{opaque.close()}
 await host.open()
 const result=await host.readCreativeNote(currentTarget)
 assert.equal(result.entry,null)
 assert.match(result.problem||'',/版本/)
 console.log('Confirmed creative notes are isolated from analysis, idempotent, versioned, and retained across backup and restore.')
}finally{
 await host.close().catch(()=>{})
 await fs.rm(root,{recursive:true,force:true})
}
