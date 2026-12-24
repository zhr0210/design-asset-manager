import {workId,workRecord,validateWorkSources,type WorkScope} from './work-set.contract'
import {assistantLimit,assistantQuants,splashIdentity,type AssistantEngine,type AssistantQuant} from './assistant.contract'

export const CREATIVE_READ='creative-notes:read'
export const CREATIVE_SAVE='creative-notes:save'
export const creativeLimit=8000
export type CreativeField='idea'|'prompt'
export interface CreativeTarget extends WorkScope{
 assetId:string
 assetRevision:string
 field:CreativeField
}
export interface CreativeOrigin{
 index:number
 engine:AssistantEngine
 quant:string
 repository?:string
 fingerprint:string
 controlled:boolean
}
export interface CreativeEntry{
 text:string
 origin:CreativeOrigin
 edited:boolean
}
export type CreativeRead=CreativeTarget&{requestId?:string}
interface Version {
 expectedRevision:number
 sourceGeneration:string
}
export type CreativeSave=CreativeTarget & Version & {
 expectedSchemaVersion:number
 sessionToken:string
 requestId:string
 text:string
 allowUpgrade:boolean
} & ({mode:'review';ticket:string}|{mode:'revise';ticket?:never})
/** Lives in Host memory only. Never accepted as part of a Client command. */
export interface CreativeApproval{
 target:CreativeTarget
 ticket:string
 origin:CreativeOrigin
 suggestedText:string
 sources:{assetId:string;revision:string;preview:string}[]
 current():boolean
}
export interface CreativeSnapshot{
 assetId:string
 assetRevision:string
 field:CreativeField
 sessionToken:string
 sourceGeneration:string
 schemaVersion:number
 revision:number
 entry:CreativeEntry|null
 updatedAt?:string
 receipt?:{requestId:string;revision:number}
 problem?:string
}
export type CreativeDraft=Version&{
 assetRevision:string
 base:string|null
 text:string
 requestId?:string
} & ({mode:'review';proposal:{origin:string;text:string}}|{mode:'revise';proposal?:never})

function invalid():never { throw Error('请重新核对创作推演。') }
function string(value:unknown,limit:number){
 if(typeof value!=='string'||value.length>limit||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value))invalid()
 return value
}
export function creativeText(value:unknown){
 const text=string(value,creativeLimit).trim()
 if(!text)invalid()
 return text
}
const targetKeys=['libraryIdentity','generation','assetId','assetRevision','field','requestId']
function revision(assetId:string,value:unknown){return validateWorkSources([{assetId,revision:value}],[assetId])[0].revision}
function target(r:Record<string,unknown>):CreativeTarget{
 const assetId=workId(r.assetId)
 if(r.field!=='idea'&&r.field!=='prompt')invalid()
 return {libraryIdentity:workId(r.libraryIdentity),generation:workId(r.generation),assetId,assetRevision:revision(assetId,r.assetRevision),field:r.field}
}
function version(r:Record<string,unknown>):Version{
 if(typeof r.sourceGeneration!=='string'||!/^sha256:[a-f0-9]{64}$/.test(r.sourceGeneration)||
 !Number.isSafeInteger(r.expectedRevision)||Number(r.expectedRevision)<0||Number(r.expectedRevision)>=Number.MAX_SAFE_INTEGER)invalid()
 return {expectedRevision:Number(r.expectedRevision),sourceGeneration:r.sourceGeneration}
}
export function validateCreativeRead(value:unknown):CreativeRead{
 const r=workRecord(value,targetKeys)
 return {...target(r),...(r.requestId!==undefined&&{requestId:workId(r.requestId)})}
}
export function validateCreativeSave(value:unknown):CreativeSave{
 const keys=[...targetKeys,'sourceGeneration','expectedRevision','expectedSchemaVersion','sessionToken','allowUpgrade','mode','text']
 const r=workRecord(value,[...keys,'ticket'])
 if(typeof r.allowUpgrade!=='boolean'||!Number.isSafeInteger(r.expectedSchemaVersion)||Number(r.expectedSchemaVersion)<1)invalid()
 const data={...target(r),...version(r),requestId:workId(r.requestId),text:creativeText(r.text),sessionToken:workId(r.sessionToken),
  allowUpgrade:r.allowUpgrade,expectedSchemaVersion:Number(r.expectedSchemaVersion)}
 if(r.mode==='review')return {...data,mode:r.mode,ticket:workId(r.ticket)}
 if(r.mode!=='revise'||Object.hasOwn(r,'ticket')||data.expectedRevision<1)invalid()
 return {...data,mode:r.mode}
}
export function validateCreativeOrigin(value:unknown):CreativeOrigin{
 const r=workRecord(value,['index','engine','quant','controlled','fingerprint','repository'])
 if(!Number.isSafeInteger(r.index)||Number(r.index)<1||Number(r.index)>assistantLimit||typeof r.controlled!=='boolean'||
 (r.engine!=='Splash'&&r.engine!=='Strata'&&r.engine!=='Host')||
 (r.repository===undefined ? !assistantQuants.includes(r.quant as AssistantQuant)
  : r.engine==='Strata'||r.controlled||!splashIdentity(r.repository,r.quant))||
 typeof r.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(r.fingerprint))invalid()
 return {index:Number(r.index),engine:r.engine,quant:r.quant as string,...(typeof r.repository==='string'?{repository:r.repository}:{}),controlled:r.controlled,fingerprint:r.fingerprint}
}
export function validateCreativeEntry(value:unknown):CreativeEntry{
 const r=workRecord(value,['text','origin','edited'])
 if(typeof r.edited!=='boolean')invalid()
 return {text:creativeText(r.text),origin:validateCreativeOrigin(r.origin),edited:r.edited}
}
export function validateCreativeDraft(value:unknown):CreativeDraft{
 const r=workRecord(value,['mode','proposal','base','sourceGeneration','expectedRevision','assetRevision','text','requestId'])
 const data={...version(r),assetRevision:revision('draft',r.assetRevision),base:r.base===null?null:creativeText(r.base),
  text:string(r.text,creativeLimit),...(r.requestId!==undefined&&{requestId:workId(r.requestId)})}
 if((data.base===null)!==(data.expectedRevision===0))invalid()
 if(r.mode==='review'){
  const p=workRecord(r.proposal,['origin','text'])
  return {...data,mode:r.mode,proposal:{text:creativeText(p.text),origin:string(p.origin,256)}}
 }
 if(r.mode!=='revise'||Object.hasOwn(r,'proposal')||!data.base)invalid()
 return {...data,mode:r.mode}
}
