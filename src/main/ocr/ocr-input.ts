import type {OcrRegion} from '../../shared/contracts/asset-ocr.contract'
import sharp from 'sharp'

/** The same rapidocr-preview-v1 bytes are needed at recognition and mask review. */
export async function prepareOcrPreview(bytes:Uint8Array) {
  if(bytes.byteLength>32*1024*1024) throw Error('OCR_INPUT_INVALID')
  const preview=await sharp(bytes,{limitInputPixels:40_000_000}).rotate()
    .resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true})
    .flatten({background:'#fff'}).png().toBuffer()
  if(preview.length>16*1024*1024) throw Error('OCR_INPUT_INVALID')
  return preview
}

export function reviewOcrRegion(value:unknown):OcrRegion {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==4) throw Error('OCR_INPUT_INVALID')
  const {left,top,width,height}=value as OcrRegion
  if(![left,top,width,height].every(Number.isSafeInteger)||left<0||top<0||width<1||height<1||
    left+width>100||top+height>100||width*height===10000) throw Error('OCR_INPUT_INVALID')
  return {left,top,width,height}
}

/** Percentages refer to the oriented image, as seen in the inspector. */
export async function prepareOcrRegion(bytes:Uint8Array,area:OcrRegion) {
  if(bytes.byteLength>32*1024*1024)throw Error('OCR_INPUT_INVALID')
  const image=sharp(bytes,{limitInputPixels:40_000_000,failOn:'error'})
  const meta=await image.metadata()
  if(!meta.width||!meta.height||!['png','jpeg','webp'].includes(meta.format??'')||(meta.pages??1)>1)
    throw Error('OCR_REGION_UNSUPPORTED')
  const swap=(meta.orientation??1)>=5
  const w=swap?meta.height:meta.width,h=swap?meta.width:meta.height
  const left=Math.floor(w*area.left/100),top=Math.floor(h*area.top/100)
  const crop={left,top,width:Math.ceil(w*(area.left+area.width)/100)-left,height:Math.ceil(h*(area.top+area.height)/100)-top}
  const {data,info}=await image.rotate().extract(crop)
    .resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true})
    .flatten({background:'#fff'}).png().toBuffer({resolveWithObject:true})
  if(data.length>16*1024*1024)throw Error('OCR_INPUT_INVALID')
  return {data,width:info.width,height:info.height}
}
