import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { createWorkFileHandoffs } from '../src/main/work-mode/work-file-handoff'
import { validateWorkHandoff, type WorkHandoffRequest, type WorkImageTransform } from '../src/shared/contracts/work-media.contract'
import type { ActiveLibraryHost } from '../src/shared/contracts/active-library.contract'

const hash = (v: Uint8Array) => createHash('sha256').update(v).digest('hex')
const scope = {libraryIdentity:'library:edits',generation:'gen:1',setId:'set:1',assetId:'poster'}
const redaction = {kind:'redact' as const,x:10.6/100,y:8.3/80,width:23.5/100,height:29.9/80,color:'#152637'}
const mask:WorkImageTransform = {format:'png',quality:90,stripMetadata:true,annotations:[redaction]}
const request=(transform:WorkImageTransform=mask):WorkHandoffRequest=>({
  ...scope,kind:'processed-image',action:'prepare',imageTransform:transform,expectedSources:[{assetId:scope.assetId,revision:'r1'}]
})
const rgb=[21,38,55,255]
async function source(value:number) {
  const data=Buffer.alloc(100*80*4)
  for(let y=0;y<80;y++) for(let x=0;x<100;x++) {
    const inside=x>=10&&x<35&&y>=8&&y<39
    data.set(inside?[value,30,value^255,value]:[160,190,100,(x<7?0:255)],(y*100+x)*4)
  }
  return sharp(data,{raw:{width:100,height:80,channels:4}}).withExif({'IFD0':{ImageDescription:'hidden-note'}}).png().toBuffer()
}
async function withFiles(run:(ctx:Awaited<ReturnType<typeof fixture>>)=>Promise<void>) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dam-mask-'))
  try {await run(await fixture(path.join(dir,'handoffs')))}
  finally {await fs.rm(dir,{recursive:true,force:true})}
}
async function fixture(root:string) {
  const a=await source(250),b=await source(50)
  const state={bytes:a,revision:'r1',editedText:null as string|null,correctionAfterRead:false,ocrSha:hash(a),ocrRevision:4,preview:a,open:0}
  const generation=()=>'sha256:'+hash(state.bytes)
  const evidence=()=>({id:'ocr:test',assetId:'poster',assetRevision:'r1',sourceRef:'thumb:1',inputSha256:state.ocrSha,
    observation:{engine:'rapidocr-onnxruntime',version:'1.4.4',recipe:'rapidocr-preview-v1',threshold:.5,elapsedMs:7,width:100,height:80,
      modelSha256:{det:'a'.repeat(64),cls:'b'.repeat(64),rec:'c'.repeat(64)},blocks:[{text:'private words',confidence:.96,polygon:[[.11,.11],[.34,.11],[.34,.48],[.11,.48]]}]}})
  const host={
    inspect:()=>({state:'ready',identity:scope.libraryIdentity,generation:scope.generation}),
    readAssetContext:async()=>({assets:[{id:'poster',fileName:'July.png',revision:state.revision,thumbnailRef:'thumb:1'}]}),
    readWorkMedia:async()=>({sourceGeneration:generation(),sourceUrl:'',frames:[]}),
    readWorkMediaFile:async()=>({bytes:state.bytes,type:'image/png',sourceGeneration:generation()}),
    readPreview:async()=>state.preview,
    readOcr:async()=>{
      const result={evidence:evidence(),revision:state.ocrRevision,editedText:state.editedText}
      if(state.correctionAfterRead)state.editedText='confirmed change'
      return result
    }
  } as unknown as ActiveLibraryHost
  const files=createWorkFileHandoffs({root,host,open:async()=>{state.open++;return ''},trash:async()=>{}})
  const count=async()=>fs.readdir(root).then(v=>v.length,(error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return 0;throw error})
  return {files,state,a,b,root,count}
}

await test('fractional mask edges and alpha cannot retain any pixel or embedded thumbnail of the concealed content',()=>withFiles(async ({files,state,a,b})=>{
  const output=async()=>{
    const receipt=await files.prepare('review',request())
    return (await files.readFile(receipt.id)).bytes
  }
  const one=await output()
  state.bytes=b
  const two=await output()
  assert.notEqual(hash(a),hash(b))
  assert.equal(hash(one),hash(two),'only pixels touched by the mask changed in the two originals')
  const {data,info}=await sharp(one).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  assert.deepEqual([info.width,info.height],[100,80])
  for(const [x,y] of [[10,8],[34,38],[18,17],[10,38],[34,8]])assert.deepEqual([...data.subarray((y*100+x)*4,(y*100+x+1)*4)],rgb)
  assert.equal(data[3],0)
  assert.deepEqual([...data.subarray((8*100+9)*4,(8*100+10)*4)],[160,190,100,255])
  const meta=await sharp(one).metadata()
  assert.equal(meta.exif,undefined)
  assert.equal(meta.xmp,undefined)
  assert.equal(meta.iptc,undefined)
  assert.equal(meta.pages??1,1)
  assert.equal(Buffer.from(one).includes('hidden-note'),false)
}))
await test('mask delivery refuses hidden metadata, text payloads and out-of-canvas rectangles',async()=>{
  for(const change of [{stripMetadata:false},{annotations:[{...redaction,text:'private words'}]},
    {annotations:[{...redaction,x:1,width:1e-9}]},{annotations:[{...redaction,x:-.001}]},
    {annotations:[{...redaction,color:'#00000000'}]},{annotations:[{...redaction,kind:'unknown'}]}]){
    assert.throws(()=>validateWorkHandoff(request({...mask,...change} as WorkImageTransform)))
  }
})

await test('source-coordinate masking precedes rotation, mirror, crop and resize, preview creates no retained copy',()=>withFiles(async ({files,state,a,b,count})=>{
  const edit={...mask,rotation:90 as const,mirror:true,crop:{x:0,y:0,width:.75,height:.5},resize:{fit:'inside' as const,width:30,height:30}}
  const input=request(edit)
  const review=await files.reviewImage('review',input)
  assert.equal(await count(),0)
  assert.equal(state.open,0)
  assert.deepEqual([review.image.width,review.image.height],[30,25])
  assert.equal(review.sourceSha256,hash(a))
  assert.match(review.digest,/^[a-f0-9]{64}$/)
  const receipt=await files.prepare('review',{...input,reviewDigest:review.digest})
  assert.equal(receipt.sha256,review.sha256)
  const file=await files.readFile(receipt.id),decoded=await sharp(file.bytes).ensureAlpha().raw().toBuffer()
  assert.deepEqual([...decoded.subarray((10*30+11)*4,(10*30+11)*4+4)],rgb)
  assert.notDeepEqual([...decoded.subarray((21*30+24)*4,(21*30+24)*4+4)],rgb)
  await assert.rejects(files.prepare('review',{...request({...edit,mirror:false}),reviewDigest:review.digest}),/预览|核对/)
  state.bytes=b
  await assert.rejects(files.prepare('review',{...input,reviewDigest:review.digest}),/预览|核对/)
  const second=await files.reviewImage('review',input)
  assert.notEqual(second.digest,review.digest)
  assert.equal(second.sha256,receipt.sha256)
  state.revision='r2'
  await assert.rejects(files.reviewImage('review',input),/版本|核对/)
  assert.equal(await count(),1)
}))

await test('OCR guidance requires the exact unchanged preview and is checked after rendering, manual redaction stays available',()=>withFiles(async({files,state,root,count})=>{
  const plain=request({format:'png',stripMetadata:true,quality:90})
  const preview=await files.reviewImage('review',plain)
  assert.equal(preview.positions?.blocks.length,1)
  const guided=request({...mask,ocr:{evidenceId:'ocr:test',revision:4}})
  const valid=await files.reviewImage('review',guided)
  const prepared=await files.prepare('review',{...guided,reviewDigest:valid.digest})
  const record=await fs.readFile(path.join(root,prepared.id.slice(8),'receipt.json'),'utf8')
  assert.doesNotMatch(record,/private words|hidden-note/)
  state.editedText='changed'
  assert.equal((await files.reviewImage('review',plain)).positions,undefined)
  await assert.rejects(files.prepare('review',{...guided,reviewDigest:valid.digest}),/文字|核对/)
  await assert.rejects(files.readFile(prepared.id),/文字|核对/)
  state.editedText=null
  state.ocrRevision++
  await assert.rejects(files.reviewImage('review',guided),/文字|核对/)
  state.ocrRevision=4
  state.ocrSha='9'.repeat(64)
  assert.equal((await files.reviewImage('review',plain)).positions,undefined)
  await assert.rejects(files.prepare('review',guided),/文字|核对/)
  state.ocrSha=hash(state.preview)
  state.correctionAfterRead=true
  await assert.rejects(files.prepare('review',guided),/文字|核对/)
  assert.equal(await count(),1)
  await files.prepare('review',request())
  assert.equal(await count(),2)
}))

await test('a full page of 100 reviewed masks can be prepared, listed, read and reopened',()=>withFiles(async({files})=>{
  const annotations=Array.from({length:100},(_,i)=>({...redaction,x:(i%10)/10,y:Math.floor(i/10)/10,width:0.095,height:0.095}))
  const edit=request({...mask,annotations})
  assert.throws(()=>validateWorkHandoff(request({...mask,annotations:[...annotations,redaction]})),/100/)
  const review=await files.reviewImage('review',edit)
  const prepared=await files.prepare('review',{...edit,reviewDigest:review.digest})
  assert.equal(prepared.processing?.transform.annotations?.length,100)
  assert.equal(prepared.processing?.sourceSha256,review.sourceSha256)
  const restored=(await files.list(scope))[0]
  assert.equal(restored.sha256,review.sha256)
  assert.deepEqual(restored.processing,prepared.processing)
  assert.equal(hash((await files.readFile(prepared.id)).bytes),review.sha256)
  assert.equal((await files.openExisting('review',prepared.id)).id,prepared.id)
}))
