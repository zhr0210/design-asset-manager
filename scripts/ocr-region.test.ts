import assert from 'node:assert/strict'
import {test} from 'node:test'
import sharp from 'sharp'
import {createOcrController} from '../src/main/ocr/ocr-controller'
import type {ActiveLibraryHost} from '../src/shared/contracts/active-library.contract'
import type {OcrObservation} from '../src/shared/contracts/asset-ocr.contract'

const scope={libraryIdentity:'paper',generation:'current',assetIds:['poster']}
const region={left:0,top:50,width:100,height:50}
const observation:OcrObservation={engine:'rapidocr-onnxruntime',version:'1.4.4',recipe:'rapidocr-preview-v1',
  modelSha256:{det:'a'.repeat(64),cls:'b'.repeat(64),rec:'c'.repeat(64)},width:420,height:1200,elapsedMs:12,threshold:.5,
  blocks:[{text:'PIER 09',confidence:.91,polygon:[[0,0],[1,0],[1,1],[0,1]]}]}
async function setup(){
  const bytes=await sharp({create:{width:2400,height:420,channels:4,background:'#0022dd'}})
    .composite([{input:{create:{width:1200,height:420,channels:4,background:'#ff2200'}},left:1200,top:0}])
    .withMetadata({orientation:6}).png().toBuffer()
  const preview=await sharp(bytes).rotate().resize(280,1600).webp().toBuffer()
  let result=observation,revision='rev1',fingerprint='runtime A'
  let runs=0,writes=0,reads=0,permits=0,releases=0
  let job=async()=>result
  const host={
    inspect:()=>({state:'ready',identity:'paper',generation:'current'}),
    readAssetContext:async()=>({schemaVersion:20,assets:[{id:'poster',revision,thumbnailRef:'thumb',fileType:'png'}]}),
    readOcr:async()=>({revision:6,sessionToken:'session',evidence:{id:'original'},editedText:'KEEP',requiresUpgrade:false}),
    readPreview:async()=>preview,
    readManagedOriginal:async(id:string,rev:string,ref:string)=>{
      reads++
      assert.deepEqual([id,rev,ref],['poster','rev1','thumb'])
      return {bytes,identity:'original'}
    },
    beginBasicRequest:async()=>{writes++;throw Error('preflight rejected')},
    commitOcr:async()=>{writes++;throw Error('partial evidence must never be committed')}
  } as unknown as ActiveLibraryHost
  const c=createOcrController({host,changed:()=>{writes++},
    reserve:async()=>{permits++;return {release(){releases++}}},
    runtime:{configure:async()=>{},current:async()=>({fingerprint,label:'Controlled OCR',run:async input=>{
      runs++
      const img=sharp(input),info=await img.metadata()
      assert.deepEqual([info.width,info.height,info.orientation,info.hasAlpha],[420,1200,undefined,false])
      const pixel=await img.resize(1,1).raw().toBuffer()
      assert.ok(pixel[0]>248&&pixel[2]<5,'expected the bottom of the oriented original')
      return job()
    }})}})
  const prepare=()=>c.prepare({...scope,region},'desktop')
  return {c,prepare,get counts(){return {runs,writes,reads,permits,releases}},
    change:()=>{revision='rev2'},swap:()=>{fingerprint='runtime B'},
    empty:()=>{result={...result,blocks:[]}},set job(f:()=>Promise<OcrObservation>){job=f}}
}

test('an explicit partial read is from the oriented original, returned just once to its owner and never indexed',async()=>{
  const f=await setup()
  const plan=await f.prepare()
  assert.equal(plan.requiresUpgrade,false)
  assert.deepEqual(plan.region,region)
  assert.equal(f.counts.reads,0,'do not open an original at review time')
  await assert.rejects(f.c.run(plan.receipt,'other'),/OCR_SCOPE_EXPIRED/)
  const result=await f.c.run(plan.receipt,'desktop')
  assert.equal(result.state,'completed')
  assert.equal(result.supplement?.text,'PIER 09')
  assert.equal(result.supplement?.revision,6)
  assert.equal(result.supplement?.evidenceId,'original')
  assert.equal(result.supplement?.assetRevision,'rev1')
  assert.deepEqual(result.supplement?.region,region)
  assert.equal((await f.c.status()).job?.supplement,undefined)
  await assert.rejects(f.c.run(plan.receipt,'desktop'),/OCR_SCOPE_EXPIRED/)
  assert.deepEqual(f.counts,{runs:1,writes:0,reads:1,permits:1,releases:1})
})

test('empty, failed, stale and interrupted regions cannot override the whole text or leave the queue held',async()=>{
  const f=await setup()
  const run=async()=>f.c.run((await f.prepare()).receipt,'desktop')
  f.empty()
  assert.equal((await run()).supplement?.text,'')
  f.job=async()=>{throw Error('synthetic failure')}
  const failed=await run()
  assert.equal(failed.state,'failed')
  assert.equal(failed.supplement,undefined)
  let resume!:(o:OcrObservation)=>void,notify!:()=>void
  const started=new Promise<void>(resolve=>notify=resolve)
  f.job=()=>new Promise(resolve=>{resume=resolve;notify()})
  const plan=await f.prepare()
  const pending=f.c.run(plan.receipt,'desktop')
  await started
  f.c.cancel(plan.receipt,'desktop')
  resume(observation)
  assert.equal((await pending).state,'cancelled')
  f.job=async()=>{f.change();return observation}
  const changed=await run()
  assert.equal(changed.supplement,undefined)
  assert.equal(changed.state,'failed')
  assert.deepEqual(f.counts,{runs:4,writes:0,reads:4,permits:4,releases:4})
})

test('validate bounded regions and one current member before requesting any bytes',async()=>{
  const f=await setup()
  for(const invalid of [null,{}, {...region,width:0},{...region,left:-1},{...region,top:51},{...region,height:1.2},
    {...region,top:0,height:100},{...region,extra:'hidden'}]){
    await assert.rejects(f.c.prepare({...scope,region:invalid} as any),/OCR_INPUT_INVALID/)
  }
  await assert.rejects(f.c.prepare({...scope,assetIds:['poster','another'],region}),/OCR_INPUT_INVALID/)
  assert.deepEqual(f.counts,{runs:0,writes:0,reads:0,permits:0,releases:0})
})

test('cancel a pending review by receipt and release resources on model drift or preflight rejection',async()=>{
  const f=await setup()
  const a=await f.c.prepare(scope,'desktop')
  f.c.cancel(a.receipt,'other')
  assert.equal(f.counts.releases,0)
  f.c.cancel(a.receipt,'desktop')
  assert.equal(f.counts.releases,1)
  await assert.rejects(f.c.run(a.receipt,'desktop'),/OCR_SCOPE_EXPIRED/)
  const b=await f.c.prepare(scope)
  f.swap()
  await assert.rejects(f.c.run(b.receipt),/OCR_MODEL_CHANGED/)
  assert.equal(f.counts.releases,2)
  const p=await f.c.prepare(scope)
  await assert.rejects(f.c.run(p.receipt),/preflight rejected/)
  assert.deepEqual(f.counts,{runs:0,writes:1,reads:0,permits:3,releases:3})
  assert.equal(f.c.backgroundAvailability().busy,false)
})

test('retiring a viewing client revokes its own pending review and suppresses late private results',async()=>{
  const f=await setup()
  const first=await f.prepare()
  f.c.cancelOwner('unrelated')
  assert.equal(f.counts.releases,0)
  f.c.cancelOwner('desktop')
  assert.equal(f.counts.releases,1)
  await assert.rejects(f.c.run(first.receipt,'desktop'),/OCR_SCOPE_EXPIRED/)
  const second=await f.prepare()
  let finish!:(o:OcrObservation)=>void,started!:()=>void
  const processing=new Promise<void>(resolve=>started=resolve)
  f.job=()=>new Promise(resolve=>{finish=resolve;started()})
  const pending=f.c.run(second.receipt,'desktop')
  await processing
  assert.equal((await f.c.status()).job,null,'a partial read must never look like a whole-image job')
  f.c.cancelOwner('desktop')
  finish(observation)
  const result=await pending
  assert.equal(result.state,'cancelled')
  assert.equal(result.supplement,undefined)
  assert.equal(f.counts.releases,2)
  assert.equal(f.counts.writes,0)
  assert.equal((await f.c.status()).job,null)
})
