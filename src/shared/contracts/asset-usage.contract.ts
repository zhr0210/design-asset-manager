import {validateWorkSources, workId, workRecord, type WorkScope} from './work-set.contract'

export const ASSET_USAGE_READ = 'asset-usage:read'
export const ASSET_USAGE_SAVE = 'asset-usage:save'

export interface UsageEntry {
  author: string
  source: string
  version: string
  terms: string
  basis: string
  expiresOn: string
  checked: boolean
}

export interface UsageEvidence {
  checked: boolean
  exif?: {author?: string; copyright?: string}
  xmp?: {author?: string; source?: string; version?: string; terms?: string; copyright?: string}
  problem?: string
}

interface UsageTarget extends WorkScope {assetId: string; assetRevision: string}
export interface UsageRead extends UsageTarget {requestId?: string; inspectSource?: boolean}
export interface UsageSave extends UsageTarget {
  sessionToken: string
  sourceGeneration: string
  requestId: string
  expectedRevision: number
  allowUpgrade: boolean
  entry: UsageEntry
}

export interface UsageSnapshot {
  assetId: string
  assetRevision: string
  sourceGeneration: string
  schemaVersion: number
  sessionToken: string
  revision: number
  entry: UsageEntry | null
  recordedFor?: {assetRevision: string; sourceGeneration: string; updatedAt: string}
  problem?: string
  receipt?: {requestId: string; revision: number}
  evidence?: UsageEvidence
}

export interface UsageDraft {
  assetRevision: string
  sourceGeneration: string
  expectedRevision: number
  base: UsageEntry | null
  entry: UsageEntry
  requestId?: string
}

export const emptyUsage: UsageEntry = {author:'',source:'',version:'',terms:'',basis:'',expiresOn:'',checked:false}
export const usageFields = ['author','source','version','terms','basis','expiresOn'] as const
const targetKeys = ['libraryIdentity','generation','assetId','assetRevision','requestId']

function invalid(): never { throw Error('使用说明格式无效，请检查输入。') }

function revision(assetId: string, value: unknown) {
  return validateWorkSources([{assetId,revision:value}],[assetId])[0].revision
}

function target(r: Record<string,unknown>): UsageTarget {
  const assetId = workId(r.assetId)
  return {libraryIdentity:workId(r.libraryIdentity),generation:workId(r.generation),assetId,assetRevision:revision(assetId,r.assetRevision)}
}

function version(r: Record<string,unknown>) {
  if (typeof r.sourceGeneration !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(r.sourceGeneration) ||
    !Number.isSafeInteger(r.expectedRevision) || Number(r.expectedRevision)<0) invalid()
  return {sourceGeneration:r.sourceGeneration,expectedRevision:Number(r.expectedRevision)}
}

export function validateUsageRead(value: unknown): UsageRead {
  const r = workRecord(value,[...targetKeys,'inspectSource'])
  if (r.inspectSource !== undefined && typeof r.inspectSource !== 'boolean') invalid()
  return {...target(r),...(r.inspectSource && {inspectSource:true}),...(r.requestId !== undefined && {requestId:workId(r.requestId)})}
}

export function validateUsageEntry(value: unknown, draft = false): UsageEntry {
  const r = workRecord(value,[...usageFields,'checked'])
  if (typeof r.checked !== 'boolean') invalid()
  const entry = {...emptyUsage,checked:r.checked}
  for (const key of usageFields) {
    const text = r[key]
    const limit = key === 'terms' || key === 'basis' ? 2048 : 512
    if (typeof text !== 'string' || text.length>limit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text)) invalid()
    if (key!=='basis' && key!=='terms' && /[\r\n\t]/u.test(text)) invalid()
    entry[key] = draft ? text : text.trim()
  }
  if (entry.expiresOn && (!/^\d{4}-\d{2}-\d{2}$/.test(entry.expiresOn) ||
    !Number.isFinite(Date.parse(entry.expiresOn)) || new Date(entry.expiresOn).toISOString().slice(0,10)!==entry.expiresOn)) invalid()
  if (!draft && entry.checked && usageFields.some(k=>k!=='expiresOn' && !entry[k])) {
    throw Error('请先补全作者、来源、版本、使用范围和核对依据，或取消已核对。')
  }
  return entry
}

export function validateUsageSave(value: unknown): UsageSave {
  const r = workRecord(value,[...targetKeys,'sourceGeneration','sessionToken','expectedRevision','allowUpgrade','entry'])
  if (typeof r.allowUpgrade !== 'boolean') invalid()
  return {...target(r),...version(r),requestId:workId(r.requestId),sessionToken:workId(r.sessionToken),
    allowUpgrade:r.allowUpgrade,entry:validateUsageEntry(r.entry)}
}

export function validateUsageDraft(value: unknown): UsageDraft {
  const r = workRecord(value,['assetRevision','sourceGeneration','expectedRevision','base','entry','requestId'])
  return {...version(r),assetRevision:revision('draft',r.assetRevision),base:r.base===null?null:validateUsageEntry(r.base),
    entry:validateUsageEntry(r.entry,true),...(r.requestId !== undefined && {requestId:workId(r.requestId)})}
}
