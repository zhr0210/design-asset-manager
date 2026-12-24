import { createHash } from 'node:crypto'
import {setImmediate} from 'node:timers/promises'
import sharp from 'sharp'
import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import {prepareOcrPreview} from '../ocr/ocr-input'
import { validateOcrObservation } from '../../shared/contracts/asset-ocr.contract'
import type {
  WorkHandoffImageResult, WorkImageAnnotation, WorkImageRect, WorkImageReview, WorkImageTransform, WorkMediaScope
} from '../../shared/contracts/work-media.contract'

const limits = {limitInputPixels: 16_000_000, failOn: 'error'} as const
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function bounds(rect: WorkImageRect, width: number, height: number) {
  const left = Math.floor(rect.x * width), top = Math.floor(rect.y * height)
  const right = Math.min(width,Math.max(left + 1, Math.ceil((rect.x + rect.width) * width)))
  const bottom = Math.min(height,Math.max(top + 1, Math.ceil((rect.y + rect.height) * height)))
  return {left, top, width: right-left, height: bottom-top}
}

// Overwrite every touched source pixel, including its alpha, before resampling.
async function paint(data: Buffer, width: number, height: number, marks: WorkImageAnnotation[], signal:AbortSignal) {
  const stride = 4 * width
  let sinceYield=0
  for (const kind of ['outline','redact'] as const) for (const mark of marks) {
    if (mark.kind !== kind) continue
    const rect = bounds(mark,width,height)
    const color = Buffer.from(mark.color.slice(1)+'ff','hex')
    const thickness = Math.min(Math.max(2,Math.round(Math.min(width,height)/300)),Math.ceil(rect.width/2))
    for (let row = 0; row < rect.height; row++) {
      sinceYield+=rect.width
      if(sinceYield>=8_000_000){
        await setImmediate()
        signal.throwIfAborted()
        sinceYield=0
      }
      const start = (rect.top + row)*stride + rect.left*4, end = start + rect.width*4
      if (kind === 'redact' || row < thickness || row >= rect.height-thickness) {
        data.fill(color,start,end)
      } else {
        data.fill(color,start,start + thickness*4)
        data.fill(color,end - thickness*4,end)
      }
    }
  }
}

export async function renderWorkImage(bytes: Uint8Array, transform: WorkImageTransform, signal: AbortSignal) {
  const source = sharp(bytes,limits)
  const metadata = await source.metadata()
  if (!metadata.width || !metadata.height || metadata.width*metadata.height > limits.limitInputPixels || (metadata.pages ?? 1)>1)
    throw Error('图像处理仅支持单帧、最多16百万像素的来源。')
  const swap = (metadata.orientation ?? 1) >= 5 && (metadata.orientation ?? 1) <= 8
  const sourceWidth = swap ? metadata.height : metadata.width
  const sourceHeight = swap ? metadata.width : metadata.height
  const operations = ['auto-orient']
  let pipeline = source.rotate()
  signal.throwIfAborted()
  if (transform.annotations?.length || transform.rotation || transform.mirror || transform.crop) {
    const {data,info} = await pipeline.toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true})
    signal.throwIfAborted()
    if (info.width !== sourceWidth || info.height !== sourceHeight || info.channels !== 4) throw Error('无法核对图像方向与色彩。')
    if (transform.annotations?.length) {
      await paint(data,info.width,info.height,transform.annotations,signal)
      operations.push('annotations/'+transform.annotations.length)
      if (transform.annotations.some(a=>a.kind==='redact')) operations.push('opaque-source-pixels')
    }
    pipeline = sharp(data,{raw:info})
    if (transform.rotation) {
      const rotated=await pipeline.rotate(transform.rotation).raw().toBuffer({resolveWithObject:true})
      pipeline=sharp(rotated.data,{raw:rotated.info})
      operations.push('rotate/'+transform.rotation)
    }
    signal.throwIfAborted()
    if (transform.mirror) {
      const mirrored=await pipeline.flop().raw().toBuffer({resolveWithObject:true})
      pipeline=sharp(mirrored.data,{raw:mirrored.info})
      operations.push('mirror/horizontal')
    }
    if (!metadata.hasAlpha) pipeline=pipeline.removeAlpha()
    if (transform.crop) {
      const turn=transform.rotation===90 || transform.rotation===270
      const rect=bounds(transform.crop,turn?sourceHeight:sourceWidth,turn?sourceWidth:sourceHeight)
      pipeline=pipeline.extract(rect)
      operations.push('crop/'+[rect.left,rect.top,rect.width,rect.height].join('/'))
    }
  }
  if (transform.resize) {
    pipeline=pipeline.resize(transform.resize.width,transform.resize.height,{fit:'inside',withoutEnlargement:true})
    operations.push('resize-inside/without-enlargement')
  }
  if (transform.format === 'jpeg') {
    pipeline=pipeline.flatten({background:'#ffffff'}).jpeg({quality:transform.quality})
    operations.push('flatten-alpha/white','jpeg/quality-'+transform.quality)
  } else if (transform.format === 'webp') {
    pipeline=pipeline.webp({quality:transform.quality})
    operations.push('webp/quality-'+transform.quality)
  } else {
    pipeline=pipeline.png()
    operations.push('png/lossless-quality-not-applied')
  }
  if (!transform.stripMetadata) pipeline=pipeline.withMetadata()
  operations.push(transform.stripMetadata?'strip-metadata':'withMetadata/partial')
  signal.throwIfAborted()
  const output=await pipeline.toBuffer()
  operations.push(output.length < bytes.length?'size-reduced':'size-not-reduced')
  signal.throwIfAborted()
  const actual=await sharp(output,limits).metadata()
  const retainedMetadata = (['exif','icc','iptc','xmp'] as const).filter(key=>actual[key]?.length)
  if (!actual.width || !actual.height || actual.format !== transform.format || (actual.pages ?? 1) !== 1 ||
      (transform.stripMetadata && retainedMetadata.length)) throw Error('处理副本格式或元数据无法核实，请调整后重新预览。')
  const image:WorkHandoffImageResult={
    width:actual.width,height:actual.height,format:transform.format,hasAlpha:Boolean(actual.hasAlpha),
    autoOriented:true,qualityApplied:transform.format!=='png',jpegAlphaFlattened:transform.format==='jpeg' && Boolean(metadata.hasAlpha),
    metadataPolicy:transform.stripMetadata?'stripped':'partial',retainedMetadata
  }
  return {bytes:output,image,operations,sourceWidth,sourceHeight}
}

export async function readWorkImagePositions(
  host: Pick<ActiveLibraryHost,'readOcr'|'readPreview'>, scope: WorkMediaScope,
  asset: {revision:string;thumbnailRef:string}, width: number, height: number
): Promise<WorkImageReview['positions']> {
  try {
    const {evidence,revision,editedText}=await host.readOcr({
      libraryIdentity:scope.libraryIdentity,generation:scope.generation,assetId:scope.assetId
    })
    if (!evidence || editedText!==null || evidence.assetId!==scope.assetId || evidence.assetRevision!==asset.revision ||
        evidence.sourceRef!==asset.thumbnailRef) return
    const observation=validateOcrObservation(evidence.observation)
    if (observation.engine==='vision-model' || !observation.blocks.length) return
    const raw=await host.readPreview(scope.assetId)
    const preview=digest(raw)===evidence.inputSha256?raw:await prepareOcrPreview(raw)
    if (digest(preview)!==evidence.inputSha256) return
    const meta=await sharp(preview,limits).metadata()
    if (meta.width!==observation.width || meta.height!==observation.height || (meta.orientation??1)!==1) return
    const factor=Math.min(1,meta.width/width,meta.height/height)
    if (Math.abs(meta.width-width*factor)>1 || Math.abs(meta.height-height*factor)>1) return
    return {evidenceId:evidence.id,revision,blocks:observation.blocks.map(block=>{
      const xs=block.polygon.map(p=>p[0]),ys=block.polygon.map(p=>p[1])
      const x=Math.max(0,Math.min(...xs)-1/observation.width),y=Math.max(0,Math.min(...ys)-1/observation.height)
      return {text:block.text,rect:{x,y,width:Math.min(1,Math.max(...xs)+1/observation.width)-x,
        height:Math.min(1,Math.max(...ys)+1/observation.height)-y}}
    })}
  } catch {
    // A failed optional OCR lookup leaves only manual selection available.
    return
  }
}

export async function previewPng(bytes:Uint8Array) {
  const png=await sharp(bytes,limits).rotate().resize(1600,1600,{fit:'inside',withoutEnlargement:true}).png().toBuffer()
  return png.toString('base64')
}
