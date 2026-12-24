import {validateAssetSearchRequest,type AssetSearchRequest} from './asset-search.contract'
import {validateOrganizationScope,type OrganizationScope} from './library-organization.contract'

export const SMART_FILTER_READ='smart-filters:read'
export const SMART_FILTER_WRITE='smart-filters:write'

export interface SmartCriteria extends Pick<AssetSearchRequest,'query'|'tagScope'|'fields'|'tagQueries'|'sourceSiteId'|
  'folderId'|'aiFolderId'|'mediaType'|'unclassified'|'untagged'|'color'> {
  sort:NonNullable<AssetSearchRequest['sort']>
  mode:'lexical'|'semantic'|'hybrid'|'image'
  spaceId?:string
  imageAssetId?:string
  imageRevision?:string
}
export interface SmartFilter {
  id:string
  name:string
  revision:number
  criteria:SmartCriteria|null
  folderName?:string
  problem?:string
}
export interface SmartFilterRead extends OrganizationScope {requestId?:string}
type Value={name:string;criteria:SmartCriteria}
type Target={id:string;expectedRevision:number}
export type SmartFilterCommand=({kind:'create'}&Value)|({kind:'save'}&Value&Target)|({kind:'delete'}&Target)
export interface SmartFilterWrite extends OrganizationScope {
  sessionToken:string
  allowUpgrade:boolean
  requestId:string
  retryOf?:string
  command:SmartFilterCommand
}
export interface SmartCatalog {
  sessionToken:string
  schemaVersion:number
  filters:SmartFilter[]
  receipt?:{requestId:string;id:string;revision:number;kind:SmartFilterCommand['kind']}
}
const invalid=():never=>{throw Error('SMART_FILTER_INPUT_INVALID')}
function record(value:unknown,allowed:string[]){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))return invalid()
  return value as Record<string,unknown>
}
function id(value:unknown){
  if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:~-]{0,255}$/.test(value))return invalid()
  return value
}
export function validateSmartCriteria(value:unknown):SmartCriteria {
  const data=record(value,['query','sourceSiteId','tagScope','fields','tagQueries','folderId','aiFolderId','mediaType',
    'unclassified','untagged','color','mode','sort','imageAssetId','imageRevision','spaceId'])
  const {mode,imageAssetId,imageRevision,spaceId,...rest}=data
  const {libraryIdentity,generation,limit,...text}=validateAssetSearchRequest({...rest,libraryIdentity:'smart',generation:'smart',limit:1})
  if(!text.sort||text.folderId&&text.aiFolderId||text.fields?.includes('ai-tags')&&text.tagScope!=='includes-pending')return invalid()
  if(text.tagQueries?.some(q=>!['special:untagged','special:ai_pending'].includes(q)&&(!q.startsWith('tag:')||!q.slice(4).trim())))return invalid()
  const base={...text,sort:text.sort}
  if(mode!=='image'&&(imageAssetId!==undefined||imageRevision!==undefined))return invalid()
  if(mode==='lexical'){
    if(spaceId!==undefined)return invalid()
    return {...base,mode}
  }
  if(typeof spaceId!=='string'||!(/^[a-f0-9]{64}$/).test(spaceId)||text.sort!=='relevance')return invalid()
  if(mode==='image'){
    if(typeof imageRevision!=='string'||!imageRevision.trim()||imageRevision.length>256||/[\\/\0\r\n]/u.test(imageRevision))return invalid()
    return {...base,mode,spaceId,imageAssetId:id(imageAssetId),imageRevision}
  }
  if((mode!=='semantic'&&mode!=='hybrid')||!text.query.trim())return invalid()
  return {...base,mode,spaceId}
}

export function validateSmartRead(value:unknown):SmartFilterRead {
  const {requestId,...rest}=record(value,['libraryIdentity','generation','requestId'])
  const scope=validateOrganizationScope(rest)
  return requestId===undefined?scope:{...scope,requestId:id(requestId)}
}
export function validateSmartWrite(value:unknown):SmartFilterWrite {
  const {sessionToken,allowUpgrade,requestId,retryOf,command,...rest}=record(value,
    ['libraryIdentity','generation','sessionToken','allowUpgrade','requestId','retryOf','command'])
  if(typeof allowUpgrade!=='boolean'||retryOf===requestId)return invalid()
  const scope={...validateOrganizationScope(rest),sessionToken:id(sessionToken),requestId:id(requestId),allowUpgrade,...(retryOf===undefined?{}:{retryOf:id(retryOf)})}
  const c=record(command,['kind','id','expectedRevision','criteria','name'])
  const target=():Target=>{
    if(!Number.isSafeInteger(c.expectedRevision)||Number(c.expectedRevision)<1)return invalid()
    return {id:id(c.id),expectedRevision:Number(c.expectedRevision)}
  }
  if(c.kind==='delete'){
    record(c,['kind','id','expectedRevision'])
    return {...scope,command:{kind:'delete',...target()}}
  }
  if(typeof c.name!=='string'||!c.name.trim()||c.name.trim().length>80||/[\x00-\x1f\x7f]/.test(c.name))return invalid()
  const details={name:c.name.trim(),criteria:validateSmartCriteria(c.criteria)}
  if(c.kind==='save')return {...scope,command:{kind:'save',...target(),...details}}
  if(c.kind!=='create')return invalid()
  record(c,['kind','name','criteria'])
  return {...scope,command:{kind:'create',...details}}
}

/** Local recovery stores a proposed definition, never a host session or an image grant. */
export interface SmartFilterDraft {
  kind:SmartFilterCommand['kind']
  id?:string
  expectedRevision?:number
  name:string
  criteria:SmartCriteria|null
  query:string
  requestId?:string
  retryOf?:string
}

export function validateSmartDraft(value:unknown):SmartFilterDraft {
  const d=record(value,['kind','id','expectedRevision','name','criteria','query','requestId','retryOf'])
  if(d.kind!=='save'&&d.kind!=='create'&&d.kind!=='delete')return invalid()
  if(typeof d.name!=='string'||d.name.length>80||typeof d.query!=='string'||d.query.length>1024)return invalid()
  if(d.kind==='create'){
    if(d.id!==undefined||d.expectedRevision!==undefined)return invalid()
  }else{
    id(d.id)
    if(!Number.isSafeInteger(d.expectedRevision)||Number(d.expectedRevision)<1)return invalid()
  }
  if(d.kind!=='delete'||d.criteria!==null)validateSmartCriteria(d.criteria)
  if(d.requestId!==undefined)id(d.requestId)
  if(d.retryOf!==undefined&&id(d.retryOf)===d.requestId)return invalid()
  return d as unknown as SmartFilterDraft
}
