import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import sharp from 'sharp'
import {createActiveLibraryHost} from '../src/main/library-lifecycle'
import {createProductionActiveLibraryHostDependencies} from '../src/main/library-lifecycle/production-active-library-dependencies'

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-original-dimensions-')))
const directory=path.join(root,'library')
const files=[1,5,6,7,8].map(n=>path.join(root,'rotation-'+n+'.jpg'))
const host=createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
  selectLibraryDirectory:async()=>({kind:'selected',directory}),
  selectLocalFiles:async()=>({kind:'selected',files:files.map(filePath=>({filePath}))})
}))
try {
  for(const [i,file] of files.entries()){
    await sharp({create:{width:2500,height:500,channels:3,background:'#4870B4'}}).jpeg()
      .withMetadata({orientation:i?i+4:1}).toFile(file)
  }
  const create=await host.prepareCreate()
  if(create.kind!=='planned')throw Error('CREATE_PLAN')
  await host.confirmCreate(create.plan.receipt)
  const intake=await host.prepareAddAssets()
  if(intake.kind!=='planned')throw Error('ASSET_PLAN')
  await host.dispatchAddAssets(intake.plan.receipt)
  const rows=await host.listAssets()
  assert.equal(rows.length,files.length)
  for(const asset of rows){
    const size=asset.fileName==='rotation-1.jpg'?[2500,500]:[500,2500]
    assert.deepEqual([asset.width,asset.height],size)
    const thumbnail=await sharp(await host.readPreview(asset.id)).metadata()
    assert.equal(Math.max(thumbnail.width!,thumbnail.height!),1600)
  }
}finally{
  await host.close()
  await fs.rm(root,{recursive:true,force:true})
}
