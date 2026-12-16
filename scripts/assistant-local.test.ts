import {test} from 'node:test'
import assert from 'node:assert/strict'
import {assistantFixture, owner, request, waitFor} from './test-support/assistant'
import {capability} from '../src/main/assistant/assistant-model'
import {validateCreativeOrigin} from '../src/shared/contracts/creative-notes.contract'
import {collectChat, makeTrials, judgeTrial, control, splashEvidence} from './assistant-trials'
import { mkdir, readFile, readdir, stat, realpath, mkdtemp, rm, writeFile, symlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { capturePreparation, restorePreparation } from '../src/main/assistant/splash-preparation'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {inspectModel,readDeployment,writeDeployment} from '../src/main/assistant/splash-installation'

const repository='local/other-vision-gguf'
const quant='Q4_K_M'
await test('a separately qualified local Splash model can answer and keeps its own source', async()=>{
  const f=await assistantFixture()
  Object.assign(f.runtime,{repository,quant,localVision:true,controlled:false})
  const view=await f.sessions.open(owner,request)
  assert.equal(view.capability.ready,true)
  assert.equal(view.capability.repository,repository)
  assert.equal(capability('win32',f.runtime).ready,false)
  await f.act(view,{kind:'send',question:'看看两张图'})
  await waitFor(()=>f.read().phase==='complete')
  await f.act(f.read(),{kind:'suggest',tool:2,replyId:f.read().reply!.id})
  const origin=f.navigations.at(-1)!.value.suggestion!.origin
  assert.ok(origin.includes(repository))
  assert.doesNotMatch(origin,/Unsloth/)
  await f.sessions.suspendAndDrain()
})
await test('foreign quantization requires a local Splash identity, with no path or URL',async()=>{
  const f=await assistantFixture()
  const sample={engine:'Splash',quant,repository,index:1,controlled:false,fingerprint:f.runtime.fingerprint}
  assert.deepEqual(validateCreativeOrigin(sample),sample)
  for(const change of [{engine:'Strata'},{repository:undefined},{repository:'https://other'},{repository:'../name'},{quant:'--flag'}]){
    assert.throws(()=>validateCreativeOrigin({...sample,...change}))
    assert.equal(capability('darwin',{...f.runtime,...sample,localVision:true,...change} as any).ready,false)
  }
})

await test('the real stream delivers deltas in order before completion, no late chunks on cancellation',async()=>{
  const stop=new AbortController()
  const received:string[]=[]
  async function* packets(){
    for(const content of ['海','报']){
      yield Buffer.from('data: '+JSON.stringify({model:'local',choices:[{index:0,delta:{content}}]})+'\n')
    }
    yield Buffer.from('data: '+JSON.stringify({model:'local',choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\ndata: [DONE]\n')
  }
  const result=await collectChat(packets(),'local',performance.now(),stop.signal,async text=>{received.push(text)})
  assert.equal(result.text,'海报')
  assert.deepEqual(received,['海','报'])
  await assert.rejects(collectChat(packets(),'local',performance.now(),stop.signal,async()=>stop.abort()))
})

await test('registration is local, complete, and invalidated by replacement of any layer',async()=>{
  const dir=await realpath(await mkdtemp(join(tmpdir(),'dam-model-')))
  try{
    const model=join(dir,'first-00001-of-00002.gguf'), second=join(dir,'first-00002-of-00002.gguf')
    const source={model,projector:join(dir,'photo.gguf'),repository,quant}
    assert.equal(readDeployment(dir),undefined)
    await writeFile(model,'1')
    await writeFile(source.projector,'3')
    await assert.rejects(inspectModel(source,true))
    await symlink(model,second)
    await assert.rejects(inspectModel(source,true))
    await rm(second)
    await writeFile(second,'2')
    const initial=await inspectModel(source,true)
    await writeDeployment(dir,initial,{maxImages:2,tools:false})
    const saved=readDeployment(dir)!
    assert.equal(saved.fingerprint,initial.fingerprint)
    await writeFile(second,'4')
    assert.notEqual((await inspectModel(source,true)).fingerprint,saved.fingerprint)
    assert.notEqual((await inspectModel(source,false)).stamp,saved.stamp)
    await assert.rejects(inspectModel({...source,draft:'foreign/model'},true))
    await assert.rejects(writeDeployment(dir,initial,{maxImages:8,tools:true}))
  }finally{await rm(dir,{force:true,recursive:true})}
})

await test('both sets must pass and missing trials never grant a capability', async () => {
  const all = (await makeTrials()).map(t => judgeTrial(t, control(t)))
  assert.deepEqual(splashEvidence(all), { maxImages: 2, tools: true })
  assert.throws(() => splashEvidence([]), /SPLASH_SINGLE_FAILED/)
  assert.throws(() => splashEvidence(all.filter(t => !t.heldOut)), /SPLASH_SINGLE_FAILED/)
  assert.deepEqual(splashEvidence(all.filter(t => t.kind !== 'reverse')), { maxImages: 1, tools: false })
  assert.deepEqual(splashEvidence(all.map(t => t.kind === 'tools' && t.heldOut ? { ...t, empty: true } : t)),
    { maxImages: 2, tools: false })
})

await test('local GGUF files, draft directories and the registration record have distinct roles', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'dam-register-')))
  const model = join(dir, 'vision.gguf')
  const source = { repository, quant, model }
  try {
    await writeFile(model, 'gguf')
    const config = join(dir, 'config.json')
    await writeFile(config, '{}')
    for (const change of [{ model: config }, { projector: config }, { projector: dir }, { draft: model }]) {
      await assert.rejects(inspectModel({ ...source, ...change }, true), /ASSISTANT_INVALID_DEPLOYMENT/)
    }
    const inventory = await inspectModel(source, true)
    await writeDeployment(dir, inventory, { maxImages: 1, tools: false })
    const record = readDeployment(dir)!
    assert.equal(record.maxImages, 1)
    await writeFile(join(dir, 'splash-vision-v1.json'), JSON.stringify({
      record: { ...record, maxImages: 2, tools: true }, digest: '0'.repeat(64),
    }))
    assert.equal(readDeployment(dir), undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

await test('fresh Splash homes can reuse only the matching assembly record, never a request or KV', { skip: process.platform === 'win32' }, async () => {
  const profile = await realpath(await mkdtemp(join(tmpdir(), 'dam-preparation-')))
  try {
    const home = join(profile, 'first')
    const selection = 'a'.repeat(64)
    const stamp = 'b'.repeat(64)
    const prepared = JSON.stringify({ sources: { target: { repo: '/weights', revision: null } }, files: {} })
    const hash = createHash('sha256').update(prepared).digest('hex')
    const models = join(home, 'data/models')
    const assembly = join(models, '.resolved', hash)
    const links = join(models, '.selections')
    await mkdir(assembly, { recursive: true })
    await mkdir(links)
    await symlink(assembly, join(links, selection), 'dir')
    await writeFile(join(assembly, 'model.json'), prepared)
    await writeFile(join(assembly, 'cache'), 'private')
    await writeFile(join(home, 'data', 'other'), 'private')
    await capturePreparation(profile, home, stamp)
    const cache = join(profile, 'splash-preparation-v1.json')
    assert.doesNotMatch(await readFile(cache, 'utf8'), /private/)
    assert.equal((await stat(cache)).mode & 0o777, 0o600)
    await rm(home, { recursive: true })
    const fresh = join(profile, 'restart')
    assert.equal(await restorePreparation(profile, fresh, stamp), true)
    const dir = join(fresh, 'data/models/.selections', selection)
    assert.equal(await restorePreparation(profile, fresh, stamp), false)
    assert.deepEqual(await readdir(dir), ['model.json'])
    assert.equal(await readFile(join(dir, 'model.json'), 'utf8'), prepared)
    assert.equal(await restorePreparation(profile, home, '0'.repeat(64)), false)
    const original = await readFile(cache, 'utf8')
    for (const altered of ['{}', original.replace('weights', 'other'), original.replace(selection, '../outside')]) {
      await writeFile(cache, altered)
      assert.equal(await restorePreparation(profile, home, stamp), false)
    }
    await rm(cache)
    await symlink(join(dir, 'model.json'), cache)
    assert.equal(await restorePreparation(profile, home, stamp), false)
    await assert.rejects(stat(home), { code: 'ENOENT' })
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
})
