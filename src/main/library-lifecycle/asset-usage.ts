import {createHash} from 'node:crypto'
import type Database from 'better-sqlite3'
import {ActiveLibraryHostError} from '../../shared/contracts/active-library.contract'
import {validateUsageEntry,type UsageRead,type UsageSave,type UsageSnapshot} from '../../shared/contracts/asset-usage.contract'
import type {VisualAdmission} from '../visual-ai/visual-admission'
import {findManagedSource,readManagedOriginal} from './managed-original-read'
import {readUsageEvidence} from './usage-evidence'

interface UsageLibrary {database:Database.Database;identity:string;generation:string;notebookSession:string}
interface RecordRow {asset_revision:string;source_generation:string;revision:number;format_version:number;entry_json:string;updated_at:string}

const conflict = (message:string):never=>{ throw new ActiveLibraryHostError('asset-usage-conflict',message) }
function sourceFor(a:UsageLibrary,input:UsageRead) {
  if (a.identity!==input.libraryIdentity || a.generation!==input.generation) {
    throw new ActiveLibraryHostError('library-generation-conflict','素材库已切换，请重新打开使用说明。')
  }
  const source = findManagedSource(a,input.assetId)
  if (!source || source.revision!==input.assetRevision || !/^sha256:[a-f0-9]{64}$/.test(source.sourceGeneration)) {
    return conflict('素材版本已变化或暂不可用，请重新核对。')
  }
  return source
}

function snapshot(a:UsageLibrary,input:UsageRead):UsageSnapshot {
  const source = sourceFor(a,input)
  const {database:db} = a
  const result:UsageSnapshot = {
    assetId:input.assetId,assetRevision:source.revision,sourceGeneration:source.sourceGeneration,
    schemaVersion:Number(db.pragma('user_version',{simple:true})),sessionToken:a.notebookSession,revision:0,entry:null
  }
  if (result.schemaVersion<18) return result
  const row = db.prepare('SELECT * FROM asset_usage_records WHERE asset_id=?').get(input.assetId) as RecordRow|undefined
  if (row) {
    result.revision=row.revision
    result.recordedFor={assetRevision:row.asset_revision,sourceGeneration:row.source_generation,updatedAt:row.updated_at}
    if (row.format_version!==1) result.problem='此版本无法读取使用说明，请使用兼容的应用。'
    else {
      try {result.entry=validateUsageEntry(JSON.parse(row.entry_json))}
      catch {result.problem='使用说明无法完整读取，请保留记录并核对备份。'}
    }
  }
  if (input.requestId) {
    const saved=db.prepare('SELECT revision FROM asset_usage_receipts WHERE request_id=? AND asset_id=?')
      .get(input.requestId,input.assetId) as {revision:number}|undefined
    if (saved) result.receipt={requestId:input.requestId,revision:saved.revision}
  }
  return result
}

export async function readAssetUsage(a:UsageLibrary & {root:string;managed:string},input:UsageRead,admission?:VisualAdmission) {
  if (!input.inspectSource) return snapshot(a,input)
  const source=sourceFor(a,input)
  let evidence:NonNullable<UsageSnapshot['evidence']>
  try {
    if (!admission) throw Error('MEDIA_ADMISSION_UNAVAILABLE')
    const permit=await admission.reserveLocalWork('media',256*1024**2,AbortSignal.timeout(8000))
    try {
      const original=await readManagedOriginal(a,input.assetId,input.assetRevision,source.preview,96*1024**2)
      evidence=source.format==='mp4' ? {checked:true,problem:'视频只核对原件摘要，未读取文件内的作者与使用条件。'}
        : await readUsageEvidence(original.bytes)
    } finally {permit.release()}
  } catch {
    evidence={checked:false,problem:'暂时无法核对原件与随附信息，请检查原件或稍后重试。'}
  }
  const latest=snapshot(a,input)
  if (latest.sourceGeneration!==source.sourceGeneration) return conflict('来源版本已变化，请重新核对。')
  return {...latest,evidence}
}

export function checkUsageSave(a:UsageLibrary,input:UsageSave) {
  const view=snapshot(a,input)
  if (input.sessionToken!==a.notebookSession) throw new ActiveLibraryHostError('library-generation-conflict','原会话已结束，请重新核对使用说明。')
  if (input.sourceGeneration!==view.sourceGeneration) return conflict('原件版本已变化，请重新核对。')
  if (view.problem) return conflict(view.problem)
  if (view.schemaVersion<18 && !input.allowUpgrade) throw new ActiveLibraryHostError('asset-usage-upgrade-required','请确认备份并升级至 v18 后保存。')
  if (!view.receipt && view.revision!==input.expectedRevision) return conflict('使用说明已变化，请核对其他位置的修改。')
  return view
}

export async function verifyUsageOriginal(a:UsageLibrary & {root:string;managed:string},input:UsageSave,admission?:VisualAdmission) {
  if (!admission) return conflict('暂时无法核对原件，请稍后重试。')
  const source=sourceFor(a,input)
  try {
    const permit=await admission.reserveLocalWork('media',256*1024**2,AbortSignal.timeout(8000))
    try {
      await readManagedOriginal(a,input.assetId,input.assetRevision,source.preview,96*1024**2)
    } finally {permit.release()}
  } catch {
    return conflict('原件暂不可读或内容已变更，未保存核对结果。请重新核对。')
  }
}

export function persistAssetUsage(a:UsageLibrary,input:UsageSave) {
  const view=checkUsageSave(a,input)
  const {assetId,assetRevision,sourceGeneration,entry,requestId,expectedRevision}=input
  const digest=createHash('sha256').update(JSON.stringify([assetId,assetRevision,sourceGeneration,expectedRevision,entry])).digest('hex')
  const prior=a.database.prepare('SELECT command_digest FROM asset_usage_receipts WHERE request_id=?').get(requestId) as {command_digest:string}|undefined
  if (prior) {
    if (prior.command_digest!==digest) return conflict('请勿用同一请求保存不同的使用说明。')
    return view
  }
  const revision=view.revision+1
  a.database.prepare(`INSERT INTO asset_usage_records(asset_id,asset_revision,source_generation,revision,format_version,entry_json,updated_at)
    VALUES(?,?,?,?,1,?,?) ON CONFLICT(asset_id) DO UPDATE SET asset_revision=excluded.asset_revision,source_generation=excluded.source_generation,
      revision=excluded.revision,entry_json=excluded.entry_json,updated_at=excluded.updated_at`)
    .run(assetId,assetRevision,sourceGeneration,revision,JSON.stringify(entry),new Date().toISOString())
  a.database.prepare('INSERT INTO asset_usage_receipts(request_id,asset_id,command_digest,revision) VALUES(?,?,?,?)')
    .run(requestId,assetId,digest,revision)
  return snapshot(a,input)
}
