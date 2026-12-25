import {readAssetContext} from '../library-lifecycle/active-library-asset-queries'
import {randomUUID} from 'node:crypto'
import {isKnownLibrarySchemaVersion} from '../library-lifecycle/library-schema-version'
import type {TagDecisionPrepare,TagDecisionCommit,TagDecisionContext} from '../../shared/contracts/tag-decision.contract'
import {normalizeDecisionLabel,TAG_DECISION_NORMALIZATION} from '../../shared/contracts/tag-decision.contract'
import {readTagIntentContext,tagIntentFail,type TagIntentBinding} from './tag-intent-storage'
import {readCurrentTag} from './tag-execution-storage'

export function readTagDecisionContext(a:TagIntentBinding,input:TagDecisionPrepare):TagDecisionContext{
 const c=readTagIntentContext(a,input)
 if(!['confirm','reject','correct'].includes(input.decision)||typeof input.evidenceId!=='string'||typeof input.tag!=='string'||!input.tag.trim()||input.tag.length>80)tagIntentFail('TAG_DECISION_INVALID')
 // Before independent tagging, the existing library upgrade seeds current
 // suggestions from the newest visual result with this same evidence identity.
 const legacy=c.schemaVersion<10?readAssetContext(a.database,[input.assetId]).assets[0]?.visualAi:undefined
 const current=legacy?{...legacy,evidenceId:'seed:'+legacy.evidenceId,sourceFamily:'visual-ai-v1' as const,normalizationVersion:'visual-ai-v1'}
   :c.schemaVersion>=10?readCurrentTag(a,input.assetId):null
 if(!current||current.evidenceId!==input.evidenceId)return tagIntentFail('TAG_DECISION_SOURCE_CHANGED')
 const raw=legacy?.tags??JSON.parse((a.database.prepare('SELECT tags_json FROM independent_tag_evidence WHERE id=? AND asset_id=?')
   .get(current.evidenceId,input.assetId) as {tags_json:string}).tags_json) as string[]
 const tag=raw.find(t=>normalizeDecisionLabel(t)===normalizeDecisionLabel(input.tag))
 if(!tag||(input.decision==='confirm'&&!current.tags.includes(tag)))return tagIntentFail('TAG_DECISION_SOURCE_CHANGED')
 let replacement:string|undefined
 if(input.decision==='correct'){
  if(typeof input.replacement!=='string'||/[\u0000-\u001f\u007f]/.test(input.replacement))return tagIntentFail('TAG_DECISION_INVALID')
  replacement=input.replacement.trim()
  if(!replacement||replacement.length>80||normalizeDecisionLabel(replacement)===normalizeDecisionLabel(tag))return tagIntentFail('TAG_DECISION_INVALID')
  if(!(input as TagDecisionCommit).undo&&!current.pendingTags.includes(tag))return tagIntentFail('TAG_DECISION_SOURCE_CHANGED')
 }else if(input.replacement!==undefined)return tagIntentFail('TAG_DECISION_INVALID')
 return{...(replacement?{replacement}:{}),schemaVersion:c.schemaVersion,sessionToken:c.sessionToken,evidenceId:current.evidenceId,tag,assetRevision:c.asset.revision,previewGeneration:c.asset.previewGeneration,sourceFamily:current.sourceFamily,sourceNormalizationVersion:current.normalizationVersion}
}
/** Undo only the relation and rejection created by this decision in the current library session. */
export function writeTagDecision(a:TagIntentBinding,input:TagDecisionCommit){
 const c=readTagDecisionContext(a,input)
 if(input.sessionToken!==c.sessionToken)tagIntentFail('TAG_INTENT_SESSION_EXPIRED')
 if(typeof input.allowUpgrade!=='boolean'||!isKnownLibrarySchemaVersion(input.expectedSchemaVersion,10)||input.expectedSchemaVersion>c.schemaVersion)tagIntentFail('TAG_DECISION_REVIEW_STALE')
 const normalized=normalizeDecisionLabel(c.tag),now=input.decidedAt??new Date().toISOString()
 if(input.undo){
  if(!input.actionId||!input.decidedAt)tagIntentFail('TAG_DECISION_INVALID')
  if(input.decision!=='confirm'){
   const removed=a.database.prepare('DELETE FROM independent_tag_rejections WHERE asset_id=? AND evidence_id=? AND normalized_label=? AND created_at=?')
     .run(input.assetId,c.evidenceId,normalized,now)
   if(!removed.changes)tagIntentFail('TAG_DECISION_SOURCE_CHANGED')
  }
  if(input.decision!=='reject'){
   const row=a.database.prepare("DELETE FROM asset_tags WHERE asset_id=? AND source='manual' AND created_at=? AND updated_at=? AND json_valid(raw_value) AND json_extract(raw_value,'$.decisionId')=? RETURNING tag_id")
     .get(input.assetId,now,now,input.actionId) as {tag_id:string}|undefined
   if(row)a.database.prepare("UPDATE tags SET usage_count=(SELECT COUNT(*) FROM asset_tags WHERE tag_id=? AND status='confirmed') WHERE id=?").run(row.tag_id,row.tag_id)
   else if(input.decision==='confirm')tagIntentFail('TAG_DECISION_SOURCE_CHANGED')
  }
  return
 }
 if(input.decision!=='confirm'){
  if(c.schemaVersion<11)tagIntentFail('TAG_DECISION_UPGRADE_REQUIRED')
  const rejection=a.database.prepare('INSERT OR IGNORE INTO independent_tag_rejections VALUES(?,?,?,?,?,?,?,?,?,?)').run(input.assetId,c.assetRevision,c.previewGeneration,c.sourceFamily,c.sourceNormalizationVersion,TAG_DECISION_NORMALIZATION,normalized,c.evidenceId,c.tag,now)
  if(input.actionId&&!rejection.changes)tagIntentFail('TAG_DECISION_SOURCE_CHANGED')
  if(input.decision==='reject')return
 }
 const manual=c.replacement??c.tag
 const confirmed=a.database.prepare("SELECT t.name FROM asset_tags a JOIN tags t ON t.id=a.tag_id WHERE a.asset_id=? AND a.status='confirmed'").all(input.assetId) as {name:string}[]
 if(confirmed.some(t=>normalizeDecisionLabel(t.name)===normalizeDecisionLabel(manual)))return
 const existing=a.database.prepare("SELECT id FROM tags WHERE normalized_name=? AND type='custom'").get(manual.toLocaleLowerCase()) as {id:string}|undefined
 const id=existing?.id??`tag:${randomUUID()}`
 if(!existing)a.database.prepare("INSERT INTO tags(id,name,normalized_name,slug,type,description,aliases,is_category,is_system,usage_count,created_at,updated_at) VALUES(?,?,?,?,'custom','','[]',0,0,0,?,?)").run(id,manual,manual.toLocaleLowerCase(),id,now,now)
 a.database.prepare("INSERT OR IGNORE INTO asset_tags(id,asset_id,tag_id,source,confidence,status,model_name,raw_value,created_by,created_at,updated_at) VALUES(?,?,?,'manual',1,'confirmed',NULL,?,'user',?,?)").run(`${input.assetId}_${id}_manual`,input.assetId,id,JSON.stringify({decisionId:input.actionId,tagEvidenceId:c.evidenceId,sourceFamily:c.sourceFamily,...(c.replacement?{correctedFrom:c.tag}:{})}),now,now)
 a.database.prepare("UPDATE tags SET usage_count=(SELECT COUNT(*) FROM asset_tags WHERE tag_id=? AND status='confirmed') WHERE id=?").run(id,id)
}
