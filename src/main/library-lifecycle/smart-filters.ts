import {createHash,randomUUID} from 'node:crypto'
import type Database from 'better-sqlite3'
import {ActiveLibraryHostError} from '../../shared/contracts/active-library.contract'
import type {AssetSearchRequest} from '../../shared/contracts/asset-search.contract'
import type {AssetSemanticSearchRequest} from '../../shared/contracts/retrieval-workspace.contract'
import {validateSmartCriteria,type SmartCriteria,type SmartFilter,type SmartCatalog,
  type SmartFilterRead,type SmartFilterWrite} from '../../shared/contracts/smart-filter.contract'
import {isKnownLibrarySchemaVersion} from './library-schema-version'

export interface FilterLibrary {
  identity:string
  generation:string
  notebookSession:string
  database:Database.Database
  smartSpace():string|null
}
interface Row {id:string;name:string;revision:number;format_version:number;criteria_json:string;dependencies_json:string}
interface Dependencies {folderName?:string;tags:string[][]}
type Receipt=NonNullable<SmartCatalog['receipt']>&{command_digest:string}
const conflict=(message='智能筛选已变化，请重新读取。当前修改仍然保留。')=>{
  throw new ActiveLibraryHostError('smart-filter-conflict',message)
}
const pause=(message:string):never=>{throw new ActiveLibraryHostError('smart-filter-paused',message)}
const normalize=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase()
const version=(a:FilterLibrary)=>Number(a.database.pragma('user_version',{simple:true}))
const check=(a:FilterLibrary,scope:SmartFilterRead)=>{
  if(scope.libraryIdentity!==a.identity||scope.generation!==a.generation)
    throw new ActiveLibraryHostError('library-generation-conflict','素材库已切换，请重新打开智能筛选。')
  if(!isKnownLibrarySchemaVersion(version(a)))throw new ActiveLibraryHostError('library-schema-invalid','无法解释当前资料库版本。')
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value,(_key,v)=>
  !v||typeof v!=='object'||Array.isArray(v)?v:Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])))).digest('hex')

function dependencies(a:FilterLibrary){
  let names:Map<string,string[]>|undefined
  function tagIds(query:string){
    if(!names){
      names=new Map()
      for(const tag of a.database.prepare('SELECT id,name,aliases FROM tags ORDER BY id').iterate() as Iterable<{id:string;name:string;aliases:string}>){
        for(const word of new Set([tag.name,...JSON.parse(tag.aliases||'[]') as string[]].map(normalize))){
          const ids=names.get(word)??[]
          ids.push(tag.id)
          names.set(word,ids)
        }
      }
    }
    return names.get(normalize(query.slice(4)))??[]
  }
  return (c:SmartCriteria,previous?:Dependencies):Dependencies=>{
    const result:Dependencies={tags:[]}
    if(c.folderId){
      const name=version(a)>=6&&a.database.prepare("SELECT name FROM library_folders WHERE id=? AND kind='assets'").pluck().get(c.folderId)
      if(typeof name!=='string')return pause('原文件夹已不存在。请重新选定范围，同名文件夹不会自动替代。')
      result.folderName=name
    }
    if(c.sourceSiteId&&!a.database.prepare('SELECT 1 FROM assets WHERE source_site_id=? LIMIT 1').get(c.sourceSiteId))
      return pause('指定来源不可用，请核对来源范围。')
    result.tags=(c.tagQueries??[]).filter(q=>q.startsWith('tag:')).map(tagIds)
    if(previous&&digest(previous.tags)!==digest(result.tags))return pause('原标签或别名已变化，请重新确认标签范围。')
    if(result.tags.some(ids=>ids.length===0)&&c.tagScope==='confirmed-only')return pause('找不到已确认的标签，请先核对标签。')
    if(c.imageAssetId){
      const row=a.database.prepare(`SELECT l.revision AS revision,lower(a.file_type) AS type FROM asset_lifecycle l
        JOIN assets a ON a.id=l.design_asset_identity WHERE a.id=? AND l.lifecycle_state='active'`).get(c.imageAssetId) as {revision:string;type:string}|undefined
      if(!row||row.revision!==c.imageRevision||row.type==='mp4')return pause('库内例图不可用或版本已变化，请重新选图。')
    }
    if(c.mode!=='lexical'&&c.spaceId!==a.smartSpace())return pause('原图文检索空间未就绪或已变化。请恢复原空间或重新确认检索方式。')
    return result
  }
}
function project(row:Row,resolve:ReturnType<typeof dependencies>):SmartFilter{
  const item:SmartFilter={id:row.id,name:row.name,revision:row.revision,criteria:null}
  if(row.format_version!==1)return {...item,problem:'当前版本无法解释此筛选，请使用兼容版本。'}
  try{
    const criteria=validateSmartCriteria(JSON.parse(row.criteria_json))
    const previous:Dependencies=JSON.parse(row.dependencies_json)
    if(!previous||!Array.isArray(previous.tags))return {...item,problem:'依赖记录不完整，请重新核对。'}
    item.criteria=criteria
    if(typeof previous.folderName==='string')item.folderName=previous.folderName
    const current=resolve(criteria,previous)
    if(current.folderName)item.folderName=current.folderName
  }catch(e){
    item.problem=e instanceof ActiveLibraryHostError?e.message:'当前版本无法解释全部条件，已暂停执行。'
  }
  return item
}
const find=(a:FilterLibrary,id:string)=>a.database.prepare('SELECT * FROM smart_filters WHERE id=?').get(id) as Row|undefined
const receipt=(a:FilterLibrary,id:string)=>a.database.prepare(`SELECT request_id AS requestId,command_digest,
  filter_id AS id,revision,kind FROM smart_filter_receipts WHERE request_id=?`).get(id) as Receipt|undefined

export function readSmartFilters(a:FilterLibrary,scope:SmartFilterRead):SmartCatalog{
  check(a,scope)
  const catalog:SmartCatalog={sessionToken:a.notebookSession,schemaVersion:version(a),filters:[]}
  if(catalog.schemaVersion<17)return catalog
  const resolve=dependencies(a)
  const rows=a.database.prepare('SELECT * FROM smart_filters ORDER BY rowid').all() as Row[]
  catalog.filters=rows.map(row=>project(row,resolve))
  const saved=scope.requestId&&receipt(a,scope.requestId)
  if(saved)catalog.receipt={requestId:saved.requestId,id:saved.id,revision:saved.revision,kind:saved.kind}
  return catalog
}

export function checkSmartWrite(a:FilterLibrary,input:SmartFilterWrite){
  check(a,input)
  if(input.sessionToken!==a.notebookSession)throw new ActiveLibraryHostError('library-generation-conflict','原会话已结束，请先核对已保存的版本。')
  if(version(a)<17){
    if(!input.allowUpgrade)throw new ActiveLibraryHostError('smart-filter-upgrade-required','请确认备份并升级至 v17，旧版应用无法打开升级后的资料库。')
    if(input.command.kind!=='create')return conflict()
    dependencies(a)(input.command.criteria)
  }
}

export function writeSmartFilter(a:FilterLibrary,input:SmartFilterWrite):SmartCatalog{
  checkSmartWrite(a,input)
  const {requestId,command}=input,db=a.database
  const saved=receipt(a,requestId),hash=digest(command)
  if(saved){
    if(saved.command_digest!==hash)conflict('同一保存请求不能用于不同的修改。')
    return readSmartFilters(a,input)
  }
  if(input.retryOf && receipt(a,input.retryOf))return conflict('原请求已经保存，请先核对当前筛选。')
  const id=command.kind==='create'?'filter:'+randomUUID():command.id
  const previous=command.kind==='create'?undefined:find(a,id)
  if(command.kind!=='create'&&(!previous||previous.revision!==command.expectedRevision))conflict()
  const revision=(previous?.revision??0)+1
  if(!Number.isSafeInteger(revision))return pause('智能筛选版本已达上限。')
  if(command.kind==='delete')db.prepare('DELETE FROM smart_filters WHERE id=?').run(id)
  else{
    if(previous&&previous.format_version!==1)return pause('不能覆盖其它版本保存的定义，请使用兼容版本。')
    const refs=dependencies(a)(command.criteria)
    db.prepare(`INSERT INTO smart_filters(id,name,revision,format_version,criteria_json,dependencies_json) VALUES(?,?,?,1,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,revision=excluded.revision,
      criteria_json=excluded.criteria_json,dependencies_json=excluded.dependencies_json`)
      .run(id,command.name,revision,JSON.stringify(command.criteria),JSON.stringify(refs))
  }
  const record=db.prepare('INSERT INTO smart_filter_receipts(request_id,command_digest,filter_id,revision,kind) VALUES(?,?,?,?,?)')
  record.run(requestId,hash,id,revision,command.kind)
  // Reserve the first attempt in the same transaction so a delayed write cannot create a second filter.
  if(input.retryOf)record.run(input.retryOf,hash,id,revision,command.kind)
  return readSmartFilters(a,input)
}

type Search=AssetSearchRequest|AssetSemanticSearchRequest
function predicate(input:Search|SmartCriteria){
  return {
    mode:'mode' in input?input.mode:'lexical',imageAssetId:'imageAssetId' in input?input.imageAssetId:undefined,
    query:input.query,sourceSiteId:input.sourceSiteId,folderId:input.folderId,aiFolderId:input.aiFolderId,
    untagged:Boolean(input.untagged),unclassified:Boolean(input.unclassified),mediaType:input.mediaType,
    sort:input.sort??'relevance',tagScope:input.tagScope,tagQueries:input.tagQueries??[],color:input.color,fields:input.fields
  }
}
export function checkSmartSearch(a:FilterLibrary,input:Search){
  if(!input.smartFilter)return
  const {id,revision}=input.smartFilter
  const row=version(a)>=17?find(a,id):undefined
  if(!row||row.revision!==revision)return conflict()
  const item=project(row,dependencies(a))
  if(!item.criteria||item.problem)return pause(item.problem??'智能筛选已暂停，请核对条件。')
  if(('externalGrant' in input&&input.externalGrant)||digest(predicate(item.criteria))!==digest(predicate(input)))
    return pause('当前条件与已保存的智能筛选不同，请重新打开。')
}
