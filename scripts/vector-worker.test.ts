import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {build} from 'esbuild'
import {mkdtemp,rm} from 'node:fs/promises'
import path from 'node:path'
import {prepareRaster} from '../src/main/image-tools/trace-raster'
import {runVectorWorker} from '../src/main/image-tools/vector-worker-port'
import {verifyVector} from '../src/main/image-tools/vector-document'

const options={colors:8,detail:'balanced',denoise:false} as const
const png=()=>sharp({create:{width:128,height:192,channels:4,background:'#35b489'}}).png().toBuffer()

test('input oriented, bounded and never enlarged, and noise removal only when asked',async()=>{
  const jpeg=await sharp({create:{width:50,height:2000,channels:3,background:'#09e'}}).withMetadata({orientation:6}).jpeg().toBuffer()
  const frame=await prepareRaster(jpeg)
  assert.deepEqual([frame.sourceWidth,frame.sourceHeight,frame.width,frame.height],[2000,50,1024,26])
  assert.equal(frame.data.length,frame.width*frame.height*4)
  const raw=Buffer.alloc(20*20*4,255)
  raw.writeUInt32BE(0x000000ff,84)
  const source=await sharp(raw,{raw:{width:20,height:20,channels:4}}).png().toBuffer()
  const clean=await prepareRaster(source,true)
  assert.equal(clean.data[84],255)
  assert.deepEqual((await prepareRaster(source)).data,raw)
  for(const invalid of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),Buffer.alloc(33*1024**2),Buffer.from('x')]){
    await assert.rejects(prepareRaster(invalid))
  }
})
test('isolated worker only yields a validated document and two safe raster previews, respects deadlines and cancellation',async()=>{
  const outdir=await mkdtemp('dist-temp/vector-worker-')
  try {
    const outfile=path.resolve(outdir,'vector-worker.cjs')
    await build({entryPoints:['src/main/image-tools/vector-worker.ts'],bundle:true,format:'cjs',platform:'node',outfile,packages:'external'})
    const source=await png()
    const abort=new AbortController()
    const result=await runVectorWorker(outfile,source,options,abort.signal)
    assert.deepEqual(verifyVector(result.document),{width:128,height:192,paths:1,nodes:4,bytes:result.document.length})
    for(const bytes of [result.before,result.after]){
      const m=await sharp(bytes).metadata()
      assert.deepEqual([m.width,m.height,m.format],[128,192,'png'])
    }
    await assert.rejects(runVectorWorker(outfile,Buffer.from('x'),options,abort.signal),/无法|格式/)
    await assert.rejects(runVectorWorker(outfile,source,options,abort.signal,1),/超时/)
    const work=runVectorWorker(outfile,source,options,abort.signal)
    abort.abort()
    await assert.rejects(work,/取消/)
    await assert.rejects(runVectorWorker(outfile,source,options,abort.signal),/取消/)
  } finally { await rm(outdir,{recursive:true,force:true}) }
})
