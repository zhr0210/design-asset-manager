import type {OrganizationScope} from './library-organization.contract'
export type WorkScope=OrganizationScope
export interface WorkSetSource {assetId:string;revision:string}
export type WorkResult<T>={success:true;value:T}|{success:false;error:string;code?:string}
const invalid=():never=>{throw Error('WORK_SET_INPUT_INVALID')}
export function workRecord(v:unknown,keys:string[]):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))return invalid();return v as Record<string,unknown>}
export function workId(v:unknown){if(typeof v!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:~-]{0,255}$/.test(v))return invalid();return v}
export function validateWorkScope(v:unknown):WorkScope {const r=workRecord(v,['libraryIdentity','generation']);return{libraryIdentity:workId(r.libraryIdentity),generation:workId(r.generation)}}
export function validateWorkSources(input:unknown,assetIds:readonly string[]):WorkSetSource[]{
  if(!Array.isArray(input)||input.length>assetIds.length)return invalid()
  const members=new Set(assetIds)
  return input.map(source=>{
   const entry=workRecord(source,['assetId','revision']),assetId=workId(entry.assetId)
   if(!members.delete(assetId)||typeof entry.revision!=='string'||!entry.revision||entry.revision.length>256||
     entry.revision.trim()!==entry.revision||/[\\/\0\r\n]/u.test(entry.revision))return invalid()
   return {assetId,revision:entry.revision}
  })
}
/** Recovery journals alone may read old content. Public writes remain strict. */
export function projectRetiredWorkSetDraft(value:unknown):unknown {
 if(!value||typeof value!=='object'||Array.isArray(value))return value
 const {note:_note,colors:_colors,...retained}=value as Record<string,unknown>
 return retained
}
