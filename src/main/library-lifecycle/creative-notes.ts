import {createHash} from 'node:crypto'
import {ActiveLibraryHostError} from '../../shared/contracts/active-library.contract'
import {creativeText,validateCreativeEntry,validateCreativeOrigin,type CreativeEntry,type CreativeRead,type CreativeSave,type CreativeSnapshot,type CreativeApproval} from '../../shared/contracts/creative-notes.contract'
import {findManagedSource,readManagedOriginal} from './managed-original-read'
import type {TagIntentBinding} from '../independent-tags/tag-intent-storage'
import type {VisualAdmission} from '../visual-ai/visual-admission'

interface NoteRow {asset_revision:string;source_generation:string;revision:number;format_version:number;entry_json:string;updated_at:string}
const conflict=(message:string):never=>{throw new ActiveLibraryHostError('creative-conflict',message)}
export function revokedReview():never{throw new ActiveLibraryHostError('creative-revoked','助手会话、模型或图片已变化，请核对后重新送审。')}
const hash=(text:string)=>createHash('sha256').update(text).digest('hex')
const digest=(r:CreativeSave)=>hash(JSON.stringify([r.assetId,r.assetRevision,r.field,r.sourceGeneration,r.expectedRevision,r.expectedSchemaVersion,r.mode,r.ticket,r.allowUpgrade,r.text]))
export function readCreativeNote(a:TagIntentBinding,input:CreativeRead):CreativeSnapshot{
 if(a.identity!==input.libraryIdentity||a.generation!==input.generation)throw new ActiveLibraryHostError('library-generation-conflict','素材库已切换，请重新核对创作推演。')
 const {assetId,assetRevision,field,requestId}=input,db=a.database
 const source=findManagedSource(a,assetId)
 if(!source||source.revision!==assetRevision||source.format==='mp4'||!/^sha256:[a-f0-9]{64}$/.test(source.sourceGeneration))return conflict('图片版本已变化或原件不可用，请重新核对。')
 const result:CreativeSnapshot={assetId,assetRevision,field,sourceGeneration:source.sourceGeneration,
   sessionToken:a.notebookSession,schemaVersion:Number(db.pragma('user_version',{simple:true})),revision:0,entry:null}
 if(result.schemaVersion<21)return result
 const row=db.prepare('SELECT * FROM creative_notes WHERE asset_id=? AND field=?').get(assetId,field) as NoteRow|undefined
 if(row){
   result.revision=row.revision
   result.updatedAt=row.updated_at
   if(row.format_version!==1)result.problem='此版本无法读取创作推演，请保留原记录。'
   else{
    try{
     result.entry=validateCreativeEntry(JSON.parse(row.entry_json))
     if(row.asset_revision!==assetRevision||row.source_generation!==source.sourceGeneration)result.problem='推演来自旧图片版本，保留内容供核对。'
    }catch{result.problem='无法完整读取创作推演，请核对备份。'}
   }
 }
 if(requestId){
   const saved=db.prepare('SELECT revision FROM creative_receipts WHERE request_id=? AND asset_id=? AND field=?')
      .get(requestId,assetId,field) as {revision:number}|undefined
   if(saved)result.receipt={requestId,revision:saved.revision}
 }
 return result
}
function reviewed(a:TagIntentBinding,r:CreativeSave,proof?:CreativeApproval){
 if(!proof||r.mode!=='review'||r.ticket!==proof.ticket||!proof.current())return revokedReview()
 const t=proof.target
 if(t.field!==r.field||t.assetId!==r.assetId||t.assetRevision!==r.assetRevision||t.generation!==r.generation||t.libraryIdentity!==r.libraryIdentity)return revokedReview()
 const origin=validateCreativeOrigin(proof.origin)
 if(proof.sources[origin.index-1]?.assetId!==t.assetId)return revokedReview()
 for(const ref of proof.sources){
   const source=findManagedSource(a,ref.assetId)
   if(!source||source.revision!==ref.revision||source.preview!==ref.preview||source.format==='mp4')return revokedReview()
 }
 return {origin,edited:r.text!==creativeText(proof.suggestedText),text:r.text}
}
export function checkCreativeSave(a:TagIntentBinding,r:CreativeSave,proof?:CreativeApproval,upgradedFrom?:number){
 const view=readCreativeNote(a,r)
 if(r.sessionToken!==a.notebookSession)throw new ActiveLibraryHostError('library-generation-conflict','原会话已结束，请重新核对。')
 if(r.sourceGeneration!==view.sourceGeneration)return conflict('原件版本已变化，请重新核对。')
 if(view.problem)return conflict(view.problem)
 if(view.schemaVersion>=21){
  const prior=a.database.prepare('SELECT command_digest FROM creative_receipts WHERE request_id=?').get(r.requestId) as {command_digest:string}|undefined
  if(prior){
    if(!view.receipt||prior.command_digest!==digest(r))return conflict('不能用同一请求保存不同的推演。')
    return {view,entry:null}
  }
 }
 if(view.revision!==r.expectedRevision)return conflict('创作推演已变化，请核对其他位置的修改。')
 const schema=upgradedFrom??view.schemaVersion
 if(schema!==r.expectedSchemaVersion)return conflict('库结构已变化，请重新核对。')
 if(schema<21&&!r.allowUpgrade)throw new ActiveLibraryHostError('creative-upgrade-required','请确认备份数据库并升级至 v21 后再保存。')
 let entry:CreativeEntry
 if(r.mode==='review'){
  entry=reviewed(a,r,proof)
  if(view.schemaVersion>=21&&a.database.prepare('SELECT 1 FROM creative_receipts WHERE approval_digest=?').get(hash(r.ticket)))
   return conflict('这份建议已保存，请先核对已保存的内容。')
 }else{
  if(!view.entry)return conflict('无法修订未保存的创作推演。')
  entry={...view.entry,text:r.text,edited:true}
 }
 return {view,entry}
}
export async function verifyCreativeSources(a:TagIntentBinding&{root:string;managed:string},r:CreativeSave,proof:CreativeApproval|undefined,admission?:VisualAdmission){
 if(!admission)return conflict('暂时无法核对图片原件，请稍后重试。')
 const source=findManagedSource(a,r.assetId)
 if(!source)return revokedReview()
 const refs=r.mode==='review'?proof?.sources:[{assetId:r.assetId,revision:r.assetRevision,preview:source.preview}]
 if(!refs?.length)return revokedReview()
 const permit=await admission.reserveLocalWork('media',256*1024**2,AbortSignal.timeout(8000))
 try{
   for(const ref of refs){
    if(proof&&!proof.current())return revokedReview()
    await readManagedOriginal(a,ref.assetId,ref.revision,ref.preview)
   }
 }catch(e){
  if(e instanceof ActiveLibraryHostError&&e.code==='creative-revoked')throw e
  return conflict('无法核对本次分析的图片原件，请检查素材后重试。')
 }finally{permit.release()}
}
export function persistCreativeNote(a:TagIntentBinding,r:CreativeSave,proof?:CreativeApproval,upgradedFrom?:number){
 if(!a.database.inTransaction)throw Error('CREATIVE_TRANSACTION_REQUIRED')
 const {entry,view}=checkCreativeSave(a,r,proof,upgradedFrom)
 if(!entry)return view
 const next=view.revision+1
 a.database.prepare(`INSERT INTO creative_notes(asset_id,field,asset_revision,source_generation,revision,format_version,entry_json,updated_at)
 VALUES(?,?,?,?,?,1,?,?) ON CONFLICT(asset_id,field) DO UPDATE SET revision=excluded.revision,entry_json=excluded.entry_json,updated_at=excluded.updated_at`)
 .run(r.assetId,r.field,r.assetRevision,r.sourceGeneration,next,JSON.stringify(entry),new Date().toISOString())
 a.database.prepare('INSERT INTO creative_receipts(request_id,asset_id,field,revision,command_digest,approval_digest) VALUES(?,?,?,?,?,?)')
  .run(r.requestId,r.assetId,r.field,next,digest(r),r.mode==='review'?hash(r.ticket):null)
 return readCreativeNote(a,r)
}
