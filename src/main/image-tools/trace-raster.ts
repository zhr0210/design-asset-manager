import sharp from 'sharp'
import { MAX_IMAGE_TOOL_BYTES } from '../../shared/contracts/image-tools.contract'
import { MAX_TRACE_EDGE } from './vector-document'

const limitInputPixels = 24_000_000

export async function prepareRaster(input: Uint8Array, denoise = false) {
  const error = () => Error('无法描摹此图。请使用静态 PNG、JPEG 或 WebP，最多 32 MiB 和 2400 万像素。')
  if (!(input instanceof Uint8Array) || !input.length || input.length > MAX_IMAGE_TOOL_BYTES) throw error()
  const header = input.subarray(0,12)
  const mime = Buffer.from(header).toString('hex')
  if (!/^(89504e470d0a1a0a|ffd8ff|52494646.{8}57454250)/.test(mime)) throw error()
  try {
    const source = sharp(input,{limitInputPixels,failOn:'warning'})
    const meta = await source.metadata()
    if (!meta.width || !meta.height || (meta.pages ?? 1) !== 1 || meta.width*meta.height > limitInputPixels ||
        !['png','webp','jpeg'].includes(meta.format ?? '')) throw error()
    const turned = (meta.orientation ?? 1) > 4
    const sourceWidth = turned ? meta.height : meta.width
    const sourceHeight = turned ? meta.width : meta.height
    const raster = await source.rotate().resize({
      width:MAX_TRACE_EDGE,height:MAX_TRACE_EDGE,fit:'inside',withoutEnlargement:true
    }).toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true})
    const {width,height} = raster.info
    const raw = {width,height,channels:4 as const}
    const data = denoise ? await sharp(raster.data,{raw}).median(3).raw().toBuffer() : raster.data
    return {width,height,sourceWidth,sourceHeight,data,original:raster.data}
  } catch { throw error() }
}
