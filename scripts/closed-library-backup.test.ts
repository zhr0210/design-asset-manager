import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {createActiveLibraryHost} from '../src/main/library-lifecycle'
import {createProductionActiveLibraryHostDependencies} from '../src/main/library-lifecycle/production-active-library-dependencies'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import {backupClosedLibrary,restoreLibraryArchive} from '../src/main/library-lifecycle/closed-library-backup'

const digest=async(file:string)=>createHash('sha256').update(await fs.readFile(file)).digest('hex')
await test('Closed archive restores to a different folder and retains confirmed metadata without copying indexes or overwriting a previous backup',async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-closed-copy-')))
  const library=path.join(root,'Library'),archiveParent=path.join(root,'Copies'),file=path.join(root,'example.png')
  let selected=library
  const admission=createVisualAdmission({memory:()=>({free:16*1024**3,total:24*1024**3})})
  const host=createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
    selectLibraryDirectory:async()=>({kind:'selected',directory:selected}),
    selectLocalFiles:async()=>({kind:'selected',files:[{filePath:file}]})
  },{admission}))
  try{
    await fs.mkdir(archiveParent)
    await sharp({create:{width:36,height:38,channels:3,background:'#10a896'}}).png().toFile(file)
    const create=await host.prepareCreate()
    if(create.kind!=='planned')throw Error('Expected plan')
    await host.confirmCreate(create.plan.receipt)
    const add=await host.prepareAddAssets()
    if(add.kind!=='planned')throw Error('Expected copy plan')
    await host.dispatchAddAssets(add.plan.receipt)
    const [asset]=await host.listAssets(),tag=await host.createTag({name:'已核对'})
    await host.addTagToAsset(asset.id,tag.id)
    await host.rebuildSearchIndex()
    await assert.rejects(backupClosedLibrary(library,archiveParent))
    await host.close()
    const main=path.join(library,'.dam','library.sqlite'),before=await digest(main)
    await assert.rejects(backupClosedLibrary(library,path.join(library,'Originals')))
    const copy=await backupClosedLibrary(library,archiveParent)
    assert.equal(copy.originals,1)
    assert.equal(copy.vectors,0)
    const archive=path.join(archiveParent,copy.directoryName)
    const metadata=path.join(archive,'backup.json')
    const seal=await digest(metadata)
    assert.equal(copy.sha256,seal)
    for(const options of [{availableBytes:()=>0n},{beforeCopy:(index:number)=>{if(index===2)throw Error('simulated interrupted write')}}]){
      await assert.rejects(backupClosedLibrary(library,archiveParent,options))
      assert.deepEqual(await fs.readdir(archiveParent),[copy.directoryName])
      assert.equal(await digest(metadata),seal)
    }
    const restored=await restoreLibraryArchive(archive,archiveParent)
    selected=path.join(archiveParent,restored.directoryName)
    assert.notEqual(selected,library)
    assert.equal(await digest(path.join(selected,'.dam','library.sqlite')),before)
    assert.ok(!(await fs.readdir(path.join(selected,'.dam'))).some(name=>name.includes('asset-search')))
    assert.equal(await digest(main),before)
    await host.open()
    const [copyAsset]=await host.listAssets()
    assert.equal(copyAsset.id,asset.id)
    assert.deepEqual(copyAsset.tags,['已核对'])
    await host.removeTagFromAsset(copyAsset.id,tag.id)
    await host.close()
    assert.equal(await digest(main),before)
    assert.equal(await digest(metadata),seal)
    selected=library
    await host.open()
    assert.deepEqual((await host.listAssets())[0].tags,['已核对'])
    await host.close()
    const names=await fs.readdir(archive,{recursive:true})
    const object=names.find(n=>n.startsWith('objects/')&&!n.endsWith('.json'))
    assert.ok(object)
    await fs.appendFile(path.join(archive,object),'changed')
    await assert.rejects(restoreLibraryArchive(archive,archiveParent))
    assert.deepEqual((await fs.readdir(archiveParent)).sort(),[copy.directoryName,restored.directoryName].sort())
    assert.equal(await digest(main),before)
  }finally{
    await host.close();admission.invalidate()
    assert.equal(path.dirname(root),await fs.realpath(os.tmpdir()))
    await fs.rm(root,{recursive:true,force:true})
  }
})
