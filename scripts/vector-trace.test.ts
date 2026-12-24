import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import {tracePixels} from '../src/main/image-tools/trace-pixels'
import {verifyVector, MAX_VECTOR_BYTES} from '../src/main/image-tools/vector-document'
import {validateTraceOptions} from '../src/shared/contracts/vector-trace.contract'

const pixel={colors:8,detail:'pixel',denoise:false} as const
function fixture(width=21,height=19) {
  const data=Buffer.alloc(width*height*4)
  const put=(x:number,y:number,c:number)=>data.writeUInt32BE(c,(y*width+x)*4)
  for(let y=1;y<height-1;y++) for(let x=1;x<width-1;x++){
    if(x<11 && (x<4||x>=8||y<5||y>=14)) put(x,y,0x145864ff)
    if(x>12 && y>12) put(x,y,0xe0204180)
  }
  put(12,12,0xe0204180)
  put(11,11,0xe0204180)
  return {width,height,data}
}
test('closed paths preserve holes, border, diagonal islands and translucent colors at pixel detail',async()=>{
  const image=fixture()
  const source=Buffer.from(image.data)
  const document=tracePixels(image,pixel)
  assert.equal(document,tracePixels(image,pixel))
  const {nodes,paths,width,height}=verifyVector(document)
  assert.equal(paths,2)
  assert.equal(nodes,20)
  assert.deepEqual([width,height],[image.width,image.height])
  assert.match(document,/fill-rule="evenodd"/)
  assert.match(document,/id="shape-1"/)
  assert.doesNotMatch(document,/<image|<script|style|<use|url\(|data:|href|foreignObject/i)
  const pixels=await sharp(Buffer.from(document)).ensureAlpha().raw().toBuffer()
  for(let i=0;i<source.length;i++) assert.ok(Math.abs(source[i]-pixels[i])<=2,'channel '+i)
  assert.deepEqual(image.data,source)
})
test('strict output grammar bounds work, geometry, paints and namespaces before any preview',()=>{
  const safe=tracePixels(fixture(),pixel)
  const unsafe=[
    safe.replace('<svg','<?xml version="1.0"?><!DOCTYPE svg><svg'),
    safe.replace('<path','<script/><path'),safe.replace('<path','<image href="resource"/><path'),
    safe.replace('shape-2','shape-1'),safe.replace('shape-1','shape-1" onclick="go'),
    safe.replace('xmlns=','xmlns:a='),safe.replace('fill="#','fill="url(#'),
    safe.replace('M','M-1 '),safe.replace('M','M99999 '),safe.replace('M','M1e9 '),
    safe.replace('M','MNaN '),safe.replace('Z',''),safe.replace('Z','Z l1 1'),
    safe.replace(/d="M[^"]+"/,'d="M0 0L1 1Z"'),safe+'\n<svg/>',
    safe.replace(/d="M[^"]+"/,'d="M0 0'+'L1 1L1 2L2 2'.repeat(17000)+'Z"'),
    safe.replace('Z','Z\u0000'),safe+' '.repeat(MAX_VECTOR_BYTES)
  ]
  for(const [i,raw] of unsafe.entries()){
    assert.notEqual(raw,safe,'mutation '+i)
    assert.throws(()=>verifyVector(raw),'mutation '+i)
  }
})
test('bounded palettes, simplification and trace input guards',()=>{
  assert.deepEqual(validateTraceOptions(pixel),pixel)
  for(const options of [undefined,null,{...pixel,colors:17},{...pixel,detail:'other'},{...pixel,colors:2.1},{...pixel,path:''},{...pixel,denoise:1}]){
    assert.throws(()=>validateTraceOptions(options))
  }
  const image=fixture()
  assert.throws(()=>tracePixels({...image,width:2048},pixel))
  assert.throws(()=>tracePixels({...image,data:Buffer.alloc(0)},pixel))
  assert.throws(()=>tracePixels({...image,data:Buffer.alloc(image.data.length)},pixel),/透明|可见/)
  const full=Buffer.alloc(640*640*4,255)
  for(let i=0;i<640*640;i++) if((i+Math.floor(i/640))%2) full[i*4+3]=0
  assert.throws(()=>tracePixels({width:640,height:640,data:full},pixel),/复杂/)
  const ellipse=Buffer.alloc(80*80*4)
  for(let i=0;i<6400;i++)if(Math.hypot(i%80-40,Math.floor(i/80)-40)<32)ellipse.writeUInt32BE(0x029edaff,i*4)
  const circle={width:80,height:80,data:ellipse}
  const nodes=(detail:'pixel'|'balanced'|'smooth')=>verifyVector(tracePixels(circle,{...pixel,detail})).nodes
  assert.ok(nodes('pixel')>nodes('balanced')&&nodes('balanced')>nodes('smooth'))
})
test('solid colors touching the viewport remain separate editable paths up to the configured limit',()=>{
  const image={width:32,height:20,data:Buffer.alloc(32*20*4)}
  for(let y=0;y<20;y++)for(let x=0;x<32;x++)image.data.writeUInt32BE([0xff215bff,0x006655ff,0x123456ff,0xabcdefff][x>>3],4*(y*32+x))
  assert.equal(verifyVector(tracePixels(image,pixel)).paths,4)
  assert.equal(verifyVector(tracePixels(image,{...pixel,colors:2})).paths,2)
})

import {flatArt,sampleShape,compareTracing} from './test-support/vector-fixtures.mjs'

test('adjacent opaque fills must not punch a translucent hole through the illustration',async()=>{
  const image=sampleShape(flatArt.landscape)
  const svg=tracePixels(image,{...pixel,detail:'balanced'})
  const result=await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer()
  const measured=compareTracing(image,result)
  assert.equal(measured.tracedHoles,measured.holes)
  assert.equal(result[(76*image.width+198)*4+3],255)
})

test('substantial flat colors control simplified paths without remapping isolated noise across alpha bands',async()=>{
  const expected=sampleShape(flatArt.swatches)
  const input=sampleShape(flatArt.swatches,true)
  const output=tracePixels(input,{...pixel,detail:'balanced'})
  const measured=compareTracing(expected,await sharp(Buffer.from(output)).ensureAlpha().raw().toBuffer())
  assert.equal(measured.tracedHoles,0)
  assert.equal(measured.contourPercent,0)
  assert.equal(verifyVector(output).paths,4)
  const mark=tracePixels(sampleShape(flatArt.mark),{...pixel,detail:'balanced'})
  assert.equal(verifyVector(mark).paths,1,'anti-aliased edges should not become dozens of paint fragments')
})

test('texture, ramps and tiny symbols stay bounded, with no promises of photo or type fidelity',()=>{
  const buffer=Buffer.alloc(512*512*4)
  let seed=46831
  for(let i=0;i<512*512;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    buffer.writeUInt32BE((seed|255)>>>0,i*4)
  }
  const options={...pixel,detail:'balanced'} as const
  assert.throws(()=>tracePixels({width:512,height:512,data:buffer},options),/复杂/)
  const image=Buffer.alloc(128*128*4,255)
  for(let y=0;y<128;y++) for(let x=0;x<128;x++) {
    const index=4*(y*128+x)
    image[index]=2*x
    image[index+1]=2*y
    if(y>=63 && y<=68 && x>=60 && x<64 && (y%2 || x===60)) image.writeUInt32BE(255,index)
  }
  const reduced=verifyVector(tracePixels({width:128,height:128,data:image},options))
  assert.ok(reduced.paths>1 && reduced.paths<=8 && reduced.nodes<50000)
})
