import { createHash,randomUUID } from 'node:crypto'
import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import { validateVectorRequest,type VectorRequest,type VectorReview,type VectorExport,type VectorSaved,type StoredVectorScope } from '../../shared/contracts/vector-trace.contract'
import { verifyVector } from './vector-document'
import { publishVector } from './vector-export'
import type { runVectorWorker } from './vector-worker-port'

interface Running {
  owner:string
  request:Pick<VectorRequest,'libraryIdentity'|'generation'|'requestId'>
  abort:AbortController
}
interface Operation extends Running {
  request: VectorRequest
}
interface Reviewed extends Operation {
  sessionToken:string
  intakeId:string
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
  host: Pick<ActiveLibraryHost,'inspect'|'readAssetContext'|'readManagedOriginal'|'readPreview'|'readStoredVector'|'readVectorStatus'|'saveVector'>
  onSaved?:(scope:{libraryIdentity:string;generation:string;assetId:string})=>void
  onRetired?:(identity:string)=>Promise<void>
  chooseFolder(): Promise<string|undefined>
  generate: (bytes:Uint8Array,options:VectorRequest['options'],signal:AbortSignal)=>ReturnType<typeof runVectorWorker>
  now?: () => number
  otherTask?: () => boolean
}) {
  const now = deps.now ?? Date.now
  const plans = new Map<string,Reviewed>()
  let active: Running | undefined

  function guard(job:Running) {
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
    if (!asset || !['png','jpeg','webp'].includes(asset.fileType?.toLowerCase()??'') || asset.revision!==sourceRevision || !asset.thumbnailRef) throw stale()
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
    const status=await deps.host.readVectorStatus(plan.request)
    if (status.sessionToken!==plan.sessionToken) throw stale()
    const live = await source(plan)
    if (live.original!==plan.original || live.preview!==plan.preview || live.sourceHash!==plan.sourceHash ||
        Date.parse(plan.review.expiresAt)<=now()) throw stale()
    verifyVector(plan.document)
    if (digest(plan.document)!==plan.review.digest) throw stale()
    guard(plan)
  }

  function cancel(owner:string,requestId?:string) {
    const same = (job:Running) => job.owner===owner && (requestId===undefined || job.request.requestId===requestId)
    if (active && same(active)) active.abort.abort()
    for (const [receipt,plan] of plans) {
      if (same(plan)) { plan.abort.abort(); plans.delete(receipt) }
    }
  }

  function planFor(owner:string,receipt:string) {
    const plan=plans.get(receipt)
    if (!plan || plan.owner!==owner) throw Error('预览已失效，请重新生成。')
    guard(plan)
    return plan
  }

  async function outcome(plan:Reviewed):Promise<VectorSaved> {
    const status=await deps.host.readVectorStatus(plan.request,plan.intakeId)
    guard(plan)
    if (status.sessionToken!==plan.sessionToken || status.digest && status.digest!==plan.review.digest) throw stale()
    const {libraryIdentity,generation}=plan.request
    if (plan.review.schemaVersion<16 && status.schemaVersion>=16) await deps.onRetired?.(libraryIdentity)
    guard(plan)
    if (status.outcome==='saved') {
      if (!status.assetId || status.digest!==plan.review.digest) throw stale()
      deps.onSaved?.({libraryIdentity,generation,assetId:status.assetId})
      return {outcome:'saved',assetId:status.assetId}
    }
    return {outcome:status.outcome}
  }

  async function deliver(job:Running,fileName:string,document:string,recheckFile:()=>Promise<void>):Promise<VectorExport> {
    guard(job)
    if (job.owner.startsWith('client:')) return {kind:'download',fileName,bytes:new Uint8Array(Buffer.from(document))}
    if (job.owner!=='main') throw Error('请在工作台导出。')
    const folder=await deps.chooseFolder()
    guard(job)
    if (!folder) return {kind:'cancelled'}
    const {cleanupPending}=await publishVector(folder,fileName,document,recheckFile,job.abort.signal)
    return {kind:'saved',fileName,...(cleanupPending?{cleanupPending:true as const}:{})}
  }

  function storedScope(input:StoredVectorScope) {
    const {assetId,revision,libraryIdentity,generation}=input
    if (![assetId,revision,libraryIdentity,generation].every(v=>typeof v==='string'&&v.length>0&&v.length<=512)) throw stale()
    return {assetId,revision,libraryIdentity,generation}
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
        const {sessionToken,schemaVersion}=await deps.host.readVectorStatus(request)
        const {asset,bytes,preview,original,sourceHash} = await source(job)
        const result = await deps.generate(bytes,request.options,job.abort.signal)
        guard(job)
        const {document,sourceWidth,sourceHeight,before,after} = result
        const checked = verifyVector(document)
        const stem = Array.from(asset.title.replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'_')
          .trim().replace(/^\.+/,'')).slice(0,54).join('') || 'image'
        const review:VectorReview = {
          schemaVersion,receipt:randomUUID(),fileName:stem+'-描摹.svg',source:request.source,
          sourceWidth,sourceHeight,before,after,digest:digest(document),...checked,
          expiresAt:new Date(now()+300_000).toISOString()
        }
        const plan = {...job,document,preview,original,sourceHash,review,sessionToken,intakeId:randomUUID()}
        await recheck(plan)
        plans.set(review.receipt,plan)
        return structuredClone(review)
      } finally { active=undefined }
    },
    async export(owner:string,receipt:string):Promise<VectorExport> {
      const plan=planFor(owner,receipt)
      if (active || deps.otherTask?.()) throw busy()
      active=plan
      try {
        await recheck(plan)
        return await deliver(plan,plan.review.fileName,plan.document,()=>recheck(plan))
      } finally {active=undefined}
    },
    async save(owner:string,input:{receipt:string;allowUpgrade:boolean}):Promise<VectorSaved> {
      if (!input || Object.keys(input).length!==2 || typeof input.allowUpgrade!=='boolean') throw stale()
      const plan=planFor(owner,input.receipt)
      if (plan.review.schemaVersion<19 && !input.allowUpgrade) throw Error('请先确认素材库升级。')
      if (active || deps.otherTask?.()) throw busy()
      active=plan
      try {
        await recheck(plan)
        const {request,review,sessionToken,intakeId,sourceHash,original,document,preview}=plan
        await deps.host.saveVector({...request,requestId:intakeId,sessionToken,expectedSchemaVersion:review.schemaVersion,
          allowUpgrade:input.allowUpgrade,sourceHash,previewGeneration:preview,sourceIdentity:original||undefined,document,
          fileName:review.fileName},plan.abort.signal)
        return await outcome(plan)
      } finally {active=undefined}
    },
    async status(owner:string,input:{receipt:string}) {
      if (!input || Object.keys(input).length!==1) throw stale()
      const plan=planFor(owner,input.receipt)
      if (active===plan) throw busy()
      const result=await outcome(plan)
      if (active===plan && result.outcome==='absent') throw busy()
      return result
    },
    async stored(input:StoredVectorScope) {
      const {info,fileName,bytes}=await deps.host.readStoredVector(storedScope(input))
      return {info,fileName,bytes:bytes.byteLength}
    },
    async exportStored(owner:string,input:StoredVectorScope & {digest:string}) {
      if (active || deps.otherTask?.()) throw busy()
      const scope=storedScope(input)
      const job={owner,request:{...scope,requestId:randomUUID()},abort:new AbortController()}
      active=job
      const check=async()=>{
        const file=await deps.host.readStoredVector(scope)
        guard(job)
        if (file.info.digest!==input.digest || digest(file.bytes)!==input.digest) throw stale()
        return file
      }
      try {
        const file=await check()
        return await deliver(job,file.fileName,Buffer.from(file.bytes).toString('utf8'),async()=>{
          if ((await check()).fileName!==file.fileName) throw stale()
        })
      } finally {active=undefined}
    }
  }
}
