import {
  emptyUsage, usageFields, type UsageDraft, type UsageEntry, type UsageSnapshot
} from '../../../../shared/contracts/asset-usage.contract'

export const usageLabels = {
  author:'记录作者',source:'记录来源',version:'记录版本',terms:'使用范围',basis:'检查依据',expiresOn:'有效期至'
}

const clean=(text?:string)=>text?.normalize('NFKC').trim().replace(/\s+/gu,' ') || ''
const differs=(...values:(string|undefined)[])=>new Set(values.map(clean).filter(Boolean)).size>1

export function usageAlerts(view:UsageSnapshot,now:Date) {
  const {entry,recordedFor,evidence}=view
  const {exif,xmp}=evidence??{}
  const warnings:string[]=[]
  if (view.problem) warnings.push(view.problem)
  if (evidence?.problem) warnings.push(evidence.problem)
  if (differs(exif?.author,xmp?.author) || differs(exif?.copyright,xmp?.copyright)) {
    warnings.push('文件中的署名或版权声明不一致，请检查。')
  }
  if (entry) {
    if (recordedFor && (recordedFor.assetRevision!==view.assetRevision || recordedFor.sourceGeneration!==view.sourceGeneration)) {
      warnings.push('使用说明对应旧版本，请按当前原件重新检查。')
    }
    if (entry.expiresOn) {
      const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-')
      if (entry.expiresOn<today) warnings.push('记录的使用期限已过期，请重新检查。')
    }
    if ((entry.author && (differs(entry.author,xmp?.author) || differs(entry.author,exif?.author))) ||
      differs(entry.source,xmp?.source) || differs(entry.version,xmp?.version) || differs(entry.terms,xmp?.terms)) {
      warnings.push('人工记录与文件信息存在差异，请检查依据。')
    }
  }
  return warnings
}

export function startUsageDraft(view:UsageSnapshot):UsageDraft {
  const {entry,assetRevision,sourceGeneration,revision:expectedRevision,recordedFor}=view
  const stale=recordedFor && (recordedFor.assetRevision!==assetRevision || recordedFor.sourceGeneration!==sourceGeneration)
  return {assetRevision,sourceGeneration,expectedRevision,base:entry,entry:{...(entry??emptyUsage),checked:!stale&&Boolean(entry?.checked)}}
}

export function mergeUsageDraft(draft:UsageDraft,view:UsageSnapshot) {
  const next=startUsageDraft(view)
  const overlapping:string[]=[]
  const base=draft.base??emptyUsage
  for (const key of usageFields) {
    if (draft.entry[key]===base[key]) continue
    if (next.entry[key]!==base[key] && next.entry[key]!==draft.entry[key]) overlapping.push(usageLabels[key])
    next.entry[key]=draft.entry[key]
  }
  next.entry.checked=false
  return {next,overlapping}
}
