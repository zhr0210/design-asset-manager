import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {createActiveLibraryHost,type ActiveLibraryHostDependencies} from '../src/main/library-lifecycle'
import type {LibraryCreationQualificationInput} from '../src/main/library-lifecycle/library-creation-planner.tracer'
import type {LibraryOpenQualificationInput} from '../src/main/library-lifecycle/library-open-inspection.tracer'
const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-workset-host-')))
let selected=path.join(root,'library-a');const source=path.join(root,'source.png')
await sharp({create:{width:80,height:90,channels:3,background:'#596a7b'}}).png().toFile(source)
const hash=async()=>createHash('sha256').update(await fs.readFile(source)).digest('hex'),before=await hash()
const dependencies:ActiveLibraryHostDependencies={selectLibraryDirectory:async()=>({kind:'selected',directory:selected}),selectLocalFiles:async()=>({kind:'selected',files:[{filePath:source}]}),
  targetPlatform: {
    platform: process.platform,
    targetNameIsSupported: (name) => name.length > 0 && !name.startsWith('.'),
    inspectAccess: async () => 'read-write'
  },
  creationQualification: {
    inspect: (input: LibraryCreationQualificationInput) => ({
      targetGeneration: input.targetGeneration,
      qualificationGeneration: 'qualification:synthetic-1',
      filesystem: {
        kind: 'qualified', scopeIdentity: input.scopeIdentity,
        maxComponentUtf8Bytes: 255, maxCompletePathUtf16Units: 4096,
        atomicReplace: 'qualified', durableCommit: 'qualified', mountBoundary: 'qualified'
      },
      access: { kind: 'read-write', scopeIdentity: input.accessScopeIdentity },
      exclusiveLock: 'qualified',
      capacity: { availableBytes: 1024 * 1024 * 1024, requiredBytes: 1, safetyReserveBytes: 1 }
    })
  },
  openQualification: {
    inspect: (input: LibraryOpenQualificationInput) => ({
      inspectionIdentity: input.inspectionIdentity,
      generation: input.generation,
      filesystem: {
        kind: 'qualified', scopeIdentity: input.scopeIdentity,
        maxComponentUtf8Bytes: 255, maxCompletePathUtf16Units: 4096,
        atomicReplace: 'qualified', durableCommit: 'qualified', mountBoundary: 'qualified'
      },
      access: 'read-write', lock: 'available'
    })
  }
}
let host=createActiveLibraryHost(dependencies)
async function create(){const plan=await host.prepareCreate();assert.equal(plan.kind,'planned');if(plan.kind!=='planned')throw Error();await host.confirmCreate(plan.plan.receipt);const add=await host.prepareAddAssets();if(add.kind!=='planned')throw Error();await host.dispatchAddAssets(add.plan.receipt);return (await host.listAssets())[0]}

const asset=await create(),a=host.inspect(),scope={libraryIdentity:a.identity!,generation:a.generation!},device='device:test'
let catalog=await host.readWorkSets(scope,device);assert.equal(catalog.requiresUpgrade,true)
const value={name:'Project A',assetIds:[asset.id],columns:2}
await assert.rejects(host.writeWorkSet({...scope,sessionToken:catalog.sessionToken,allowUpgrade:false,command:{kind:'create',value}},device))
const comparedSource={assetId:asset.id,revision:asset.revision}
const compared={...scope,sessionToken:catalog.sessionToken,allowUpgrade:true,command:{kind:'create' as const,value}}
const staleSource=(revision:string)=>host.writeWorkSet({...compared,expectedSources:[{...comparedSource,revision}]},device)
await assert.rejects(staleSource('rev:obsolete'),/来源版本已变化/)
assert.equal((await host.readWorkSets(scope,device)).requiresUpgrade,true)
await assert.rejects(host.writeWorkSet({...compared,expectedSources:[comparedSource,comparedSource]},device),/WORK_SET_INPUT_INVALID/)
await assert.rejects(host.writeWorkSet({...compared,expectedSources:[{...comparedSource,assetId:'other'}]},device),/WORK_SET_INPUT_INVALID/)
catalog=await host.writeWorkSet({...compared,expectedSources:[comparedSource]},device)
const set=catalog.sets[0],layout={x:9000,y:7000,width:420,height:600,pinned:true,open:true}
await host.writeWorkLayout({...scope,sessionToken:catalog.sessionToken,id:set.id,layout},device)
assert.deepEqual((await host.readWorkSets(scope,'device:other')).sets[0].layout,null)
await assert.rejects(host.writeWorkSet({...scope,sessionToken:catalog.sessionToken,allowUpgrade:false,command:{kind:'save',id:set.id,expectedRevision:999,value}},device))
await host.close()
host=createActiveLibraryHost(dependencies)
await host.open()
const restored=await host.readWorkSets(scope,device)
assert.deepEqual(restored.sets[0].assetIds,[asset.id])
assert.equal(restored.sets[0].name,value.name)
assert.equal(await hash(),before)
await host.close()
await fs.rm(root,{recursive:true,force:true})
