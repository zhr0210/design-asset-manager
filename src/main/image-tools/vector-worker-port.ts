import { Worker } from 'node:worker_threads'
import { validateTraceOptions, type TraceOptions } from '../../shared/contracts/vector-trace.contract'
import { MAX_IMAGE_TOOL_BYTES } from '../../shared/contracts/image-tools.contract'
import { verifyVector } from './vector-document'

export interface VectorResult {
  document: string
  sourceWidth: number
  sourceHeight: number
  before: Uint8Array
  after: Uint8Array
}

export async function runVectorWorker(file: string, bytes: Uint8Array, options: TraceOptions, signal: AbortSignal, timeout = 10_000) {
  const cancelled = () => Error('本次描摹已取消。')
  const failed = () => Error('描摹进程未能完成。请稍后再试。')
  if (signal.aborted) throw cancelled()
  if (!bytes.length || bytes.length > MAX_IMAGE_TOOL_BYTES) throw Error('原图不可用或超过 32 MiB。')
  const worker = new Worker(file,{
    workerData:{bytes:new Uint8Array(bytes),options:validateTraceOptions(options)},
    execArgv:[],env:{},resourceLimits:{maxOldGenerationSizeMb:96,maxYoungGenerationSizeMb:16,stackSizeMb:4}
  })
  let timer: NodeJS.Timeout | undefined
  let abort: () => void = () => {}
  try {
    return await new Promise<VectorResult>((resolve,reject) => {
      abort = () => reject(cancelled())
      signal.addEventListener('abort',abort,{once:true})
      timer = setTimeout(() => reject(Error('描摹超时。请减少颜色或选择更简单的图片。')),timeout)
      worker.once('error',() => reject(failed()))
      worker.once('exit',() => reject(failed()))
      worker.once('message',({value,error}: {value?:VectorResult;error?:string}) => {
        if (!value) return reject(error ? Error(error) : failed())
        try {
          verifyVector(value.document)
          for (const preview of [value.before,value.after]) {
            if (!(preview instanceof Uint8Array) || preview.byteLength > 5*1024*1024 ||
                !Buffer.from(preview.subarray(0,8)).equals(Buffer.from('89504e470d0a1a0a','hex'))) throw failed()
          }
          resolve(value)
        } catch { reject(failed()) }
      })
    })
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort',abort)
    await worker.terminate()
  }
}
