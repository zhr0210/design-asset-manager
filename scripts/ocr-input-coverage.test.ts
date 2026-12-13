import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {test} from 'node:test'
import sharp from 'sharp'
import {renderSystemPreview} from '../src/main/capture-intake/sharp-system-preview.adapter'
import {prepareVisualJpeg} from '../src/main/visual-ai/visual-preparation'
import {prepareOcrPreview,prepareOcrRegion} from '../src/main/ocr/ocr-input'

const cases=[
  {id:'small',w:3600,h:2400},
  {id:'long',w:800,h:9600},
  {id:'blank',w:3600,h:2400},
  {id:'faint',w:3600,h:2400},
  {id:'transparent',w:3600,h:2400},
  {id:'exif6',w:3600,h:2400}
]
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
const letters='<path fill="none" stroke-width="2" d="M0 1h13v16q0 6-6 6T1 17 M20 0v17q0 6 6 6t6-6V0 M40 0v23h13 M59 0l6 12 6-12M65 12v12"/>'

async function source(id:string,width:number,height:number) {
  const bg=id==='transparent'?'':'<rect width="100%" height="100%" fill="white"/>'
  const ink=id==='faint'?'#d3d3d3':'#111111'
  const line=`<g transform="translate(${width*.5-36} ${height*.9-12})" stroke="${ink}">${letters}</g>`
  const svg=`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${bg}${id==='blank'?'':line}</svg>`
  const input=sharp(Buffer.from(svg))
  return id==='exif6'?input.rotate(270).withMetadata({orientation:6}).png().toBuffer():input.png().toBuffer()
}

async function measure(bytes:Uint8Array) {
  const {data,info}=await sharp(bytes).greyscale().raw().toBuffer({resolveWithObject:true})
  let top=info.height,bottom=-1
  for(let i=0;i<data.length;i++)if(data[i]<244){
    const y=Math.floor(i/info.width)
    top=Math.min(top,y)
    bottom=Math.max(bottom,y)
  }
  return {width:info.width,height:info.height,inkHeight:Math.max(0,bottom-top+1),sha256:digest(bytes)}
}

for(const {id,w,h} of cases)test('same source · '+id+' · input coverage only',async()=>{
  const original=await source(id,w,h),before=digest(original)
  const preview=await renderSystemPreview(original,'png')
  const visual=await prepareVisualJpeg(preview,new AbortController().signal)
  const full=await prepareOcrPreview(preview)
  const region={left:30,top:85,width:40,height:10}
  const crop=await prepareOcrRegion(original,region)
  const low=await measure(visual.jpeg),detail=await measure(full),local=await measure(crop.data)
  const control=await prepareOcrRegion(original,{...region,top:0})
  assert.equal((await measure(control.data)).inkHeight,0,'an unrelated region must be clear')
  assert.equal(Math.max(low.width,low.height),1024)
  assert.equal(Math.max(detail.width,detail.height),1600)
  assert.deepEqual([local.width,local.height],[w*.4,h*.1])
  assert.equal(digest(original),before)
  if(id==='blank')assert.deepEqual([low.inkHeight,detail.inkHeight,local.inkHeight],[0,0,0])
  else {
    assert.ok(local.inkHeight>=23)
    assert.ok(local.inkHeight>detail.inkHeight&&local.inkHeight>low.inkHeight)
  }
  console.log(JSON.stringify({id,original:before,visual:low,full:detail,region:local,recognition:'NOT_RUN'}))
})
