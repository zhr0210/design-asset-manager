import { createHash,randomUUID } from 'node:crypto'
import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import { validateVectorRequest,type VectorRequest,type VectorReview,type VectorExport } from '../../shared/contracts/vector-trace.contract'
import { verifyVector } from './vector-document'
import { publishVector } from './vector-export'
import type { runVectorWorker } from './vector-worker-port'

interface Operation {
  owner: string
  request: VectorRequest
  abort: AbortController
}
interface Reviewed extends Operation {
  review: VectorReview
  document: string
  original: string
  preview: string
  sourceHash: string
}

const digest = (bytes: Uint8Array|string) => createHash('sha256').update(bytes).digest('hex')
const stale = () => Error('来源或素材库已变化，请重新生成描摹预览。')
const busy = () => Error('正在处理其他图片，请稍后再试。')

export function createVectorController(deps:{
  host: Pick<ActiveLibraryHost,'inspect'|'readAssetContext'|'readManagedOriginal'|'readPreview'>
  chooseFolder(): Promise<string|undefined>
  generate: (bytes:Uint8Array,options:VectorRequest['options'],signal:AbortSignal)=>ReturnType<typeof runVectorWorker>
  now?: () => number
  otherTask?: () => boolean
}) {
  const now = deps.now ?? Date.now
  const plans = new Map<string,Reviewed>()
  let active: Operation | undefined

  function guard(job:Operation) {
    if (job.abort.signal.aborted) throw Error('本次描摹操作已取消。')
    const state = deps.host.inspect()
    if (state.state!=='ready' || state.identity!==job.request.libraryIdentity ||
        state.generation!==job.request.generation) throw stale()
  }

  async function source(job:Operation) {
    guard(job)
    const {assetId,source,sourceRevision} = job.request
    const context = await deps.host.readAssetContext([assetId])
    const asset = context.assets.find(item=>item.id===assetId)
    if (!asset || asset.revision!==sourceRevision || !asset.thumbnailRef) throw stale()
    guard(job)
    const preview = asset.thumbnailRef
    const managed = source==='original' ?
      await deps.host.readManagedOriginal(asset.id,asset.revision,preview).catch(()=>{ throw stale() }) : undefined
    const bytes = managed ? managed.bytes : await deps.host.readPreview(asset.id)
    guard(job)
    return {asset,bytes,preview,original:managed?.identity ?? '',sourceHash:digest(bytes)}
  }

  async function recheck(plan:Reviewed) {
    if (Date.parse(plan.review.expiresAt)<=now()) throw Error('预览已失效，请重新生成。')
    const live = await source(plan)
    if (live.original!==plan.original || live.preview!==plan.preview || live.sourceHash!==plan.sourceHash ||
        Date.parse(plan.review.expiresAt)<=now()) throw stale()
    verifyVector(plan.document)
    if (digest(plan.document)!==plan.review.digest) throw stale()
    guard(plan)
  }

  function cancel(owner:string,requestId?:string) {
    const same = (job:Operation) => job.owner===owner && (requestId===undefined || job.request.requestId===requestId)
    if (active && same(active)) active.abort.abort()
    for (const [receipt,plan] of plans) {
      if (same(plan)) { plan.abort.abort(); plans.delete(receipt) }
    }
  }

  return {
    active:()=>Boolean(active),
    discardOwner:(owner:string)=>cancel(owner),
    cancel(owner:string,requestId:string) { if (typeof requestId==='string') cancel(owner,requestId) },
    invalidate() {
      active?.abort.abort()
      plans.clear()
    },
    async prepare(owner:string,input:VectorRequest):Promise<VectorReview> {
      const request = validateVectorRequest(input)
      if (active || deps.otherTask?.()) throw busy()
      const job:Operation = {owner,request,abort:new AbortController()}
      guard(job)
      cancel(owner)
      for (const [receipt,plan] of plans) {
        if (Date.parse(plan.review.expiresAt)<=now()) plans.delete(receipt)
      }
      if (plans.size>=4) throw Error('请先关闭其他描摹预览。')
      active = job
      try {
        const {asset,bytes,preview,original,sourceHash} = await source(job)
        const result = await deps.generate(bytes,request.options,job.abort.signal)
        guard(job)
        const {document,sourceWidth,sourceHeight,before,after} = result
        const checked = verifyVector(document)
        const stem = Array.from(asset.title.replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'_')
          .trim().replace(/^\.+/,'')).slice(0,54).join('') || 'image'
        const review:VectorReview = {
          receipt:randomUUID(),fileName:stem+'-描摹.svg',source:request.source,
          sourceWidth,sourceHeight,before,after,digest:digest(document),...checked,
          expiresAt:new Date(now()+300_000).toISOString()
        }
        const plan = {...job,document,preview,original,sourceHash,review}
        await recheck(plan)
        plans.set(review.receipt,plan)
        return structuredClone(review)
      } finally { active=undefined }
    },
    async export(owner:string,receipt:string):Promise<VectorExport> {
      const plan = plans.get(receipt)
      if (!plan || plan.owner!==owner) throw Error('预览已失效，请重新生成。')
      if (active || deps.otherTask?.()) throw busy()
      active=plan
      try {
        await recheck(plan)
        const fileName = plan.review.fileName
        if (owner.startsWith('client:')) return {kind:'download',fileName,bytes:new Uint8Array(Buffer.from(plan.document))}
        if (owner!=='main') throw Error('请在工作台导出。')
        const folder = await deps.chooseFolder()
        guard(plan)
        if (!folder) return {kind:'cancelled'}
        const {cleanupPending}=await publishVector(folder,fileName,plan.document,()=>recheck(plan),plan.abort.signal)
        return {kind:'saved',fileName,...(cleanupPending?{cleanupPending:true as const}:{})}
      } finally { active=undefined }
    }
  }
}
