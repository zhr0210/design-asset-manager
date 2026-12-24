import {isKnownLibrarySchemaVersion} from '../library-lifecycle/library-schema-version'
import type {VisualTranscription} from '../../shared/contracts/asset-ocr.contract'
import type {VisualAiEvidence} from '../../shared/contracts/visual-ai.contract'

// A visual response can omit reading text by contract. Only a dedicated full
// observation can assert empty coverage. Match the immutable preview across trash/restore.
export function visualTextProjection(version:number) {
  if (!isKnownLibrarySchemaVersion(version,2)) return 'NULL AS transcription, NULL AS visualEdit, 0 AS visualRevision'
  const edits=isKnownLibrarySchemaVersion(version,20)
  const editFrom='FROM visual_transcription_edits t WHERE t.asset_id=a.id AND t.preview_generation=c.grid_thumbnail_ref'
  return `(SELECT e.evidence_json FROM visual_ai_evidence e
    WHERE e.asset_id=a.id AND e.preview_generation=c.grid_thumbnail_ref
      AND CASE WHEN json_valid(e.evidence_json) THEN
        length(trim(json_extract(e.evidence_json,'$.output.ocrText'),char(9,10,13,32)))>0 END
    ORDER BY e.created_at DESC,e.id DESC LIMIT 1) AS transcription,
    ${edits?`(SELECT t.edited_text ${editFrom})`:'NULL'} AS visualEdit,
    ${edits?`(SELECT t.revision ${editFrom})`:'0'} AS visualRevision`
}

export function visualText(row:Record<string,unknown>):VisualTranscription|undefined {
  if (typeof row.transcription!=='string') return
  const e=JSON.parse(row.transcription) as VisualAiEvidence
  const text=e?.output?.ocrText
  if (!e?.id || typeof e.id!=='string' || e.assetId!==row.id || e.previewGeneration!==row.thumbnailRef ||
      e.recipe!=='visual-ai-v1' || e.inputScope!=='controlled-preview-rgb' || !/^[a-f0-9]{64}$/.test(e.inputSha256) ||
      !Number.isFinite(Date.parse(e.createdAt)) || typeof e.model!=='string' ||
      typeof text!=='string' || !text.trim() || text.length>16000) return
  return {id:e.id,model:e.model,text,createdAt:e.createdAt,sourceRef:e.previewGeneration,inputSha256:e.inputSha256}
}
