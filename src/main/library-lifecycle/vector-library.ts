import {isKnownLibrarySchemaVersion} from './library-schema-version'
import type Database from 'better-sqlite3'
import {ActiveLibraryHostError} from '../../shared/contracts/active-library.contract'
import {validateVectorRequest,type VectorLibraryStatus,type VectorLibraryScope,type VectorIntake,
  type StoredVectorScope,type VectorProvenance} from '../../shared/contracts/vector-trace.contract'
import {readTraceRecord,verifyTraceMetadata,checkVectorName,vectorHash} from './vector-provenance'
import {readVariantIntent} from './image-variant-intents'
import {findManagedSource,readManagedOriginal} from './managed-original-read'
import {MAX_VECTOR_BYTES,verifyVector} from '../image-tools/vector-document'

interface Binding {
  database:Database.Database
  root:string
  managed:string
  identity:string
  generation:string
  notebookSession:string
}

const changed=()=>new ActiveLibraryHostError('library-generation-conflict','来源、版本或素材库已变化，请重新核对。')
const failure=()=>new ActiveLibraryHostError('library-recovery-required','无法核对描摹文件或入库记录，请检查资料库管理中的待恢复项目。')

function checkScope(active:Binding,scope:VectorLibraryScope) {
  if (scope.libraryIdentity!==active.identity || scope.generation!==active.generation) throw changed()
}

export function validateVectorIntake(raw:VectorIntake) {
  const {sessionToken,expectedSchemaVersion,allowUpgrade,previewGeneration,sourceHash,sourceIdentity,document,fileName,...request}=raw
  const value=validateVectorRequest(request)
  if (!sessionToken || !isKnownLibrarySchemaVersion(expectedSchemaVersion) ||
      typeof allowUpgrade!=='boolean' || !previewGeneration || !/^[a-f0-9]{64}$/.test(sourceHash) ||
      (value.source==='original' ? !sourceIdentity : sourceIdentity!==undefined)) throw changed()
  verifyVector(document)
  return {...value,sessionToken,expectedSchemaVersion,allowUpgrade,previewGeneration,sourceHash,sourceIdentity,
    document,fileName:checkVectorName(fileName)}
}

export function checkVectorSource(active:Binding,request:VectorIntake,signal?:AbortSignal) {
  checkScope(active,request)
  if (signal?.aborted || request.sessionToken!==active.notebookSession) throw changed()
  const source=findManagedSource(active,request.assetId)
  if (!source || !['png','jpeg','webp'].includes(source.format) || source.revision!==request.sourceRevision ||
      source.preview!==request.previewGeneration) throw changed()
}

export async function verifyVectorInput<T extends Binding>(active:T,input:VectorIntake,
  preview:(active:T,id:string)=>Promise<Uint8Array>,signal?:AbortSignal) {
  checkVectorSource(active,input,signal)
  const original=input.source==='original' ?
    await readManagedOriginal(active,input.assetId,input.sourceRevision,input.previewGeneration) : undefined
  const bytes=original?.bytes ?? await preview(active,input.assetId)
  if (original?.identity!==input.sourceIdentity || vectorHash(bytes)!==input.sourceHash) throw changed()
  checkVectorSource(active,input,signal)
  const title=active.database.prepare('SELECT title FROM assets WHERE id=?').pluck().get(input.assetId)
  if (typeof title!=='string') throw changed()
  const metadata:Omit<VectorProvenance,'previewDigest'>={kind:'vector-trace',version:1,sourceAssetId:input.assetId,sourceTitle:title,
    sourceRevision:input.sourceRevision,source:input.source,sourceHash:input.sourceHash,previewGeneration:input.previewGeneration,
    digest:vectorHash(input.document),options:input.options}
  return metadata
}

export async function readStoredVector(active:Binding,input:StoredVectorScope) {
  checkScope(active,input)
  const source=findManagedSource(active,input.assetId)
  if (!source || source.format!=='svg' || input.revision!==source.revision || !input.assetId.startsWith('variant-asset:')) throw changed()
  const original=await readManagedOriginal(active,input.assetId,input.revision,source.preview,MAX_VECTOR_BYTES)
  const record=readTraceRecord(active.database,active.identity,input.assetId)
  if ('sha256:'+record.info.digest!==source.sourceGeneration || record.bytes!==original.bytes.length) throw failure()
  const {info}=verifyTraceMetadata(record.info,original.bytes)
  return {fileName:record.fileName,bytes:original.bytes,info}
}

export async function readVectorStatus(active:Binding,scope:VectorLibraryScope,requestId?:string):Promise<VectorLibraryStatus> {
  checkScope(active,scope)
  const schemaVersion=Number(active.database.pragma('user_version',{simple:true}))
  const status={sessionToken:active.notebookSession,schemaVersion}
  const intent=requestId && readVariantIntent(active.database,active.identity,requestId)
  if (!intent) return {...status,outcome:'absent'}
  if (JSON.parse(intent.metadata_json)?.kind!=='vector-trace') throw failure()
  if (intent.state==='pending') return {...status,outcome:'pending',digest:intent.sha256}
  const assetId='variant-asset:'+requestId
  const source=findManagedSource(active,assetId)
  if (!source) throw changed()
  const {info}=await readStoredVector(active,{...scope,assetId,revision:source.revision})
  return {...status,outcome:'saved',assetId,digest:info.digest}
}

export async function existingTrace(active:Binding,input:VectorIntake,metadata:VectorProvenance) {
  const intent=readVariantIntent(active.database,active.identity,input.requestId)
  if (!intent) return
  if (intent.metadata_json!==JSON.stringify(metadata) || intent.sha256!==metadata.digest || intent.file_name!==input.fileName) throw changed()
  const result=await readVectorStatus(active,input,input.requestId)
  if (result.outcome!=='saved' || !result.assetId) throw failure()
  return {assetId:result.assetId}
}
