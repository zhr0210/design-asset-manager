import { parentPort, workerData } from 'node:worker_threads'
import sharp from 'sharp'
import { validateTraceOptions } from '../../shared/contracts/vector-trace.contract'
import { prepareRaster } from './trace-raster'
import { tracePixels } from './trace-pixels'

async function generate() {
  const options = validateTraceOptions(workerData.options)
  const raster = await prepareRaster(workerData.bytes,options.denoise)
  const {width,height,sourceWidth,sourceHeight} = raster
  const document = tracePixels(raster,options)
  const before = await sharp(raster.original,{raw:{width,height,channels:4}}).png().toBuffer()
  const after = await sharp(Buffer.from(document),{limitInputPixels:width*height}).png().toBuffer()
  return {document,before,after,sourceWidth,sourceHeight}
}

generate().then(value => parentPort!.postMessage({value}), error => parentPort!.postMessage({
  error: error instanceof Error && /^(无法描摹此图|图形过于复杂|图片完全透明|轮廓没有闭合)/.test(error.message)
    ? error.message : '无法生成可编辑的路径，请尝试减少颜色或更换原图。'
}))
