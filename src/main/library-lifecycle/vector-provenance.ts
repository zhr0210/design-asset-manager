import type Database from 'better-sqlite3'
import {createHash} from 'node:crypto'
import {type VectorProvenance,validateTraceOptions} from '../../shared/contracts/vector-trace.contract'
import {MAX_VECTOR_BYTES,verifyVectorBytes} from '../image-tools/vector-document'

export const vectorHash=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex')

export function verifyTraceMetadata(input:unknown,bytes:Uint8Array) {
  const metadata=input as VectorProvenance
  if (metadata?.kind!=='vector-trace' || metadata.version!==1 ||
      ![metadata.sourceAssetId,metadata.sourceTitle,metadata.sourceRevision,metadata.previewGeneration].every(value=>
        typeof value==='string' && value.length>0 && value.length<=512 && !/[\u0000-\u001f]/u.test(value)) ||
      !['preview','original'].includes(metadata.source) || !/^[a-f0-9]{64}$/.test(metadata.sourceHash) ||
      !/^[a-f0-9]{64}$/.test(metadata.previewDigest) || vectorHash(bytes)!==metadata.digest) throw Error('VECTOR_EVIDENCE_INVALID')
  const {sourceAssetId,sourceTitle,sourceRevision,source,sourceHash,previewGeneration,digest}=metadata
  const info:VectorProvenance={kind:'vector-trace',version:1,sourceAssetId,sourceTitle,sourceRevision,source,sourceHash,
    previewGeneration,digest,previewDigest:metadata.previewDigest,options:validateTraceOptions(metadata.options)}
  return {info,geometry:verifyVectorBytes(bytes)}
}

export function checkVectorName(value:string) {
  if (typeof value!=='string' || value.length>150 || value.startsWith('.') || !value.endsWith('.svg') ||
      value.trim()!==value || /[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(value)) throw Error('VECTOR_NAME_INVALID')
  return value
}

export function readTraceRecord(db:Database.Database,library:string,assetId:string) {
  const row=db.prepare(`SELECT i.metadata_json AS metadata,i.byte_length AS bytes,i.sha256 AS digest,i.file_name AS name
    FROM image_variant_intents i JOIN assets a ON a.id='variant-asset:' || i.request_id
    WHERE a.id=? AND a.file_type='svg' AND a.capture_method='vector-trace'
      AND i.library_identity=? AND i.state='completed' AND a.file_name=i.file_name
      AND a.image_metadata_json=i.metadata_json`).get(assetId,library) as
    {metadata:string;bytes:number;digest:string;name:string}|undefined
  if (!row || !Number.isSafeInteger(row.bytes) || row.bytes<1 || row.bytes>MAX_VECTOR_BYTES ||
      row.metadata.length>16384) throw Error('VECTOR_RECORD_UNAVAILABLE')
  const info=JSON.parse(row.metadata) as VectorProvenance
  if (info?.kind!=='vector-trace' || info.version!==1 || info.digest!==row.digest ||
      !/^[a-f0-9]{64}$/.test(info.previewDigest)) throw Error('VECTOR_EVIDENCE_INVALID')
  return {info,fileName:checkVectorName(row.name),bytes:row.bytes}
}
