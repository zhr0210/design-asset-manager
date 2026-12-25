import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import Database from 'better-sqlite3'
import type {VisualAdmission} from '../visual-ai/visual-admission'
import {readAssets} from '../library-lifecycle/active-library-asset-queries'
import {decodeVector,validateRetrievalVectors} from './vector-storage'
import {similarityPages} from './similarity-review'
import {cosine,insertCandidate,reciprocalRank} from './ranking'
import {publicCode} from './retrieval-model-library'
import {createSpaceMigration,retrievalView as view} from './space-migration'
import {searchFolderMembers} from '../asset-search/folder-scope'
import {assetMeaningText,projectAssetDiscovery,refreshAssetDiscoveryMatch,type AssetDiscoveryExplanation,type AssetDiscoveryEvidence} from '../../shared/workflows/asset-discovery.workflow'
import type {ActiveLibraryAssetProjection} from '../../shared/contracts/active-library.contract'
import type {AssetSearchRequest,AssetSearchPage,AssetSearchIndexStatus} from '../../shared/contracts/asset-search.contract'
import {retrievalEncoder,type RetrievalQualification,type RetrievalGenerationRequest,type RetrievalCoverage,type AssetSemanticSearchRequest,type AssetSemanticSearchPage,type SimilarityReviewRequest} from '../../shared/contracts/retrieval-workspace.contract'

export interface RetrievalRuntimePort {
  subjectImages?():Promise<Uint8Array[]>
  currentSpace():RetrievalQualification|null
  qualificationForSpace?(spaceId:string):RetrievalQualification|null
  embedImages(images:Uint8Array[],signal:AbortSignal,priority?:'foreground'|'background',spaceId?:string):Promise<{vectors:number[][];space:RetrievalQualification}>
  embedTexts(texts:string[],signal:AbortSignal,priority?:'foreground'|'background',spaceId?:string):Promise<{vectors:number[][];space:RetrievalQualification}>
  /** For encoders that place an asset's own words in the space of its picture. */
  embedDocuments?(texts:string[],signal:AbortSignal,spaceId?:string):Promise<{vectors:number[][];space:RetrievalQualification}>
}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const storageCode=(error:unknown)=>['ENOSPC','EDQUOT','SQLITE_FULL'].includes((error as NodeJS.ErrnoException)?.code??'')?
  'RETRIEVAL_STORAGE_FULL':publicCode(error)
function textFallbackReason(error:unknown) {
  const code=publicCode(error)
  switch(code){
    case 'LOCAL_MODEL_CHANGED':case 'RETRIEVAL_NOT_QUALIFIED':
    case 'RETRIEVAL_RUNTIME_UNAVAILABLE':case 'RETRIEVAL_PYTHON_REQUIRED':
    case 'RETRIEVAL_RUNTIME_EXITED':case 'RETRIEVAL_STREAM_FAILED':case 'RETRIEVAL_RUNTIME_FAILED':
    case 'RETRIEVAL_LOAD_TIMEOUT':case 'RETRIEVAL_EXECUTION_FAILED':
      return '搜索模型暂时不可用，请在“AI 与模型”里核对。'
    case 'RETRIEVAL_RUNTIME_BUSY':case 'AI_MEMORY_WAIT':case 'LOCAL_OOM':case 'RETRIEVAL_RESOURCE_ESTIMATE_EXCEEDED':
      return '图文运行器忙或可用资源不足。'
    case 'RETRIEVAL_HOST_UNREACHABLE':
      return '推理服务暂时连不上，先按文字查找。'
    case 'RETRIEVAL_WARMING_UP':
      return '搜索模型正在启动，先按文字查找。'
    case 'RETRIEVAL_QUERY_TOO_LONG':
      return '搜索词超出图文模型可处理的长度。'
  }
  return undefined
}
/** A sleeping model takes seconds to load. The request keeps running to wake it; the words are answered meanwhile. */
function answerSoon<T>(work:Promise<T>,impatient:boolean):Promise<T>{
  if(!impatient)return work
  let timer:ReturnType<typeof setTimeout>|undefined
  work.catch(()=>{})
  return Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('RETRIEVAL_WARMING_UP')),1500)})]).finally(()=>clearTimeout(timer))
}
const BASELINE_RECIPE='everyday-words-24-mean-v1'
/** Names the words a saved text vector was made from. After an edit it no longer matches, and the old vector is not used. */
const wordsOf=(a:ActiveLibraryAssetProjection)=>{const text=assetMeaningText(a);return{text,digest:hash(['meaning-text-v1',text])}}
const imageAsset=(a:ActiveLibraryAssetProjection)=>a.fileType?.toLowerCase()!=='mp4'
const vectorBytes=(vector:number[])=>{const bytes=Buffer.alloc(768*4);vector.forEach((v,i)=>bytes.writeFloatLE(v,i*4));return bytes}
interface Registry {version:1;identity:string;storeId:string;canonical:string;index:string}
interface Job {id:string;spaceId:string;state:'running'|'paused'|'interrupted'|'failed'|'complete';total:number;completed:number;failed:number;error:string|null}
interface VectorRow {space:string;id:string;view:string;input_sha:string;vector:Buffer}
interface QueryImageSource {id:string;view:string}

/** Durable canonical results are independent of the replaceable flat cosine
 * index. Small bounded batches keep the Host responsive; no ANN/model output
 * becomes source authority. A space ID always participates in vector lookup. */
/** Only this reason keeps a job paused. Closing the library or sleeping interrupts it, and automatic preparation picks it up again. */
const userPause=Error('RETRIEVAL_PAUSED')
export function createAssetRetrievalStore(d:{database:Database.Database;control:string;identity:string;generation:string;
  runtime():RetrievalRuntimePort|undefined;admission?:VisualAdmission;assertAuthority():void;
  readPreview(asset:ActiveLibraryAssetProjection):Promise<Uint8Array>;lexical(input:AssetSearchRequest,signal?:AbortSignal):Promise<AssetSearchPage>;lexicalStatus():AssetSearchIndexStatus;
  filterColors?(ids:readonly string[],filter:AssetSearchRequest['color'],signal:AbortSignal,measure?:boolean):Promise<Map<string,AssetDiscoveryEvidence|null>>;
  synchronizeColors?(signal:AbortSignal):Promise<void>;
  colorCoverage?():import('../../shared/contracts/asset-search.contract').AssetColorCoverage}) {
  const registryPath=path.join(d.control,'.dam-asset-retrieval.json')
  let registry:Registry,error:string|null=null,index:Database.Database,indexGeneration:string= randomUUID(),canonical:Database.Database,
    running:Promise<void>|undefined,jobAbort:AbortController|undefined,rebuildAbort:AbortController|undefined,indexBuilding=false,closed=false
  const controllers=new Map<string,AbortController>(),retired=new Set<Database.Database>(),readers=new Map<Database.Database,number>()
  const snapshots=new Map<string,{owner:string;key:string;expires:number;total:number;space:string;mode:AssetSemanticSearchPage['mode'];indexGeneration:string;imageSource?:QueryImageSource}>()
  const textPages=new Map<string,{owner:string;key:string;cursor:string;expires:number;reason:string}>()
  const cursors=new Map<string,{snapshot:string;offset:number;owner:string}>()
  const owned=(name:string,prefix:string)=>{
    if(!new RegExp(`^${prefix}-[a-f0-9-]{36}\\.sqlite$`).test(name))throw Error('RETRIEVAL_STORAGE_IDENTITY_LOST')
    const file=path.resolve(d.control,name);if(path.dirname(file)!==path.resolve(d.control))throw Error('RETRIEVAL_STORAGE_IDENTITY_LOST')
    return file
  }
  const saveRegistry=(value:Registry)=>{const temp=path.join(d.control,`.dam-retrieval-registry-${randomUUID()}.tmp`)
    fs.writeFileSync(temp,JSON.stringify(value),{flag:'wx',mode:0o600});fs.renameSync(temp,registryPath);registry=value}
  const open=(file:string,appId:number,create:boolean)=>{
    if(create){const fd=fs.openSync(file,'wx',0o600);fs.closeSync(fd)}
    const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('RETRIEVAL_STORAGE_IDENTITY_LOST')
    const db=new Database(file,{fileMustExist:true})
    try{
      if(!create&&(db.pragma('application_id',{simple:true})!==appId||db.pragma('user_version',{simple:true})!==1||db.pragma('quick_check',{simple:true})!=='ok')){throw Error('RETRIEVAL_STORAGE_CORRUPT')}
      db.pragma('journal_mode=WAL');db.pragma('cache_size=-4096');db.pragma(`application_id=${appId}`);db.pragma('user_version=1');return db
    }catch(e){db.close();throw e}
  }
  function freshIndex(){
    const filename=`asset-vector-index-${randomUUID()}.sqlite`,db=open(owned(filename,'asset-vector-index'),0x44414d49,true)
    try{
      db.exec('CREATE TABLE vectors(space TEXT NOT NULL,id TEXT NOT NULL,view TEXT NOT NULL,input_sha TEXT NOT NULL,vector BLOB NOT NULL,PRIMARY KEY(space,id)); CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)')
      const epoch=randomUUID();db.prepare('INSERT INTO meta VALUES(?,?)').run('generation',epoch)
      return {filename,db,epoch}
    }catch(e){db.close();throw e}
  }
  try{
    const stat=fs.lstatSync(registryPath);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096)throw Error('RETRIEVAL_STORAGE_IDENTITY_LOST')
    registry=JSON.parse(fs.readFileSync(registryPath,'utf8'))
    if(registry.version!==1||registry.identity!==d.identity||!/^[a-f0-9-]{36}$/.test(registry.storeId)||Object.keys(registry).length!==5)throw Error('RETRIEVAL_STORAGE_IDENTITY_LOST')
    canonical=open(owned(registry.canonical,'asset-vectors'),0x44414d56,false)
    if(canonical.prepare("SELECT value FROM meta WHERE key='identity'").pluck().get()!==d.identity||canonical.prepare("SELECT value FROM meta WHERE key='storeId'").pluck().get()!==registry.storeId)throw Error('RETRIEVAL_STORAGE_IDENTITY_LOST')
  }catch(e){
    if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e
    if(fs.readdirSync(d.control).some(name=>/^asset-vectors-/.test(name)))throw Error('RETRIEVAL_STORAGE_IDENTITY_LOST')
    const storeId=randomUUID(),filename=`asset-vectors-${storeId}.sqlite`
    canonical=open(owned(filename,'asset-vectors'),0x44414d56,true)
    canonical.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE spaces(id TEXT PRIMARY KEY,qualification TEXT NOT NULL);
      CREATE TABLE vectors(space TEXT NOT NULL,id TEXT NOT NULL,view TEXT NOT NULL,input_sha TEXT NOT NULL,vector BLOB NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(space,id,view));
      CREATE TABLE jobs(id TEXT PRIMARY KEY,space TEXT NOT NULL,state TEXT NOT NULL,total INTEGER NOT NULL,completed INTEGER NOT NULL,failed INTEGER NOT NULL,error TEXT);
      CREATE TABLE items(job TEXT NOT NULL,id TEXT NOT NULL,state TEXT NOT NULL,error TEXT,PRIMARY KEY(job,id));`)
    const add=canonical.prepare('INSERT INTO meta VALUES(?,?)');for(const [k,v] of Object.entries({identity:d.identity,storeId,active:''}))add.run(k,v)
    const fresh=freshIndex();index=fresh.db;indexGeneration=fresh.epoch
    saveRegistry({version:1,identity:d.identity,storeId,canonical:filename,index:fresh.filename})
  }
  if(!index!){try{index=open(owned(registry!.index,'asset-vector-index'),0x44414d49,false);indexGeneration=String(index.prepare("SELECT value FROM meta WHERE key='generation'").pluck().get())}
    catch(e){const fresh=freshIndex();index=fresh.db;indexGeneration=fresh.epoch;error='向量索引暂不可用，持久向量已保留，可重建索引。';saveRegistry({...registry!,index:fresh.filename})}}
  canonical.exec("UPDATE jobs SET state='interrupted',error='RETRIEVAL_GENERATION_INTERRUPTED' WHERE state='running'; UPDATE items SET state='pending' WHERE state='running'; CREATE TEMP TABLE hits(snapshot TEXT NOT NULL,id TEXT NOT NULL,view TEXT NOT NULL,rank REAL NOT NULL,similarity REAL,lexical TEXT,PRIMARY KEY(snapshot,id)); CREATE INDEX hit_order ON hits(snapshot,rank DESC,id)")
  canonical.exec('CREATE TABLE IF NOT EXISTS text_baselines(space TEXT PRIMARY KEY,recipe TEXT NOT NULL,vector BLOB NOT NULL)')
  canonical.exec('CREATE TABLE IF NOT EXISTS documents(space TEXT NOT NULL,id TEXT NOT NULL,digest TEXT NOT NULL,vector BLOB NOT NULL,PRIMARY KEY(space,id))')
  const savedWords=canonical.prepare<[string,string],{id:string;digest:string;vector:Buffer}>('SELECT id,digest,vector FROM documents WHERE space=? AND id IN (SELECT value FROM json_each(?))')
  const wordVectors=(space:string,assets:readonly ActiveLibraryAssetProjection[])=>new Map(savedWords.all(space,JSON.stringify(assets.map(a=>a.id))).map(row=>[row.id,row]))
  let wordScan={space:'',changes:'',after:'',done:false},wordAbort:AbortController|undefined
  const libraryChanges=()=>d.database.prepare('SELECT total_changes()').pluck().get()+':'+d.database.pragma('data_version',{simple:true})
  /** Encodes the words of a bounded number of assets whose text is new or edited. True while more may remain. */
  async function encodeWords():Promise<boolean>{
    d.assertAuthority()
    const space=migration.servingSpace(),runtime=d.runtime()
    if(closed||wordAbort||!space||!retrievalEncoder(space.imageRecipe).relevant||!runtime?.embedDocuments)return false
    const changes=libraryChanges()
    if(wordScan.space===space.spaceId&&wordScan.done&&wordScan.changes===changes)return false
    if(wordScan.space!==space.spaceId||wordScan.done)wordScan={space:space.spaceId,changes,after:'',done:false}
    const {signal}=wordAbort=new AbortController()
    try{
      for(let page=0;page<10;page++){
        const ids=assetRows(wordScan.after,64)
        if(!ids.length){wordScan.done=true;return false}
        const assets=readAssets(d.database,ids.map(row=>row.id)),saved=wordVectors(space.spaceId,assets)
        const stale=assets.map(asset=>({id:asset.id,...wordsOf(asset)})).filter(row=>row.text&&saved.get(row.id)?.digest!==row.digest)
        for(let i=0;i<stale.length;i+=8){
          const batch=stale.slice(i,i+8),result=await runtime.embedDocuments(batch.map(row=>row.text),signal,space.spaceId)
          signal.throwIfAborted();d.assertAuthority()
          migration.assertResponse(space.spaceId,result.space);validateRetrievalVectors(result.vectors,batch.length)
          const save=canonical.prepare('INSERT INTO documents VALUES(?,?,?,?) ON CONFLICT(space,id) DO UPDATE SET digest=excluded.digest,vector=excluded.vector')
          canonical.transaction(()=>batch.forEach((row,n)=>save.run(space.spaceId,row.id,row.digest,vectorBytes(result.vectors[n]))))()
        }
        wordScan.after=ids.at(-1)!.id
        await new Promise<void>(resolve=>setImmediate(resolve))
        signal.throwIfAborted();d.assertAuthority()
        if(stale.length)return true
      }
      return true
    }finally{wordAbort=undefined}
  }
  /** The average vector of the baseline words. Subtracting it from a query scores each picture above its own average. */
  async function textBaseline(runtime:RetrievalRuntimePort,space:string,words:readonly string[],signal:AbortSignal):Promise<number[]>{
    const saved=canonical.prepare('SELECT vector FROM text_baselines WHERE space=? AND recipe=?').pluck().get(space,BASELINE_RECIPE) as Buffer|undefined
    if(saved?.length===768*4)return Array.from({length:768},(_,i)=>saved.readFloatLE(i*4))
    const mean=Array<number>(768).fill(0)
    for(let i=0;i<words.length;i+=8){
      const batch=words.slice(i,i+8),result=await runtime.embedTexts([...batch],signal,'foreground',space)
      migration.assertResponse(space,result.space);validateRetrievalVectors(result.vectors,batch.length)
      for(const vector of result.vectors)for(let n=0;n<768;n++)mean[n]+=vector[n]/words.length
    }
    signal.throwIfAborted();d.assertAuthority()
    canonical.prepare('INSERT INTO text_baselines VALUES(?,?,?) ON CONFLICT(space) DO UPDATE SET recipe=excluded.recipe,vector=excluded.vector').run(space,BASELINE_RECIPE,vectorBytes(mean))
    return mean
  }
  const activeSpace=()=>String(canonical.prepare("SELECT value FROM meta WHERE key='active'").pluck().get()??'')
  const interruptions=new Map<string,string>()
  const jobs=():Job[]=>{
    const rows=canonical.prepare<[],Job>('SELECT id,space AS spaceId,state,total,completed,failed,error FROM jobs ORDER BY rowid DESC LIMIT 20').all()
    for(const row of rows){
      const problem=interruptions.get(row.id)
      if(problem){row.state='interrupted';row.error=problem}
    }
    return rows
  }
  const assetRows=(after:string,limit:number)=>d.database.prepare("SELECT a.id FROM assets a JOIN asset_lifecycle l ON l.design_asset_identity=a.id AND l.lifecycle_state='active' WHERE LOWER(COALESCE(a.file_type,''))<>'mp4' AND a.id>? ORDER BY a.id LIMIT ?").all(after,limit) as {id:string}[]
  const total=()=>Number(d.database.prepare("SELECT COUNT(*) FROM assets a JOIN asset_lifecycle l ON l.design_asset_identity=a.id AND l.lifecycle_state='active' WHERE LOWER(COALESCE(a.file_type,''))<>'mp4'").pluck().get())
  function validRows(db:Database.Database,space:string,after:string,limit=100){
    const rows=db.prepare('SELECT * FROM vectors WHERE space=? AND id>? ORDER BY id LIMIT ?').all(space,after,limit) as VectorRow[]
    const source=new Map(readAssets(d.database,rows.map(r=>r.id)).map(a=>[a.id,a]))
    return {rows,valid:rows.filter(row=>{const a=source.get(row.id);return a&&imageAsset(a)&&view(a)===row.view}),source}
  }
  function retainedIndexBytes(){
    let bytes=0
    for(const name of fs.readdirSync(d.control)){
      if(name===registry.index||!/^asset-vector-index-[a-f0-9-]{36}\.sqlite$/.test(name))continue
      const stat=fs.lstatSync(owned(name,'asset-vector-index'),{throwIfNoEntry:false})
      if(stat?.isFile())bytes+=stat.size
    }
    return bytes
  }
  const migration=createSpaceMigration({retainedIndexBytes,database:d.database,canonical,index:()=>index,indexGeneration:()=>indexGeneration,
    generation:d.generation,activeSpace,runtime:d.runtime,assertAuthority:d.assertAuthority})
  const similarity=similarityPages({...d,canonical,controllers,servingSpace:migration.servingSpace})
  let switching:AbortController|undefined
  function coverage():RetrievalCoverage {
    d.assertAuthority()
    const space=activeSpace(),all=total(),jobList=jobs()
    const spaces=migration.reviews(all,!!running||!!switching||indexBuilding)
    const indexed=spaces.find(row=>row.spaceId===space)?.indexed??0
    const skipped=canonical.prepare("SELECT COUNT(*) FROM items WHERE job=? AND state='skipped'").pluck()
    const failures=canonical.prepare("SELECT id,error AS code FROM items WHERE job=? AND state='failed' ORDER BY id LIMIT 20")
    return {state:indexBuilding?'recovering':jobList.some(j=>j.state==='running')?'building':!space?'unprepared':indexed===all?'ready':'partial',spaceId:space||null,
      selectedSpaceId:d.runtime()?.currentSpace()?.spaceId??null,indexed,total:all,indexGeneration,error,spaces,verifyingSwitch:!!switching,servingGeneration:migration.servingGeneration(),
      jobs:jobList.map(job=>({...job,skipped:Number(skipped.get(job.id)),...(job.failed&&{failures:failures.all(job.id) as {id:string;code:string}[]})}))}
  }
  function assertVectorSource(asset:ActiveLibraryAssetProjection){
    d.assertAuthority();const now=readAssets(d.database,[asset.id])[0]
    if(!now||!imageAsset(now)||view(now)!==view(asset))throw Error('RETRIEVAL_SOURCE_CHANGED')
  }
  function publishIndexVector(space:string,asset:ActiveLibraryAssetProjection,inputSha:string,bytes:Buffer){
    index.prepare('INSERT INTO vectors VALUES(?,?,?,?,?) ON CONFLICT(space,id) DO UPDATE SET view=excluded.view,input_sha=excluded.input_sha,vector=excluded.vector WHERE vectors.view<>excluded.view OR vectors.input_sha<>excluded.input_sha OR vectors.vector<>excluded.vector')
      .run(space,asset.id,view(asset),inputSha,bytes)
  }
  function reuseVector(space:string,asset:ActiveLibraryAssetProjection,prior:VectorRow){
    assertVectorSource(asset);decodeVector(prior.vector)
    // Reusing durable evidence only repairs its derived projection. The
    // original bytes, input binding and generation time remain authoritative.
    publishIndexVector(space,asset,prior.input_sha,prior.vector)
  }
  function publishVector(space:string,asset:ActiveLibraryAssetProjection,inputSha:string,vector:number[]){
    assertVectorSource(asset)
    validateRetrievalVectors([vector],1)
    const bytes=vectorBytes(vector)
    canonical.prepare('INSERT INTO vectors VALUES(?,?,?,?,?,?) ON CONFLICT(space,id,view) DO UPDATE SET input_sha=excluded.input_sha,vector=excluded.vector,created_at=excluded.created_at')
      .run(space,asset.id,view(asset),inputSha,bytes,new Date().toISOString())
    migration.invalidate()
    publishIndexVector(space,asset,inputSha,bytes)
  }
  async function generate(job:Job,signal:AbortSignal){
    try{
      const runtime=d.runtime();if(!runtime)throw Error('RETRIEVAL_NOT_QUALIFIED')
      migration.requireSpace(job.spaceId)
      const next=canonical.prepare<[string,string],{id:string}>("SELECT id FROM items WHERE job=? AND id>? AND state='pending' ORDER BY id LIMIT 1")
      const update=canonical.prepare('UPDATE items SET state=?,error=? WHERE job=? AND id=?')
      const progress=canonical.prepare('UPDATE jobs SET completed=completed+?,failed=failed+? WHERE id=?')
      const finish=canonical.transaction((id:string,state:'complete'|'skipped'|'failed',code:string|null=null)=>{
        update.run(state,code,job.id,id)
        progress.run(state==='failed'?0:1,state==='failed'?1:0,job.id)
      })
      let after=''
      for(;;){
        signal.throwIfAborted()
        d.assertAuthority()
        const item=next.get(job.id,after)
        if(!item)break
        after=item.id
        const asset=readAssets(d.database,[item.id])[0]
        if(!asset||!imageAsset(asset)){
          finish(item.id,'skipped')
          await new Promise<void>(resolve=>setImmediate(resolve))
          continue
        }
        try{
          const prior=canonical.prepare('SELECT * FROM vectors WHERE space=? AND id=? AND view=?').get(job.spaceId,asset.id,view(asset)) as VectorRow|undefined
          if(prior){reuseVector(job.spaceId,asset,prior)}
          else{
            canonical.prepare("UPDATE items SET state='running' WHERE job=? AND id=?").run(job.id,item.id)
            const bytes=await d.readPreview(asset);signal.throwIfAborted();d.assertAuthority()
            const embedded=await runtime.embedImages([bytes],signal,'background',job.spaceId)
            migration.assertResponse(job.spaceId,embedded.space)
            signal.throwIfAborted();publishVector(job.spaceId,asset,createHash('sha256').update(bytes).digest('hex'),embedded.vectors[0])
          }
          finish(item.id,'complete')
        }catch(e){if(signal.aborted)throw e
          const code=storageCode(e)
          if(['RETRIEVAL_STORAGE_FULL','AI_MEMORY_WAIT','VISUAL_ADMISSION_SUSPENDED','RETRIEVAL_NOT_QUALIFIED','RETRIEVAL_SPACE_CHANGED','LOCAL_MODEL_CHANGED','RETRIEVAL_HOST_UNREACHABLE','RETRIEVAL_RUNTIME_BUSY'].includes(code))throw e
          finish(item.id,'failed',code)
        }
        await new Promise<void>(resolve=>setImmediate(resolve))
      }
      signal.throwIfAborted();d.assertAuthority()
      const result=jobs().find(j=>j.id===job.id)!
      canonical.prepare('UPDATE jobs SET state=?,error=? WHERE id=?').run(result.failed?'failed':'complete',result.failed?'RETRIEVAL_ITEMS_FAILED':null,job.id)
      if(activeSpace()!==job.spaceId&&!migration.servingSpace()&&canonical.prepare("SELECT 1 FROM items WHERE job=? AND state='complete' LIMIT 1").get(job.id)){
        const replaced=activeSpace()
        canonical.prepare("UPDATE meta SET value=? WHERE key='active'").run(job.spaceId)
        if(replaced)migration.served()
      }
    }catch(e){
      const code=storageCode(e)
      try{
        canonical.transaction(()=>{
          canonical.prepare("UPDATE items SET state='pending' WHERE job=? AND state='running'").run(job.id)
          canonical.prepare('UPDATE jobs SET state=?,error=? WHERE id=?').run(!signal.aborted?'failed':signal.reason===userPause?'paused':'interrupted',signal.aborted?signal.reason===userPause?null:'RETRIEVAL_GENERATION_INTERRUPTED':code,job.id)
        })()
      }catch(writeError){
        // A full disk can prevent the failure receipt too. On reopen the same
        // durable running record is reconciled as interrupted before any work.
        interruptions.set(job.id,code==='RETRIEVAL_STORAGE_FULL'?code:storageCode(writeError))
      }
    }
  }
  function launch(job:Job){
    if(running||closed||indexBuilding||switching)throw Error('RETRIEVAL_GENERATION_BUSY')
    canonical.prepare("UPDATE jobs SET state='running',error=NULL WHERE id=?").run(job.id);jobAbort=new AbortController()
    interruptions.delete(job.id)
    const signal=jobAbort.signal
    running=new Promise<void>(resolve=>setImmediate(resolve)).then(()=>generate(job,signal)).finally(()=>{running=undefined;jobAbort=undefined})
    return coverage()
  }
  function expire(){
    for(const [id,page] of textPages)if(page.expires<Date.now())textPages.delete(id)
    for(const [id,s] of snapshots)if(s.expires<Date.now()){snapshots.delete(id);canonical.prepare('DELETE FROM hits WHERE snapshot=?').run(id)}
    for(const [id,c] of cursors)if(!snapshots.has(c.snapshot))cursors.delete(id)}
  function dropSnapshot(id:string){snapshots.delete(id);canonical.prepare('DELETE FROM hits WHERE snapshot=?').run(id)}
  return {
    activeSpace,coverage,servingSpace:migration.servingSpace,encodeWords,
    start(input:RetrievalGenerationRequest){
      d.assertAuthority();if(running||switching||indexBuilding)throw Error('RETRIEVAL_GENERATION_BUSY')
      const space=migration.requireSpace(input.targetSpaceId??d.runtime()?.currentSpace()?.spaceId??'')
      if(total()>200000)throw Error('RETRIEVAL_LIBRARY_LIMIT')
      if(input.reviewId&&migration.reviews(total(),false).find(row=>row.spaceId===space.spaceId)?.reviewId!==input.reviewId)
        throw Error('RETRIEVAL_SPACE_CHANGED')
      if(input.targetSpaceId&&input.targetSpaceId!==d.runtime()?.currentSpace()?.spaceId&&
        !canonical.prepare('SELECT 1 FROM spaces WHERE id=?').get(input.targetSpaceId))throw Error('RETRIEVAL_SPACE_CHANGED')
      canonical.prepare('INSERT INTO spaces VALUES(?,?) ON CONFLICT(id) DO NOTHING').run(space.spaceId,JSON.stringify(space))
      const id='retrieval-job:'+randomUUID()
      canonical.transaction(()=>{
        canonical.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?,?)').run(id,space.spaceId,'running',0,0,0,null)
        const add=canonical.prepare("INSERT OR IGNORE INTO items VALUES(?,?,'pending',NULL)")
        if(input.selection==='selected'){for(let start=0;start<input.assetIds!.length;start+=100)for(const asset of readAssets(d.database,[...new Set(input.assetIds!.slice(start,start+100))]))if(imageAsset(asset))add.run(id,asset.id)}
        else{let after='';for(;;){const rows=assetRows(after,100);if(!rows.length)break;after=rows.at(-1)!.id;for(const row of rows)add.run(id,row.id)}}
        canonical.prepare('UPDATE jobs SET total=(SELECT COUNT(*) FROM items WHERE job=?) WHERE id=?').run(id,id)
      })()
      return launch(jobs().find(j=>j.id===id)!)
    },
    async pause(id:string){if(!running||jobs().find(j=>j.id===id)?.state!=='running')throw Error('RETRIEVAL_TASK_INVALID');jobAbort?.abort(userPause);await running;return coverage()},
    resume(id:string){
      d.assertAuthority()
      if(switching||running||indexBuilding)throw Error('RETRIEVAL_GENERATION_BUSY')
      const job=jobs().find(j=>j.id===id)
      if(!job||!['paused','failed','interrupted'].includes(job.state))throw Error('RETRIEVAL_TASK_INVALID')
      migration.requireSpace(job.spaceId)
      canonical.transaction(()=>{
        canonical.prepare("UPDATE items SET state='pending',error=NULL WHERE job=?").run(id)
        canonical.prepare("UPDATE jobs SET completed=0,failed=0,error=NULL WHERE id=?").run(id)
      })()
      return launch(job)
    },
    async search(input:AssetSemanticSearchRequest,owner='host',external?:Uint8Array,authorization?:AbortSignal):Promise<AssetSemanticSearchPage>{
      d.assertAuthority();expire();const space=activeSpace(),runtime=d.runtime()
      const key=hash(input.cursor?{...input,cursor:undefined}:{...input}),controller=new AbortController(),requestKey=owner+':'+(input.queryId??randomUUID())
      if(controllers.size>=4||controllers.has(requestKey))throw Error('RETRIEVAL_QUERY_BUSY')
      authorization?.throwIfAborted()
      const revoke=()=>controller.abort(Error('RETRIEVAL_QUERY_IMAGE_EXPIRED'))
      authorization?.addEventListener('abort',revoke,{once:true})
      controllers.set(requestKey,controller);const deadline=setTimeout(()=>controller.abort(),60000)
      let snapshotId='',offset=0
      const textPage=async(reason:string,cursor?:string):Promise<AssetSemanticSearchPage>=>{
        controller.signal.throwIfAborted()
        d.assertAuthority()
        const lexical=await d.lexical({...input,cursor},controller.signal)
        controller.signal.throwIfAborted()
        d.assertAuthority()
        let nextCursor:string|null=null
        if(lexical.nextCursor&&input.retainSnapshot!==false){
          if(textPages.size>=512)textPages.delete(textPages.keys().next().value!)
          nextCursor=randomUUID()
          textPages.set(nextCursor,{owner,key,cursor:lexical.nextCursor,expires:Date.now()+300000,reason})
        }
        return {...lexical,nextCursor,mode:'lexical-only',coverage:coverage(),
          notice:reason+'本次仅按文字和筛选查找。重新查询后可再试图文检索。'}
      }
      const assertImageSource=(source:QueryImageSource|undefined)=>{
        if(!source)return
        const current=readAssets(d.database,[source.id])[0]
        if(!current||!imageAsset(current)||view(current)!==source.view)throw Error('RETRIEVAL_QUERY_IMAGE_EXPIRED')
      }
      try{
        if(input.mode==='image'&&input.imageAssetId){const reference=readAssets(d.database,[input.imageAssetId])[0];if(reference&&!imageAsset(reference))throw Error('RETRIEVAL_QUERY_VIDEO_UNSUPPORTED')}
        if(input.color&&!input.cursor)await d.synchronizeColors?.(controller.signal)
        controller.signal.throwIfAborted()
        if(input.cursor){
          const page=textPages.get(input.cursor)
          if(page){
            if(page.owner!==owner||page.key!==key)throw Error('ASSET_SEARCH_CURSOR_EXPIRED')
            return await textPage(page.reason,page.cursor)
          }
          if(!cursors.has(input.cursor))throw Error('ASSET_SEARCH_CURSOR_EXPIRED')
        }
        const selected=migration.servingSpace()
        if(!space||!runtime||!selected||!input.cursor&&coverage().indexed===0){
          if(input.smartFilter)throw Error('RETRIEVAL_SMART_FILTER_UNAVAILABLE')
          if(input.cursor)throw Error('ASSET_SEARCH_CURSOR_EXPIRED')
          if (input.mode === 'image') {
            return {matches:[],total:0,nextCursor:null,index:d.lexicalStatus(),mode:'image',coverage:coverage(),
              notice:'以图查找需要可用的图文模型和索引。请先准备模型，或移除例图后按文字查找。'}
          }
          return await textPage('图文模型或索引尚未就绪。')
        }
        if(input.cursor){const cursor=cursors.get(input.cursor),snapshot=cursor&&snapshots.get(cursor.snapshot)
          if(!cursor||cursor.owner!==owner||!snapshot||snapshot.key!==key||snapshot.space!==space)throw Error('ASSET_SEARCH_CURSOR_EXPIRED');snapshotId=cursor.snapshot;offset=cursor.offset
          assertImageSource(snapshot.imageSource)
        }else{
          if(input.retainSnapshot!==false&&snapshots.size>=16)throw Error('RETRIEVAL_QUERY_BUSY')
          let embedded:{vectors:number[][];space:RetrievalQualification},baseline:number[]|undefined
          const relevant=input.mode==='image'?undefined:retrievalEncoder(selected.imageRecipe).relevant
          let imageSource:QueryImageSource|undefined
          if(input.mode==='image'){
            if(input.imageAssetId){
              const asset=readAssets(d.database,[input.imageAssetId])[0]
              if(!asset||!imageAsset(asset)||external||input.imageRevision&&input.imageRevision!==asset.revision)
                throw Error('RETRIEVAL_QUERY_IMAGE_EXPIRED')
              imageSource={id:asset.id,view:view(asset)}
              const prior=canonical.prepare('SELECT vector FROM vectors WHERE space=? AND id=? AND view=?')
                .get(space,asset.id,imageSource.view) as Pick<VectorRow,'vector'>|undefined
              if(prior&&selected.spaceId===space){
                embedded={vectors:[decodeVector(prior.vector)],space:selected}
              }else{
                const preview=await d.readPreview(asset)
                controller.signal.throwIfAborted()
                assertImageSource(imageSource)
                embedded=await runtime.embedImages([preview],controller.signal,'foreground',space)
              }
            }else{
              if(!external||!input.externalGrant)throw Error('RETRIEVAL_QUERY_IMAGE_EXPIRED')
              embedded=await runtime.embedImages([external],controller.signal,'foreground',space)
            }
          }else{
            const embedQuery=async()=>{
              const result=await runtime.embedTexts([input.query],controller.signal,'foreground',space)
              return {result,baseline:relevant&&await textBaseline(runtime,space,relevant.baseline,controller.signal)}
            }
            try{({result:embedded,baseline}=await answerSoon(embedQuery(),input.mode==='hybrid'&&!input.smartFilter&&!input.patient))}
            catch(error){
              const reason=textFallbackReason(error)
              if(!reason||input.smartFilter)throw error
              const page=await textPage(reason)
              return publicCode(error)==='RETRIEVAL_WARMING_UP'?{...page,notice:reason,retryAfterMs:2500}:page
            }
          }
          migration.assertResponse(space,embedded.space)
          validateRetrievalVectors(embedded.vectors,1);controller.signal.throwIfAborted();d.assertAuthority()
          assertImageSource(imageSource)
          const sourceIndex=index,epoch=indexGeneration;readers.set(sourceIndex,(readers.get(sourceIndex)??0)+1)
          let permit:{release():void}|undefined
          snapshotId=randomUUID()
          const candidates:Array<{id:string;view:string;similarity:number;cosine:number}>=[]
          const probe=baseline?embedded.vectors[0].map((value,i)=>value-baseline[i]):embedded.vectors[0]
          try{
            if(input.mode==='hybrid'){
              let cursor:string|undefined,rank=0
              // Each lane owns its own bounded permit. Holding the ranking
              // permit while waiting for lexical sync deadlocks a single slot.
              do{controller.signal.throwIfAborted();const page=await d.lexical({...input,retainSnapshot:undefined,limit:100,cursor},controller.signal);controller.signal.throwIfAborted();d.assertAuthority();cursor=page.nextCursor??undefined
                const add=canonical.prepare('INSERT INTO hits VALUES(?,?,?,?,?,?)')
                canonical.transaction(()=>{for(const match of page.matches){rank++;add.run(snapshotId,match.asset.id,view(match.asset),reciprocalRank(rank),null,match.explanation?JSON.stringify(match.explanation):null)}})()
              }while(cursor)
            }
            permit=await d.admission?.reserveLocalWork('index',(input.color?64:32)*1024**2,controller.signal)
            let after=''
            for(;;){controller.signal.throwIfAborted();d.assertAuthority();const {rows,valid,source}=validRows(sourceIndex,space,after);if(!rows.length)break;after=rows.at(-1)!.id
              const members=searchFolderMembers(d.database,input,valid.map(r=>r.id))
              const colors=input.color?await d.filterColors?.(valid.filter(r=>members.has(r.id)).map(r=>r.id),input.color,controller.signal):null
              if(input.color&&!colors)throw Error('ASSET_SEARCH_COLOR_UNAVAILABLE')
              // A search limited to some text fields must not match through the others.
              const words=baseline&&!input.fields?wordVectors(space,valid.map(row=>source.get(row.id)!)):undefined
              for(const row of valid){const asset=source.get(row.id)!
                if(!members.has(row.id)||input.color&&!colors?.has(row.id))continue
                if(!projectAssetDiscovery({...input,assets:[asset],query:''}).matches.length)continue
                const vector=decodeVector(row.vector),picture=cosine(probe,vector),own=words?.get(row.id)
                const text=own&&own.digest===wordsOf(asset).digest?cosine(probe,decodeVector(own.vector)):picture
                const candidate={id:asset.id,view:row.view,similarity:relevant?picture+Math.max(picture,text):picture,cosine:cosine(embedded.vectors[0],vector)}
                insertCandidate(candidates,candidate)
              }
              await new Promise<void>(resolve=>setImmediate(resolve))
            }
            if(relevant){
              const least=Math.max(input.nearest?-2:relevant.floor,(candidates[0]?.similarity??0)-relevant.window)
              while(candidates.length&&candidates.at(-1)!.similarity<least)candidates.pop()
            }
            // RRF v1 fuses independent ranks, never adds cosine and lexical scores.
            canonical.transaction(()=>{const add=canonical.prepare('INSERT INTO hits VALUES(?,?,?,?,?,?) ON CONFLICT(snapshot,id) DO UPDATE SET rank=rank+excluded.rank,similarity=excluded.similarity,view=excluded.view')
              for(const [i,row] of candidates.entries())add.run(snapshotId,row.id,row.view,reciprocalRank(i+1),row.cosine,null)})()
            const count=Number(canonical.prepare('SELECT COUNT(*) FROM hits WHERE snapshot=?').pluck().get(snapshotId))
            snapshots.set(snapshotId,{owner,key,expires:Date.now()+300000,total:count,space,mode:input.mode,indexGeneration:epoch,imageSource})
          }finally{permit?.release();const n=(readers.get(sourceIndex)??1)-1;if(n)readers.set(sourceIndex,n);else readers.delete(sourceIndex);if(!n&&retired.has(sourceIndex)){sourceIndex.close();retired.delete(sourceIndex)}}
        }
        const snapshot=snapshots.get(snapshotId!)!;const matches:AssetSemanticSearchPage['matches']=[];let scanned=0
        while(matches.length<input.limit&&offset<snapshot.total&&scanned<500){
          const rows=canonical.prepare('SELECT id,view,similarity,lexical FROM hits WHERE snapshot=? ORDER BY rank DESC,id LIMIT ? OFFSET ?').all(snapshotId!,input.limit-matches.length,offset) as Array<{id:string;view:string;similarity:number|null;lexical:string|null}>
          const current=new Map(readAssets(d.database,rows.map(row=>row.id)).map(a=>[a.id,a]));offset+=rows.length;scanned+=rows.length
          const initialMembers=searchFolderMembers(d.database,input,rows.map(r=>r.id))
          const permit=input.color?await d.admission?.reserveLocalWork('index',32*1024**2,controller.signal):undefined
          let colors:Map<string,AssetDiscoveryEvidence|null>|null|undefined
          try{colors=input.color?await d.filterColors?.(rows.filter(row=>{const a=current.get(row.id);return a&&view(a)===row.view&&initialMembers.has(row.id)}).map(row=>row.id),input.color,controller.signal,false):null}finally{permit?.release()}
          if(input.color&&!colors)throw Error('ASSET_SEARCH_COLOR_UNAVAILABLE')
          controller.signal.throwIfAborted();d.assertAuthority()
          const latest=new Map(readAssets(d.database,rows.map(row=>row.id)).map(a=>[a.id,a]))
          const members=searchFolderMembers(d.database,input,rows.map(r=>r.id))
          for(const row of rows){const asset=latest.get(row.id);if(!asset||!members.has(row.id)||view(asset)!==row.view||!projectAssetDiscovery({...input,assets:[asset],query:''}).matches.length)continue
            if(input.color&&!colors?.has(row.id))continue
            const lexical=row.lexical?projectAssetDiscovery({assets:[asset],query:input.query,tagScope:input.tagScope,tagQueries:input.tagQueries,fields:input.fields}).matches[0]?.explanation??null:null
            if(row.similarity===null){if(lexical){const color=colors?.get(row.id);matches.push({asset,explanation:color?{...lexical,evidence:[color,...lexical.evidence]}:lexical})}continue}
            const color=colors?.get(row.id)
            matches.push({asset,explanation:{lane:lexical?'hybrid':'semantic',evidence:[...(color?[color]:[]),...(lexical?.evidence??[]).slice(0,2),{kind:input.mode==='image'?'image-example':'semantic',match:'vector',label:`${input.mode==='image'?'以图相似':'画面含义'} · ${retrievalEncoder(selected.imageRecipe).name} · cosine ${row.similarity.toFixed(3)}`}],similarity:row.similarity,spaceId:snapshot.space}})
          }
        }
        controller.signal.throwIfAborted();d.assertAuthority();assertImageSource(snapshot.imageSource);let nextCursor:string|null=null
        if(offset<snapshot.total&&input.retainSnapshot!==false){nextCursor=randomUUID();cursors.set(nextCursor,{snapshot:snapshotId!,offset,owner})}
        if(!nextCursor&&!input.cursor)dropSnapshot(snapshotId!)
        const latest=new Map(readAssets(d.database,matches.map(m=>m.asset.id)).map(a=>[a.id,a]))
        const members=searchFolderMembers(d.database,input,matches.map(m=>m.asset.id))
        const safe=matches.flatMap(match=>{const asset=latest.get(match.asset.id)
          if(!asset||!members.has(asset.id)||view(asset)!==view(match.asset))return[]
          const current=refreshAssetDiscoveryMatch(match,asset,input);return current?[current]:[]})
        if(space!==activeSpace())throw Error('RETRIEVAL_SPACE_CHANGED')
        migration.assertResponse(space,selected)
        const lexicalIndex=d.lexicalStatus()
        const status=coverage()
        const partial=status.indexed<status.total?'还有 '+(status.total-status.indexed)+' 份图片正在整理，暂时不会按画面出现在结果里。':''
        const similarityPageId=input.cursor?undefined:similarity.remember(owner,key,selected,safe,snapshot.imageSource,authorization)
        return {matches:safe,...(similarityPageId?{similarityPageId}:{}),total:snapshot.total,nextCursor,index:lexicalIndex,...(input.color?{colors:d.colorCoverage?.()}:{ }),
          mode:snapshot.mode,coverage:status,notice:partial||null}
      }catch(e){if(snapshotId&&!closed&&(!input.cursor||e instanceof Error&&e.message==='RETRIEVAL_QUERY_IMAGE_EXPIRED'))dropSnapshot(snapshotId);throw e}
      finally{authorization?.removeEventListener('abort',revoke);clearTimeout(deadline);controllers.delete(requestKey)}
    },
    reviewSimilarAssets(input:SimilarityReviewRequest,owner='host',authorization?:AbortSignal){
      return similarity.review(input,hash(input.search),owner,authorization)
    },
    cancel(queryId:string,owner='host'){controllers.get(owner+':'+queryId)?.abort()},
    cancelOwner(owner:string){similarity.revoke(owner);for(const [key,c] of controllers)if(key.startsWith(owner+':'))c.abort()
      for(const [id,page] of textPages)if(page.owner===owner)textPages.delete(id)
      for(const [id,s] of snapshots)if(s.owner===owner)dropSnapshot(id)},
    async rebuild(){
      d.assertAuthority();if(indexBuilding||running||switching)throw Error('RETRIEVAL_INDEX_BUSY');indexBuilding=true
      let candidate:ReturnType<typeof freshIndex>|undefined
      rebuildAbort=new AbortController()
      const deadline=setTimeout(()=>rebuildAbort?.abort(),60000)
      try{
        const signal=rebuildAbort.signal
        const fresh=candidate=freshIndex()
        const scan=canonical.prepare<[string,string,string],VectorRow>(
          'SELECT * FROM vectors WHERE space=? AND (id,view)>(?,?) ORDER BY id,view LIMIT 100')
        const put=fresh.db.prepare('INSERT INTO vectors VALUES(?,?,?,?,?)')
        const write=fresh.db.transaction((rows:VectorRow[])=>{
          const source=new Map(readAssets(d.database,rows.map(r=>r.id)).map(a=>[a.id,a]))
          for(const row of rows){
            const asset=source.get(row.id)
            if(!asset||!imageAsset(asset)||view(asset)!==row.view)continue
            decodeVector(row.vector)
            put.run(row.space,row.id,row.view,row.input_sha,row.vector)
          }
        })
        for(const {id} of canonical.prepare<[],{id:string}>('SELECT id FROM spaces').all()){
          let after='',lastView=''
          for(;;){
            signal.throwIfAborted()
            d.assertAuthority()
            const permit=await d.admission?.reserveLocalWork('index',32*1024**2,signal,'background')
            try{
              signal.throwIfAborted()
              const rows=scan.all(id,after,lastView)
              if(!rows.length)break
              write(rows)
              after=rows.at(-1)!.id
              lastView=rows.at(-1)!.view
            }finally{permit?.release()}
            await new Promise<void>(resolve=>setImmediate(resolve))
          }
        }
        signal.throwIfAborted()
        d.assertAuthority()
        saveRegistry({...registry!,index:fresh.filename})
        const old=index
        index=fresh.db
        candidate=undefined
        indexGeneration=fresh.epoch
        error=null
        if(readers.get(old))retired.add(old);else old.close()
      }catch(e){
        if(storageCode(e)==='RETRIEVAL_STORAGE_FULL')throw Error('RETRIEVAL_STORAGE_FULL')
        throw e
      }finally{
        clearTimeout(deadline)
        rebuildAbort=undefined
        indexBuilding=false
        candidate?.db.close()
      }
      return coverage()
    },
    async switchSpace(spaceId:string,reviewId:string){
      d.assertAuthority()
      if(switching||running||indexBuilding)throw Error('RETRIEVAL_INDEX_BUSY')
      switching=new AbortController()
      const deadline=setTimeout(()=>switching?.abort(),120000)
      try{
        await migration.verify(spaceId,reviewId,total(),switching.signal)
        for(const controller of controllers.values())controller.abort(Error('RETRIEVAL_SPACE_CHANGED'))
        cursors.clear();textPages.clear();similarity.clear()
        for(const id of snapshots.keys())dropSnapshot(id)
      }finally{clearTimeout(deadline);switching=undefined}
      return coverage()
    },
    async close(){closed=true;similarity.clear();switching?.abort();jobAbort?.abort();wordAbort?.abort();for(const controller of controllers.values())controller.abort();await running
      // Host waits for its held query operations before closing this storage.
      index.close();for(const db of retired)db.close();canonical.close()},
    suspend(){similarity.clear();switching?.abort();jobAbort?.abort();wordAbort?.abort();rebuildAbort?.abort();for(const controller of controllers.values())controller.abort()},
  }
}
export type AssetRetrievalStore=ReturnType<typeof createAssetRetrievalStore>
