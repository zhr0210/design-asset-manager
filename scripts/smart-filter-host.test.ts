import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import {createActiveLibraryCommands, workspaceRetrievalQuery} from '../src/main/local-host/active-library-commands'
import {ActiveLibraryHostError} from '../src/shared/contracts/active-library.contract'
import {SMART_FILTER_READ, SMART_FILTER_WRITE} from '../src/shared/contracts/smart-filter.contract'
import {createActiveLibraryHost} from '../src/main/library-lifecycle'
import {createProductionActiveLibraryHostDependencies} from '../src/main/library-lifecycle/production-active-library-dependencies'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import {backupClosedLibrary,restoreLibraryArchive} from '../src/main/library-lifecycle/closed-library-backup'
import type {SmartCriteria,SmartFilterCommand} from '../src/shared/contracts/smart-filter.contract'

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-smart-filter-')))
const library=path.join(root,'Library'),backups=path.join(root,'Backup')
let selected=library,source=''
const admission=createVisualAdmission({memory:()=>({free:16*1024**3,total:24*1024**3})})
const hooks:{availableBytes?:()=>Promise<bigint>}={}
const host=createActiveLibraryHost({...createProductionActiveLibraryHostDependencies({
  selectLibraryDirectory:async()=>({kind:'selected',directory:selected}),
  selectLocalFiles:async()=>({kind:'selected',files:[{filePath:source}]})
},{admission}),tagIntentTestHooks:hooks})
try{
  await fs.mkdir(backups)
  const create=await host.prepareCreate()
  if(create.kind!=='planned')throw Error('CREATE')
  await host.confirmCreate(create.plan.receipt)
  const add=async(i:number)=>{
    source=path.join(root,'Tidal-'+i+'.png')
    await sharp({create:{width:32+i,height:36,channels:3,background:'#1da99b'}}).png().toFile(source)
    const plan=await host.prepareAddAssets()
    if(plan.kind!=='planned')throw Error('ADD')
    await host.dispatchAddAssets(plan.plan.receipt)
  }
  await add(1)
  const [one]=await host.listAssets(),active=host.inspect()
  const scope={libraryIdentity:active.identity!,generation:active.generation!}
  const initial=await host.readSmartFilters(scope)
  assert.equal(initial.schemaVersion,1)
  assert.deepEqual(initial.filters,[])
  const criteria:SmartCriteria={query:'Tidal',mode:'lexical',sort:'oldest',tagScope:'confirmed-only',mediaType:'image'}
  const command:SmartFilterCommand={kind:'create',name:'潮汐',criteria}
  const pending={...scope,sessionToken:initial.sessionToken,allowUpgrade:true,requestId:'request:lost',command}
  await assert.rejects(host.writeSmartFilter({...pending,allowUpgrade:false}),/升级/)
  assert.equal((await host.readSmartFilters(scope)).schemaVersion,1)
  await assert.rejects(host.writeSmartFilter({...pending,command:{...command,criteria:{...criteria,folderId:'gone'}}}),/文件夹/)
  assert.equal((await host.readSmartFilters(scope)).schemaVersion,1)
  const retired:string[]=[]
  const commands=createActiveLibraryCommands({host,onWorkSetFieldsRetired:async identity=>{
    retired.push(identity)
    if(retired.length===1)throw Error('simulated archive interruption')
  }})
  hooks.availableBytes=async()=>0n
  const denied=await commands.invoke(SMART_FILTER_WRITE,pending)
  assert.equal(denied.success,false)
  assert.equal(denied.code,'library-upgrade-space-required')
  assert.match(denied.error,/空间不足.*释放/)
  assert.equal((await host.readSmartFilters({...scope,requestId:pending.requestId})).receipt,undefined)
  assert.equal((await host.readSmartFilters(scope)).schemaVersion,1)
  assert.deepEqual(retired,[])
  for (const [reason,code,message] of [
    ['TAG_INTENT_BACKUP_UNSUPPORTED','library-upgrade-backup-unavailable',/不支持.*备份/],
    ['TAG_INTENT_SPACE_UNKNOWN','library-upgrade-backup-unavailable',/无法确认.*空间/],
    ['BACKUP_SPACE_UNKNOWN','library-upgrade-backup-unavailable',/无法确认.*空间/],
    ['BACKUP_SPACE_REQUIRED','library-upgrade-space-required',/空间不足.*释放/]
  ] as const) {
    hooks.availableBytes=async()=>{
      if (reason.startsWith('TAG_INTENT_')) throw new ActiveLibraryHostError('library-operation-failed',reason)
      throw Error(reason)
    }
    const refusal=await commands.invoke(SMART_FILTER_WRITE,pending)
    assert.equal(refusal.code,code,reason)
    assert.match(refusal.error,message)
    const current=await host.readSmartFilters({...scope,requestId:pending.requestId})
    assert.equal(current.receipt,undefined)
    assert.equal(current.schemaVersion,1)
    assert.deepEqual(retired,[])
  }
  delete hooks.availableBytes
  const result=await commands.invoke(SMART_FILTER_WRITE,pending)
  assert.deepEqual(retired,[scope.libraryIdentity])
  assert.equal(result.code,'LIBRARY_OPERATION_FAILED')
  assert.equal(result.success,false)
  const checked=await commands.invoke(SMART_FILTER_READ,{...scope,requestId:pending.requestId})
  assert.equal(checked.value.receipt.requestId,pending.requestId)
  assert.deepEqual(retired,[scope.libraryIdentity,scope.libraryIdentity])
  const confirmed=await host.readSmartFilters({...scope,requestId:pending.requestId})
  assert.equal(confirmed.schemaVersion,17)
  assert.equal(confirmed.receipt?.id,confirmed.filters[0].id)
  assert.deepEqual(await host.writeSmartFilter(pending),confirmed)
  await assert.rejects(host.writeSmartFilter({...pending,command:{...command,name:'other'}}),/请求/)
  const earlier = {...pending, requestId:'request:slow'}
  const revised = {...pending, requestId:'request:explicit-retry', retryOf:earlier.requestId, command:{...command,name:'重新编辑'}}
  const retried = await host.writeSmartFilter(revised)
  assert.equal(retried.receipt?.requestId,revised.requestId)
  assert.deepEqual(await host.writeSmartFilter(revised),retried)
  await assert.rejects(host.writeSmartFilter(earlier),/请求/)
  await assert.rejects(host.writeSmartFilter({...revised,requestId:'request:another',retryOf:pending.requestId}),/请求/)
  assert.equal((await host.readSmartFilters(scope)).filters.length,2)
  await host.writeSmartFilter({...pending,requestId:'request:remove-retry',command:{kind:'delete',id:retried.receipt!.id,expectedRevision:1}})
  const {id}=confirmed.filters[0],smartFilter={id,revision:1}
  const run=async()=>host.searchAssetPage({...scope,query:'Tidal',sort:'oldest',tagScope:'confirmed-only',mediaType:'image',
    limit:80,smartFilter})
  assert.equal((await run()).total,1)
  await assert.rejects(host.searchAssetPage({...scope,query:'',tagScope:'confirmed-only',limit:80,smartFilter}),/筛选/)
  const catalog=await host.readWorkSets(scope,'device:test')
  await host.writeWorkSet({...scope,allowUpgrade:false,sessionToken:catalog.sessionToken,command:{kind:'create',value:{name:'One',assetIds:[one.id],columns:2}}},'device:test')
  await add(2)
  await host.rebuildSearchIndex()
  assert.equal((await run()).total,2)
  assert.deepEqual((await host.readWorkSets(scope,'device:test')).sets[0].assetIds,[one.id])
  const update={...pending,requestId:'request:update',command:{kind:'save' as const,id,expectedRevision:1,name:'July',criteria}}
  assert.equal((await host.writeSmartFilter(update)).filters[0].revision,2)
  await assert.rejects(host.writeSmartFilter({...update,requestId:'request:stale'}),/已变化/)
  assert.equal((await host.readSmartFilters({...scope,requestId:'request:stale'})).receipt,undefined)
  await assert.rejects(host.writeSmartFilter({...pending,requestId:'request:stale-delete',command:{kind:'delete',id,expectedRevision:1}}),/已变化/)
  assert.equal((await host.readSmartFilters(scope)).filters.find(s=>s.id===id)?.revision,2)
  await assert.rejects(run(),/已变化/)
  await assert.rejects(workspaceRetrievalQuery(()=>host.searchSemanticPage({
    ...scope,query:'Tidal',mode:'semantic',tagScope:'confirmed-only',limit:80,smartFilter
  },'owner:test')), {message:'RETRIEVAL_SMART_FILTER_CONFLICT'})
  smartFilter.revision=2
  assert.equal((await run()).total,2)
  await assert.rejects(workspaceRetrievalQuery(()=>host.searchSemanticPage({
    ...scope,query:'Tidal',mode:'semantic',tagScope:'confirmed-only',limit:80,smartFilter
  },'owner:test')), {message:'RETRIEVAL_SMART_FILTER_PAUSED'})
  // External example grants must never be accepted when executing a saved smart filter, and unready spaces cannot save semantic/image filters.
  await assert.rejects(host.searchSemanticPage({...scope,query:'',mode:'image',tagScope:'confirmed-only',
    externalGrant:'query-file:11111111-1111-4111-8111-111111111111',limit:80,smartFilter},'owner:test'),/条件|筛选|外部|空间/)
  await assert.rejects(host.writeSmartFilter({...pending,requestId:'request:unready-space',
    command:{kind:'create',name:'未就绪空间',criteria:{...criteria,query:'',mode:'image',sort:'relevance',spaceId:'a'.repeat(64),imageAssetId:one.id,imageRevision:one.revision}}}),/空间/)
  let organization=await host.readOrganization(scope)
  const folder=async(remove?:string)=>{
    organization=await host.writeOrganization({...scope,sessionToken:organization.sessionToken,expectedRevision:organization.revision,
      allowUpgrade:false,command:remove?{kind:'delete',folderId:remove}:{kind:'create',name:'7月',parentId:null,folderKind:'assets',assetIds:[one.id]}})
  }
  await folder()
  const folderId=organization.folders[0].id
  const saved=await host.writeSmartFilter({...pending,requestId:'request:folder',
    command:{...command,name:'限定范围',criteria:{...criteria,folderId}}})
  const folderFilter=saved.filters.find(item=>item.id!==id)!
  assert.equal(folderFilter.folderName,'7月')
  await folder(folderId)
  await folder()
  assert.notEqual(organization.folders[0].id,folderId)
  assert.match((await host.readSmartFilters(scope)).filters.find(s=>s.id===folderFilter.id)?.problem??'',/文件夹/)
  await assert.rejects(host.searchAssetPage({...scope,query:'Tidal',sort:'oldest',tagScope:'confirmed-only',mediaType:'image',
    folderId,limit:80,smartFilter:{id:folderFilter.id,revision:1}}),/文件夹/)
  await assert.rejects(host.searchAssetPage({...scope,query:'Tidal',sort:'oldest',tagScope:'confirmed-only',mediaType:'image',
    limit:80,smartFilter:{id:folderFilter.id,revision:1}}),/文件夹/)
  const tag=await host.createTag({name:'已核对'})
  await host.addTagToAsset(one.id,tag.id)
  const tagFilter=await host.writeSmartFilter({...pending,requestId:'request:tag',
    command:{...command,name:'看过',criteria:{...criteria,tagQueries:['tag:已核对']}}})
  const tagFilterId=tagFilter.receipt!.id
  await host.updateTag(tag.id,{name:'原标签'})
  await host.createTag({name:'已核对'})
  assert.match((await host.readSmartFilters(scope)).filters.find(s=>s.id===tagFilterId)?.problem??'',/标签/)
  await assert.rejects(host.searchAssetPage({...scope,query:'Tidal',sort:'oldest',tagScope:'confirmed-only',mediaType:'image',
    tagQueries:['tag:已核对'],limit:80,smartFilter:{id:tagFilterId,revision:1}}),/标签/)
  // Explicitly repairing a paused filter clears the problem and restores live execution.
  const repaired=await host.writeSmartFilter({...pending,requestId:'request:repair-tag',
    command:{kind:'save',id:tagFilterId,expectedRevision:1,name:'看过',criteria:{...criteria,tagQueries:['tag:原标签']}}})
  assert.equal(repaired.filters.find(s=>s.id===tagFilterId)?.problem,undefined)
  assert.equal((await host.searchAssetPage({...scope,query:'Tidal',sort:'oldest',tagScope:'confirmed-only',mediaType:'image',
    tagQueries:['tag:原标签'],limit:80,smartFilter:{id:tagFilterId,revision:2}})).total,1)
  const removed=await host.writeSmartFilter({...pending,requestId:'request:delete',command:{kind:'delete',id:folderFilter.id,expectedRevision:1}})
  assert.equal(removed.filters.length,2)
  assert.equal((await host.listAssets()).length,2)
  assert.equal((await host.readOrganization(scope)).folders.length,1)
  assert.deepEqual((await host.readWorkSets(scope,'device:test')).sets[0].assetIds,[one.id])
  await host.close()
  const copy=await backupClosedLibrary(library,backups)
  const restored=await restoreLibraryArchive(path.join(backups,copy.directoryName),backups)
  selected=path.join(backups,restored.directoryName)
  await host.open()
  const after=await host.readSmartFilters(scope)
  assert.notEqual(after.sessionToken,initial.sessionToken)
  assert.equal(after.filters.length,2)
  assert.equal((await run()).total,2)
  await assert.rejects(host.writeSmartFilter(pending),/会话/)
  await host.close()
  // Library switch: another library must reject Library A's scope; returning to Library A must invalidate previous session token.
  const libraryB=path.join(root,'LibraryB')
  selected=libraryB
  const createB=await host.prepareCreate()
  if(createB.kind!=='planned')throw Error('CREATE_B')
  await host.confirmCreate(createB.plan.receipt)
  await assert.rejects(host.readSmartFilters(scope),/切换/)
  await assert.rejects(host.writeSmartFilter({...pending,sessionToken:after.sessionToken,requestId:'request:wrong-lib'}),/切换/)
  await assert.rejects(run(),{code:'library-generation-conflict'})
  await host.close()
  selected=path.join(backups,restored.directoryName)
  const db=new Database(path.join(selected,'.dam','library.sqlite'))
  try{
    db.prepare('UPDATE smart_filters SET format_version=2 WHERE id=?').run(id)
  }finally{db.close()}
  await host.open()
  const futureCatalog=await host.readSmartFilters(scope)
  assert.notEqual(futureCatalog.sessionToken,after.sessionToken)
  await assert.rejects(host.writeSmartFilter({...pending,sessionToken:after.sessionToken,requestId:'request:stale-after-switch'}),/会话/)
  const future=futureCatalog.filters.find(item=>item.id===id)!
  assert.equal(future.name,'July')
  assert.equal(future.criteria,null)
  assert.match(future.problem??'',/版本/)
  await assert.rejects(run(),/版本/)
  await assert.rejects(host.writeSmartFilter({...scope,sessionToken:futureCatalog.sessionToken,allowUpgrade:false,
    requestId:'request:overwrite-future',command:{kind:'save',id,expectedRevision:2,name:'Overwrite',criteria}}),/其它版本/)
  console.log('Smart filters verified against managed library, live search, two writers, stable IDs, independent restore, library switch and unknown format')
}finally{
  await host.close().catch(()=>{})
  await fs.rm(root,{recursive:true,force:true})
}
