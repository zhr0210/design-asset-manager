import type {Asset} from '../../../stores/asset.store'
import type {SavedWorkSet,WorkScope} from '../../../../shared/contracts/work-set.contract'
import type {BatchOutputKind,WorkHandoffReceipt,WorkHandoffRequest} from '../../../../shared/contracts/work-media.contract'
import {batchOutputName,workZipEntryNames} from '../../../../shared/contracts/work-delivery-names'

export interface DeliveryContext {
  scope:WorkScope
  current?:SavedWorkSet
  dirty:boolean
  assetIds:string[]
  assets:Asset[]
  shown?:ReadonlySet<string>
}
export interface DeliveryRow {
  asset?:Asset
  id:string
  unavailable:boolean
  hidden:boolean
}
export type OutputPlan={kind:BatchOutputKind;composition:NonNullable<WorkHandoffRequest['composition']>}
export interface DeliveryTask {
  request:WorkHandoffRequest
  position:number
  phase:'queued'|'preparing'|'failed'|'unknown'|'ready'|'unavailable'
  receipt?:WorkHandoffReceipt
  message?:string
}
export const separateFiles=(kind:BatchOutputKind)=>kind==='original'||kind==='ocr-text'

export function deliveryRows({current,assetIds,assets,shown}:DeliveryContext):DeliveryRow[] {
  const byId=new Map(assets.map(a=>[a.id,a]))
  const available=new Set(current?.assetIds)
  for (const id of current?.unavailableIds??[]) available.delete(id)
  return assetIds.map(id=>{
    const asset=byId.get(id)
    return {asset,id,unavailable:!available.has(id)||!asset?.revision||!asset.fileName,hidden:!!shown&&!shown.has(id)}
  })
}

export function planIdentity(context:DeliveryContext,rows:DeliveryRow[],kind:BatchOutputKind) {
  const {scope,current,dirty}=context
  return JSON.stringify([scope.libraryIdentity,scope.generation,current?.id,current?.revision,dirty,
    rows.map(({id,asset,unavailable})=>[id,unavailable,asset?.revision,asset?.fileName,asset?.fileType,
      kind==='ocr-text'&&[asset?.ocr?.evidenceId,asset?.ocr?.revision]])])
}

export function rowProblem({asset,unavailable}:DeliveryRow,kind:BatchOutputKind) {
  if (unavailable||!asset) return '参考暂不可用，请重新核对或取消勾选。'
  if (kind==='ocr-text'&&!asset.ocr?.evidenceId) return '尚无已保存的识别文字。'
  if ((kind==='pdf'||kind==='stitch')&&!/^(?:jpe?g|png|webp|gif)$/i.test(asset.fileType)) return '此格式不能生成组合图像。'
  return ''
}

export function combinedName(rows:DeliveryRow[],kind:BatchOutputKind) {
  if (separateFiles(kind)||!rows[0]?.asset) return ''
  return batchOutputName(rows[0].asset.fileName,kind,1,kind==='stitch'?'png':kind)
}

export function outputNames(rows:DeliveryRow[],kind:BatchOutputKind) {
  const names=rows.map(({asset})=>asset?.fileName||'原件待核对')
  if (kind==='zip') return workZipEntryNames(names)
  return rows.map(({asset},i)=>{
    const type=asset?.fileType.toLowerCase()??''
    const ext=kind==='original'?(type==='jpeg'?'jpg':type):kind==='ocr-text'?'txt':kind==='pdf'?'pdf':'png'
    return asset?batchOutputName(asset.fileName,kind,i+1,ext):''
  })
}

export function planDeliveries(context:DeliveryContext,rows:DeliveryRow[],{kind,composition}:OutputPlan):DeliveryTask[] {
  const {current,scope}=context
  if (!current||context.dirty||!rows.length||rows.length>64||rows.some(row=>rowProblem(row,kind)))
    throw Error('请先核对工作集与交付名单。')
  const separate=separateFiles(kind)
  return (separate?rows:[rows[0]]).map(({id,asset},index)=>{
    const members=separate?[rows[index]]:rows
    const position=index+1
    return {position,phase:'queued',request:{
      libraryIdentity:scope.libraryIdentity,generation:scope.generation,setId:current.id,assetId:id,kind,action:'prepare',
      batch:{requestId:'batch:'+crypto.randomUUID(),position,setRevision:current.revision,
        ...(kind==='ocr-text'&&{ocr:{evidenceId:asset!.ocr!.evidenceId,revision:asset!.ocr!.revision}})},
      expectedSources:members.map(member=>({assetId:member.id,revision:member.asset!.revision!})),
      ...(!separate&&{assetIds:members.map(member=>member.id)}),
      ...(kind==='stitch'&&{composition})
    }}
  })
}

export function matchesDelivery(request:WorkHandoffRequest,receipt:WorkHandoffReceipt) {
  return Boolean(receipt && receipt.kind===request.kind && request.batch?.requestId===receipt.batchRequestId &&
    receipt.id && receipt.fileName && Number.isSafeInteger(receipt.bytes) && receipt.bytes>0 && /^[a-f0-9]{64}$/.test(receipt.sha256) &&
    (!request.assetIds || (receipt.archive?.items.length===request.assetIds.length && receipt.archive.count===request.assetIds.length)))
}
