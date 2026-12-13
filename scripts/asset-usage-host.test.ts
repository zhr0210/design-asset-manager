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

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-asset-usage-')))
const library=path.join(root,'Library'),backups=path.join(root,'Backup')
let selected=library,source=''
const admission=createVisualAdmission({memory:()=>({free:16*1024**3,total:24*1024**3})})
const host=createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
  selectLibraryDirectory:async()=>({kind:'selected',directory:selected}),
  selectLocalFiles:async()=>({kind:'selected',files:[{filePath:source}]})
},{admission}))
try{
  await fs.mkdir(backups)
  const create=await host.prepareCreate()
  if(create.kind!=='planned')throw Error('CREATE')
  await host.confirmCreate(create.plan.receipt)
  const add=async(i:number)=>{
    source=path.join(root,'Tidal-'+i+'.png')
    await sharp({create:{width:32+i,height:36,channels:3,background:'#1da99b'}})
      .withExif({IFD0:{Artist:'Studio 09',Copyright:'Copyright Studio 09',ImageDescription:'unrelated private field'}})
      .withXmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
        <rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:rights="http://ns.adobe.com/xap/1.0/rights/"
           xmlns:mm="http://ns.adobe.com/xap/1.0/mm/" mm:VersionID="June 4">
          <dc:creator><rdf:Seq><rdf:li>Alice</rdf:li><rdf:li>Bob</rdf:li></rdf:Seq></dc:creator>
          <dc:source>Harbor project</dc:source>
          <rights:UsageTerms><rdf:Alt><rdf:li xml:lang="x-default">仅样稿</rdf:li></rdf:Alt></rights:UsageTerms>
          <dc:title>unrelated private XMP</dc:title>
        </rdf:Description></rdf:RDF></x:xmpmeta>`).png().toFile(source)
    const plan=await host.prepareAddAssets()
    if(plan.kind!=='planned')throw Error('ADD')
    await host.dispatchAddAssets(plan.plan.receipt)
  }
  await add(1)
  const [one]=await host.listAssets(),active=host.inspect()
  const scope={libraryIdentity:active.identity!,generation:active.generation!}
  const target={...scope,assetId:one.id,assetRevision:one.revision}
  const bytes=await fs.readFile(source)
  const read=async()=>host.readAssetUsage({...target,inspectSource:true})
  const first=await read()
  assert.equal(first.schemaVersion,1,'reading evidence must not upgrade a library')
  assert.equal(first.revision,0)
  assert.equal(first.entry,null)
  assert.ok(first.sourceGeneration.startsWith('sha256:'))
  assert.equal(first.evidence?.checked,true)
  assert.deepEqual(first.evidence?.exif,{author:'Studio 09',copyright:'Copyright Studio 09'})
  assert.deepEqual(first.evidence?.xmp,{author:'Alice、Bob',source:'Harbor project',terms:'仅样稿',version:'June 4'})
  assert.doesNotMatch(JSON.stringify(first),/unrelated|private|\\Users|\/Users\//)
  assert.equal((await host.readAssetUsage(target)).evidence,undefined)
  const entry={author:'Alice',source:'剧场委托 / Tidal',terms:'仅海报用图',version:'七月终稿',basis:'确认书 07',expiresOn:'2025-02-28',checked:true}
  const save={...target,sourceGeneration:first.sourceGeneration,entry,expectedRevision:0,sessionToken:first.sessionToken,
    requestId:'request:usage-1',allowUpgrade:true}
  await assert.rejects(host.saveAssetUsage({...save,allowUpgrade:false}),/升级/)
  await assert.rejects(host.saveAssetUsage({...save,entry:{...entry,basis:''}}))
  await assert.rejects(host.saveAssetUsage({...save,entry:{...entry,expiresOn:'2025-02-29'}}))
  await assert.rejects(host.saveAssetUsage({...save,entry:{...entry,author:'x'.repeat(5000)}}))
  await assert.rejects(host.saveAssetUsage({...save,entry:{...entry,embed:true}}))
  await assert.rejects(host.saveAssetUsage({...save,assetRevision:'other'}),/版本|变化/)
  await assert.rejects(host.saveAssetUsage({...save,sourceGeneration:'sha256:'+'d'.repeat(64)}),/版本|变化/)
  assert.equal((await read()).schemaVersion,1)
  const files=await fs.readdir(path.join(library,'Originals'),{recursive:true,withFileTypes:true})
  const owned=files.find(file=>file.isFile())!
  const originalPath=path.join(owned.parentPath,owned.name)
  assert.deepEqual(await fs.readFile(originalPath),bytes)
  const changedBytes=Buffer.from(bytes)
  changedBytes[33]^=1
  await fs.writeFile(originalPath,changedBytes)
  try {
    assert.equal((await read()).evidence?.checked,false)
    await assert.rejects(host.saveAssetUsage(save),/原件|核对/)
    assert.equal((await read()).schemaVersion,1,'no migration or receipt when the checked bytes no longer match')
  } finally {await fs.writeFile(originalPath,bytes)}
  let retired=0
  const commands=createActiveLibraryCommands({host,onWorkSetFieldsRetired:async identity=>{
    assert.equal(identity,scope.libraryIdentity)
    if(++retired===1)throw Error('simulated post-commit interruption')
  }})
  assert.equal((await commands.invoke('asset-usage:save',save)).code,'LIBRARY_OPERATION_FAILED')
  assert.equal(retired,1)
  const checked=await commands.invoke('asset-usage:read',{...target,requestId:save.requestId})
  assert.equal(checked.success,true)
  assert.equal(retired,2)
  assert.deepEqual(checked.value.receipt,{requestId:save.requestId,revision:1})
  assert.equal(checked.value.schemaVersion,18)
  assert.deepEqual(checked.value.entry,entry)
  assert.deepEqual(await host.saveAssetUsage(save),checked.value)
  await assert.rejects(host.saveAssetUsage({...save,entry:{...entry,author:'other'}}),/请求/)
  await assert.rejects(host.saveAssetUsage({...save,requestId:'request:conflict'}),/变化/)
  await assert.rejects(host.saveAssetUsage({...save,requestId:'request:stale',sessionToken:'obsolete'}),/会话|切换/)
  const update={...save,expectedRevision:1,requestId:'request:usage-2',entry:{...entry,checked:false,author:'',basis:''}}
  await fs.writeFile(originalPath,changedBytes)
  try {
    assert.equal((await host.saveAssetUsage(save)).revision,1,'known receipts are still readable')
    await assert.rejects(host.saveAssetUsage({...update,entry}),/原件|核对/)
    assert.equal((await host.saveAssetUsage(update)).revision,2,'can keep an unverified manual note')
  } finally {await fs.writeFile(originalPath,bytes)}
  const again=await host.saveAssetUsage(save)
  assert.equal(again.receipt?.revision,1)
  assert.equal(again.revision,2)
  assert.deepEqual(again.entry,update.entry)
  assert.equal((await host.readSmartFilters(scope)).schemaVersion,18)
  const original=await host.readManagedOriginal(one.id,one.revision,one.thumbnailRef!)
  assert.deepEqual(original.bytes,bytes)
  await host.close()
  const backup=await backupClosedLibrary(library,backups)
  const restored=await restoreLibraryArchive(path.join(backups,backup.directoryName),backups)
  selected=path.join(backups,restored.directoryName)
  await host.open()
  const recovered=await read()
  assert.deepEqual(recovered.entry,update.entry)
  assert.deepEqual(recovered.evidence,first.evidence)
  await assert.rejects(host.saveAssetUsage(update),/会话/)
  await assert.rejects(host.readAssetUsage({...target,libraryIdentity:'another-library'}),/切换/)
  await host.close()
  await host.open()
  const current=await host.inspectTrash(one.id)
  const plan=await host.prepareTrash({designAssetIdentity:one.id,expectedRevision:current.revision})
  const trash=await host.dispatchTrash({kind:'confirm-plan',planReceipt:plan.plan.receipt})
  await assert.rejects(read(),/变化|版本/)
  await host.dispatchTrash({kind:'restore-design-asset',designAssetIdentity:one.id,expectedRevision:trash.revision})
  await assert.rejects(read(),/变化|版本/)
  const restoredAsset=(await host.listAssets())[0]
  assert.notEqual(restoredAsset.revision,target.assetRevision)
  const latest=await host.readAssetUsage({...target,assetRevision:restoredAsset.revision,inspectSource:true})
  assert.deepEqual(latest.entry,update.entry)
  assert.equal(latest.recordedFor?.assetRevision,target.assetRevision)
  assert.notEqual(latest.assetRevision,latest.recordedFor?.assetRevision)
  await assert.rejects(host.saveAssetUsage({...update,sessionToken:latest.sessionToken}),/版本|变化/)
  target.assetRevision=restoredAsset.revision
  await host.close()
  const db=new Database(path.join(selected,'.dam','library.sqlite'))
  try{db.prepare('UPDATE asset_usage_records SET format_version=2').run()}finally{db.close()}
  await host.open()
  const opaque=await read()
  assert.equal(opaque.entry,null)
  assert.match(opaque.problem||'',/版本/)
  await assert.rejects(host.saveAssetUsage({...save,assetRevision:restoredAsset.revision,requestId:'request:future',sessionToken:opaque.sessionToken,expectedRevision:2}),/版本/)
  console.log('Isolated source evidence, independent usage records, lost receipts, conflict and restored archive verified')
}finally{
  await host.close().catch(()=>{})
  await fs.rm(root,{recursive:true,force:true})
}
