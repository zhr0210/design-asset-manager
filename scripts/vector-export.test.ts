import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import sharp from 'sharp'
import type {ActiveLibraryHost} from '../src/shared/contracts/active-library.contract'
import {createVectorController} from '../src/main/image-tools/vector-controller'
import {publishVector} from '../src/main/image-tools/vector-export'
import {tracePixels} from '../src/main/image-tools/trace-pixels'

const options={colors:4,detail:'balanced',denoise:false} as const
const scope={libraryIdentity:'library:one',generation:'g1',assetId:'poster'}
const request=()=>({...scope,source:'original' as const,sourceRevision:'r1',options,requestId:randomUUID()})
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
const document=tracePixels({width:18,height:19,data:Buffer.alloc(18*19*4,255)},options)

async function setup(directory:string) {
  const body=await sharp({create:{width:18,height:19,channels:4,background:'white'}}).png().toBuffer()
  const preview=await sharp(body).resize(8,8).png().toBuffer()
  const model={
    data:body,preview,revision:'r1',generation:'g1',identity:'original:1',dir:directory as string|undefined,
    stale:false,unsafe:false,now:1000,readOriginals:0,selected:0,hold:false,release:()=>{},switched:false
  }
  const host={
    readVectorStatus:async()=>({schemaVersion:18,sessionToken:'session-a',outcome:'absent'}),
    inspect:()=>({state:'ready',identity:scope.libraryIdentity,generation:model.generation}),
    readAssetContext:async()=>({schemaVersion:18,assets:[{id:scope.assetId,title:'../海报:01',fileName:'one.png',
      fileType:'png',thumbnailRef:'preview1',revision:model.revision}]}),
    readManagedOriginal:async()=>{
      model.readOriginals++
      if (model.stale) throw Error('changed')
      return {identity:model.identity,bytes:model.data}
    },
    readPreview:async()=>model.preview
  } as unknown as ActiveLibraryHost
  const controller=createVectorController({host,now:()=>model.now,chooseFolder:async()=>{
    model.selected++
    if (model.switched) model.generation='g2'
    return model.dir
  },generate:async(bytes,_options,signal)=>{
    if (model.hold) await new Promise<void>(resolve=>{model.release=resolve;signal.addEventListener('abort',()=>resolve(),{once:true})})
    return {document:model.unsafe?document.replace('<path','<script/><path'):document,
      before:bytes,after:body,sourceWidth:18,sourceHeight:19}
  }})
  return {body,model,controller,host}
}

test('workspace review is immutable, scoped, expires and never falls back to preview',async()=>{
  const {model,controller}=await setup('')
  const owner='client:b'
  await assert.rejects(controller.prepare(owner,{...request(),bytes:Buffer.from('x')} as never))
  await assert.rejects(controller.prepare(owner,{...request(),sourceRevision:'r0'}))
  model.stale=true
  await assert.rejects(controller.prepare(owner,request()))
  model.stale=false
  const review=await controller.prepare(owner,request())
  assert.equal(review.digest,digest(Buffer.from(document)))
  assert.equal(review.source,'original')
  assert.equal(review.nodes,4)
  assert.doesNotMatch(review.fileName,/[/\\:]/)
  assert.equal('document' in review,false)
  await assert.rejects(controller.export('client:a',review.receipt))
  const download=await controller.export(owner,review.receipt)
  assert.equal(download.kind,'download')
  if (download.kind==='download') assert.equal(Buffer.from(download.bytes).toString(),document)
  assert.equal(model.selected,0)
  model.data=Buffer.from(model.data)
  model.data[33]^=1
  await assert.rejects(controller.export(owner,review.receipt))
  const reads=model.readOriginals
  const next=await controller.prepare(owner,{...request(),source:'preview'})
  assert.equal(model.readOriginals,reads)
  model.preview=Buffer.from('different')
  await assert.rejects(controller.export(owner,next.receipt))
  model.unsafe=true
  await assert.rejects(controller.prepare(owner,request()))
  model.unsafe=false
  const soon=await controller.prepare(owner,request())
  model.now+=301_000
  await assert.rejects(controller.export(owner,soon.receipt))
})

test('cancel in flight, replace review and revoke workspace without resurrecting an older receipt',async()=>{
  const {model,controller}=await setup('')
  const r=request()
  model.hold=true
  const work=controller.prepare('main',r)
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(controller.active())
  await assert.rejects(controller.prepare('client:b',request()),/稍后|正在/)
  controller.cancel('client:b',r.requestId)
  assert.ok(controller.active())
  controller.cancel('main',r.requestId)
  await assert.rejects(work,/取消|变化/)
  model.hold=false
  const first=await controller.prepare('main',request())
  const second=await controller.prepare('main',request())
  await assert.rejects(controller.export('main',first.receipt))
  controller.discardOwner('main')
  await assert.rejects(controller.export('main',second.receipt))
  const third=await controller.prepare('main',request())
  controller.invalidate()
  await assert.rejects(controller.export('main',third.receipt))
  assert.equal(model.selected,0)
})

test('desktop export is non-destructive, cancellable and rechecks after the chooser',async t=>{
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'vector-export-')))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const {model,controller,body}=await setup(dir)
  const {receipt,fileName}=await controller.prepare('main',request())
  model.dir=undefined
  assert.deepEqual(await controller.export('main',receipt),{kind:'cancelled'})
  model.dir=dir
  assert.equal((await controller.export('main',receipt)).kind,'saved')
  const destination=path.join(dir,fileName)
  assert.equal(await fs.readFile(destination,'utf8'),document)
  await fs.writeFile(destination,'unrelated')
  await assert.rejects(controller.export('main',receipt),/同名/)
  assert.equal(await fs.readFile(destination,'utf8'),'unrelated')
  model.switched=true
  await assert.rejects(controller.export('main',receipt),/变化|失效/)
  assert.deepEqual(await fs.readdir(dir),[fileName])
  assert.equal(digest(model.data),digest(body))
})

test('aborted or interrupted publication leaves no incomplete file, respects collisions and managed directories',async t=>{
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'vector-output-')))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const name='clean.svg'
  const target=path.join(dir,name)
  await assert.rejects(publishVector(dir,'../outside.svg',document,async()=>{}))
  await assert.rejects(publishVector(dir,name,document,async()=>{
    assert.ok((await fs.readdir(dir)).some(f=>f.endsWith('.part')))
    throw Error('no longer active')
  }),/no longer active/)
  assert.deepEqual(await fs.readdir(dir),[])
  await assert.rejects(publishVector(dir,name,document,async()=>{await fs.writeFile(target,'racer',{flag:'wx'})}),/同名/)
  assert.deepEqual(await fs.readdir(dir),[name])
  assert.equal(await fs.readFile(target,'utf8'),'racer')
  await fs.mkdir(path.join(dir,'.dam'))
  await fs.writeFile(path.join(dir,'.dam','library.manifest.json'),'{}')
  const inner=path.join(dir,'Originals')
  await fs.mkdir(inner)
  await assert.rejects(publishVector(inner,name,document,async()=>{}))
  assert.deepEqual(await fs.readdir(inner),[])
})

test('same-length edits to a staged file during final source verification are never published',async t=>{
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'vector-change-')))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  await assert.rejects(publishVector(dir,'clean.svg',document,async()=>{
    const [stage]=await fs.readdir(dir)
    await fs.writeFile(path.join(dir,stage),document.replace('#ffffff','#202020'))
  }))
  assert.deepEqual(await fs.readdir(dir),[])
})

test('a cleanup failure after publication reports the existing export and retained staging',async t=>{
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'vector-retained-')))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const unlink=fs.unlink
  const intercepted=t.mock.method(fs,'unlink',async (file: string)=>{
    if(file.endsWith('.part'))throw Error('busy')
    return unlink(file)
  })
  const {controller}=await setup(dir)
  const review=await controller.prepare('main',request())
  const outcome=await controller.export('main',review.receipt)
  intercepted.mock.restore()
  assert.deepEqual(outcome,{kind:'saved',fileName:review.fileName,cleanupPending:true})
  assert.equal(await fs.readFile(path.join(dir,review.fileName),'utf8'),document)
})

test('intake is bound to the reviewing workspace, acknowledges only confirmed outcomes and survives a lost reply',async()=>{
  const {controller,host,model}=await setup('')
  const owner='client:b'
  const input=request()
  const review=await controller.prepare(owner,input)
  assert.equal(review.schemaVersion,18)
  const receipt=review.receipt
  const save={receipt,allowUpgrade:true}
  let started!:()=>void,release!:()=>void
  const sending=new Promise<void>(resolve=>{started=resolve})
  const outstanding=new Promise<void>(resolve=>{release=resolve})
  const writes:Parameters<ActiveLibraryHost['saveVector']>[0][]=[]
  let committed=false
  host.saveVector=async value=>{
    writes.push(value)
    started()
    await outstanding
    committed=true
    throw Error('REPLY_LOST')
  }
  host.readVectorStatus=async(_scope,id)=>committed && id===writes[0]?.requestId?
    {schemaVersion:19,sessionToken:'session-a',outcome:'saved',assetId:'vector-1',digest:review.digest}:
    {schemaVersion:18,sessionToken:'session-a',outcome:'absent'}
  await assert.rejects(controller.save('client:other',save))
  await assert.rejects(controller.save(owner,{...save,document:'invalid'} as never))
  await assert.rejects(controller.save(owner,{...save,allowUpgrade:false}),/升级/)
  await assert.rejects(async()=>controller.status('main',{receipt}))
  assert.equal(writes.length,0)
  const write=controller.save(owner,save)
  await sending
  const inFlight=await controller.status(owner,{receipt}).catch(()=>undefined)
  release()
  await assert.rejects(write,/REPLY_LOST/)
  assert.notEqual(inFlight?.outcome,'absent','A write in progress cannot be reported as absent')
  const checked=await controller.status(owner,{receipt})
  assert.deepEqual(checked,{outcome:'saved',assetId:'vector-1'})
  assert.equal(writes.length,1)
  const [accepted]=writes
  assert.notEqual(accepted.requestId,receipt)
  assert.notEqual(accepted.requestId,input.requestId)
  assert.equal(accepted.document,document)
  assert.equal(accepted.sessionToken,'session-a')
  assert.equal(accepted.sourceHash,digest(model.data))
  assert.equal(accepted.expectedSchemaVersion,18)
  model.now+=310000
  assert.deepEqual(await controller.status(owner,{receipt}),checked)
  await assert.rejects(controller.save(owner,save))
  host.readVectorStatus=async()=>({schemaVersion:19,sessionToken:'another-session',outcome:'saved',
    assetId:'vector-1',digest:review.digest})
  await assert.rejects(controller.status(owner,{receipt}))
})

test('stored SVG read exposes only metadata and checks the bytes again at delivery',async t=>{
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-stored-vector-')))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const {controller,host,model}=await setup(dir)
  const key={...scope,revision:'r1'}
  const bytes=Buffer.from(document),fileName='Ink.svg'
  const info={kind:'vector-trace' as const,version:1 as const,sourceAssetId:'ink-source',sourceRevision:'r0',sourceTitle:'Ink',
    source:'original' as const,sourceHash:digest(model.data),options,previewGeneration:'preview1',
    digest:digest(bytes),previewDigest:digest(model.preview)}
  let reads=0
  host.readStoredVector=async input=>{
    assert.deepEqual(input,key)
    return {info,bytes:++reads===4?Buffer.from('unexpected'):bytes,fileName}
  }
  assert.deepEqual(await controller.stored(key),{info,fileName,bytes:bytes.length})
  const request={...key,digest:info.digest}
  const downloaded=await controller.exportStored('client:b',request)
  assert.equal(downloaded.kind,'download')
  if (downloaded.kind==='download') assert.deepEqual(Buffer.from(downloaded.bytes),bytes)
  await assert.rejects(controller.exportStored('main',request),/变化/)
  assert.deepEqual(await fs.readdir(dir),[])
  await assert.rejects(controller.exportStored('client:b',{...request,digest:'c'.repeat(64)}))
  assert.equal((await controller.exportStored('main',request)).kind,'saved')
  assert.deepEqual(await fs.readFile(path.join(dir,fileName)),bytes)
})
