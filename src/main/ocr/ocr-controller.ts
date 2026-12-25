import type {BackgroundOcrClaim,BackgroundOcrReceipt} from '../../shared/contracts/background-ocr.contract'
import {randomUUID,createHash} from 'node:crypto'
import {prepareOcrPreview,prepareOcrRegion,reviewOcrRegion} from './ocr-input'
import {OcrProcessUnconfirmedError} from './local-ocr-process'
import type {BasicRequest,BasicClaim} from '../../shared/contracts/basic-analysis.contract'
import type {BackgroundExecutionClaim} from '../../shared/contracts/background-analysis.contract'
import type {AiWorkPriority} from '../visual-ai/visual-admission'
import type {ActiveLibraryHost} from '../../shared/contracts/active-library.contract'
import {validateOcrObservation,transcriptionId,ocrText,type OcrRegion,type OcrPreparation,type OcrSupplement} from '../../shared/contracts/asset-ocr.contract'
import type {OcrScope,OcrCommit,OcrJob,OcrReview,OcrSnapshot,OcrCorrection} from '../../shared/contracts/asset-ocr.contract'
import type {OcrRuntime,OcrRuntimeHandle} from './ocr-runtime'
import {hostErrorMessage,INFERENCE_HOST_ID} from '../../shared/contracts/inference-host.contract'
type Scope=Omit<OcrScope,'assetId'>
type Host=Pick<ActiveLibraryHost,'inspect'|'readAssetContext'|'readPreview'|'readOcr'|'commitOcr'|'correctOcr'>
// Host-side decode/codec/frozen/transport/result upper accounting reserve; not a model peak estimate.
// macOS CPU wheels measured 874 MB at the declared maximum input. Reserve
// the full observed envelope plus the existing 25% margin; the Governor charges
// this larger allocation instead of relaxing qualification or input limits.
export const OCR_WORKER_RESERVE_BYTES=(process.platform==='darwin'?1280:1024)*1024**2
export const OCR_HOST_RESERVE_BYTES=2*32*1048576+4*40000000+3*16*1048576+2*1048576+128*1048576+OCR_WORKER_RESERVE_BYTES
/** How a runtime is named in saved requests. */
export const ocrBinding=(runtime:OcrRuntimeHandle)=>({backendId:runtime.remote?.backendId??'local-ocr',model:runtime.label,bindingSha256:runtime.fingerprint,
 recipe:runtime.remote?.recipe??'rapidocr-onnxruntime-1.4.4',location:runtime.remote?'external' as const:'local' as const})
const reserveBytes=(runtime:OcrRuntimeHandle)=>runtime.remote?.reserveBytes??OCR_HOST_RESERVE_BYTES
interface Reservation{owner:string;release():void;timer?:ReturnType<typeof setTimeout>;scope:Scope;expires:number;epoch:number;runtime:OcrRuntimeHandle}
interface RegionPlan extends Reservation {
 region:OcrRegion;assetId:string;assetRevision:string;sourceRef:string;snapshot:OcrSnapshot;evidenceId:string
}
interface Plan extends Reservation {items:Array<{assetId:string;assetRevision:string;sourceRef:string;inputSha256:string;preview:Uint8Array;snapshot:OcrSnapshot;request?:BasicRequest}>}
export const ocrMessage=(error:unknown)=>{
 const code=error instanceof Error?error.message:''
 if(code.startsWith('HOST_'))return hostErrorMessage(error)
 const messages:Record<string,string>={
  OCR_EDIT_UPGRADE_REQUIRED:'保存文字前，请先确认升级素材库。',
  OCR_TEXT_INVALID:'文字内容无效或超过 16000 字。',
  OCR_SCOPE_EXPIRED:'素材库已变化，请重新选择素材。',
  OCR_RESULT_INVALID:'这次识别的内容不完整，没有保存，可以重试。',
  OCR_RESULT_INCOMPLETE:'画面文字过多，没有读完。可以框选局部补读。',
  OCR_RESULT_CONFLICT:'其他地方已更新文字。已保留草稿，请重新载入后比较。',
  OCR_SOURCE_CHANGED:'素材预览已变化，本次结果没有保存。',
  OCR_RUNTIME_UNAVAILABLE:'还不能识别文字。请到“设置 → AI”安装或连接推理服务，或选择本地识别工具。',
  OCR_TIMEOUT:'文字识别超时，本次没有保存结果。',
  OCR_CANCELLED:'文字识别已取消。',
  OCR_PROCESS_EXIT_UNCONFIRMED:'尚未确认文字识别已停止，请稍后重试。',
  OCR_DRAIN_BLOCKED:'文字识别还没停止，请稍后再关闭。',
  OCR_UPGRADE_REQUIRED:'保存文字前，请先确认升级素材库。',
  OCR_MODEL_CHANGED:'识别工具已变化，请重新选择。',
  OCR_EDITED_SOURCE_CHANGED:'已有修订来自旧预览。已保留修订，请检查图片。',
  OCR_ACK_UNCERTAIN:'暂时无法确认是否保存。已保留草稿，请重新查看库中的文字。',
  OCR_REGION_UNSUPPORTED:'只能补读库内的单帧 PNG、JPEG 或 WebP 原图。',
  OCR_REGION_BASE_REQUIRED:'请先识别整张图片，再补读局部。',
  OCR_BUSY:'文字识别正在使用中，请先完成或取消当前操作。',
  LOCAL_DEPENDENCY_MISSING:'识别工具安装不完整，请重新选择。',
  OCR_DEPENDENCY_MISSING:'识别工具安装不完整，请重新选择。',
  OCR_CAPABILITY_FAILED:'识别工具未通过测试，请重新选择。',
  OCR_RESOURCE_ESTIMATE_EXCEEDED:'识别工具占用的内存过多，暂时无法使用。'
 }
 return messages[code]||'文字识别未完成。已保留原文和输入，请检查识别工具后重试。'
}
export function createOcrController(deps:{host:Host&Partial<Pick<ActiveLibraryHost,'readManagedOriginal'|'readVisualSession'|'readAssetContext'|'beginBasicRequest'|'claimBasicAnalysis'|'markBasicAnalysisSent'|'finishBasicAnalysis'>>;runtime:OcrRuntime;changed(scope:OcrScope):void;onRetired?(libraryIdentity:string):Promise<void>;drainTimeoutMs?:number;runtimeChanged?():void;reserve?(bytes:number,signal:AbortSignal,priority?:AiWorkPriority,remote?:boolean):Promise<{release():void}>}){
 let epoch=0,preparing=false,maintenanceHolds=0,drains=0,suspended=false
 type Record={partial?:boolean;owner?:string;receipt?:string;job:OcrJob;abort:AbortController;done:Promise<void>;unconfirmed:boolean}
 let active:Record|null=null,preparation=Promise.resolve(),preparationAbort:AbortController|null=null
 const unreleased=new Set<Promise<void>>()
 const beginPreparation=()=>{preparing=true;preparationAbort=new AbortController();let done!:()=>void;preparation=new Promise<void>(r=>{done=r});return()=>{preparing=false;preparationAbort=null;done()}}
 const plans=new Map<string,Plan|RegionPlan>()
 let starting:{owner:string;receipt?:string}|undefined
 const drop=(receipt:string)=>{
  const plan=plans.get(receipt)
  if(plan){clearTimeout(plan.timer);plans.delete(receipt);plan.release()}
 }
 const clearPlans=()=>{for(const p of plans.values()){clearTimeout(p.timer);p.release()}plans.clear()}
 const reserve=deps.reserve??(async()=>({release(){}}))
 const retain=(error:OcrProcessUnconfirmedError,release:()=>void)=>{unreleased.add(error.released);void error.released.then(()=>{release();unreleased.delete(error.released)})}
 const matches=(s:Scope)=>{const a=deps.host.inspect();return a.state==='ready'&&a.identity===s.libraryIdentity&&a.generation===s.generation}
 const requireScope=(s:Scope)=>{if(!s||!matches(s))throw Error('OCR_SCOPE_EXPIRED')}
 const busy=()=>active?.job.state==='running'||unreleased.size>0
 const invalidate=()=>{epoch++;clearPlans();preparationAbort?.abort();active?.abort.abort()}
 const suspend=()=>{suspended=true;invalidate()}
 const assertAdmission=()=>{if(unreleased.size)throw Error('OCR_PROCESS_EXIT_UNCONFIRMED');if(suspended||maintenanceHolds||preparing||busy())throw Error('OCR_BUSY')}
 return{
  async status(){const runtime=await deps.runtime.current();return{configured:!!runtime,remote:Boolean(runtime?.remote),label:runtime?.label||deps.runtime.unavailabilityReason?.()||'尚未选择本地 OCR 环境',job:active&&!active.partial&&matches(active.job)?structuredClone(active.job):null}},
  holdForMaintenance(){if(suspended||busy()||preparing)throw Error('OCR_BUSY');maintenanceHolds++;epoch++;clearPlans();let held=true;return()=>{if(held){held=false;maintenanceHolds--}}},
  async configure(){assertAdmission();const finish=beginPreparation();try{clearPlans();const before=deps.runtimeChanged?await deps.runtime.current():null;await deps.runtime.configure(preparationAbort!.signal);if(deps.runtimeChanged&&(await deps.runtime.current())?.fingerprint!==before?.fingerprint)deps.runtimeChanged()}finally{finish()}},
  async deactivate(){await this.suspendAndDrain();try{await deps.runtime.deactivate?.();deps.runtimeChanged?.()}finally{this.resume()}},
  read:(scope:OcrScope)=>{requireScope(scope);return deps.host.readOcr(scope)},
  async prepare(input:OcrPreparation,owner='main'):Promise<OcrReview>{
   assertAdmission()
   if(!input||Object.keys(input).some(k=>!['libraryIdentity','generation','assetIds','region'].includes(k))||
    !Array.isArray(input.assetIds)||!input.assetIds.length||input.assetIds.length>8||
    input.assetIds.some(id=>typeof id!=='string'||!id||id.length>256)||new Set(input.assetIds).size!==input.assetIds.length)
    throw Error('OCR_INPUT_INVALID')
   const region=input.region===undefined?undefined:reviewOcrRegion(input.region)
   if(region&&input.assetIds.length!==1)throw Error('OCR_INPUT_INVALID')
   requireScope(input)
   if([...plans.values()].some(p=>p.owner!==owner))throw Error('OCR_BUSY')
   const finish=beginPreparation(),signal=preparationAbort!.signal
   clearPlans()
   starting={owner}
   const version=epoch,scope={libraryIdentity:input.libraryIdentity,generation:input.generation}
   let permit:{release():void}|undefined,transferred=false
   try{
    const {assets}=await deps.host.readAssetContext(input.assetIds)
    if(assets.some(asset=>asset.fileType==='mp4'))throw Error('暂不支持识别视频里的文字，请选择图片。')
    const runtime=await deps.runtime.current()
    if(!runtime)throw Error('OCR_RUNTIME_UNAVAILABLE')
    // Reserve another oriented RGBA decode for a crop, or frozen previews for a batch.
    permit=await reserve(reserveBytes(runtime)+(region?4*40_000_000:(input.assetIds.length-1)*16*1048576),signal,undefined,Boolean(runtime.remote))
    if(signal.aborted||version!==epoch)throw Error('OCR_SCOPE_EXPIRED')
    const common={owner,release:()=>permit!.release(),scope,epoch:version,expires:Date.now()+300000,runtime}
    let plan:Plan|RegionPlan,review:OcrReview
    const destination=!runtime.remote?'local':runtime.remote.backendId===INFERENCE_HOST_ID?'own-host':'external'
    const serviceName=destination==='external'?runtime.remote?.serviceName?.trim():undefined
    if(destination==='external'&&!serviceName)throw Error('OCR_RUNTIME_UNAVAILABLE')
    const receipt=randomUUID()
    if(region){
     const assetId=input.assetIds[0],asset=assets.find(a=>a.id===assetId)
     if(!asset||!deps.host.readManagedOriginal||!['png','jpeg','jpg','webp'].includes(asset.fileType??''))throw Error('OCR_REGION_UNSUPPORTED')
     const snapshot=await deps.host.readOcr({...scope,assetId}),evidenceId=transcriptionId(snapshot)
     if(!evidenceId)throw Error('OCR_REGION_BASE_REQUIRED')
     plan={...common,region,assetId,assetRevision:asset.revision,sourceRef:asset.thumbnailRef,snapshot,evidenceId}
     review={receipt,destination,serviceName,count:1,requiresUpgrade:false,region:{...region},runtimeLabel:runtime.label,remote:Boolean(runtime.remote),assetRevision:asset.revision}
    }else{
     const items:Plan['items']=[]
     for(const id of input.assetIds){if(signal.aborted||version!==epoch)throw Error('OCR_SCOPE_EXPIRED');items.push(await freezeItem(scope,id))}
     plan={...common,items}
     review={receipt,destination,serviceName,count:items.length,requiresUpgrade:items.some(i=>i.snapshot.requiresUpgrade),runtimeLabel:runtime.label,remote:Boolean(runtime.remote)}
    }
    requireScope(scope)
    if(signal.aborted||version!==epoch)throw Error('OCR_SCOPE_EXPIRED')
    plans.set(receipt,plan);transferred=true
    plan.timer=setTimeout(()=>drop(receipt),300000)
    plan.timer.unref?.()
    return review
   }finally{starting=undefined;if(!transferred)permit?.release();finish()}
  },
  async run(receipt:string,owner='main'):Promise<OcrJob>{
   assertAdmission()
   const plan=plans.get(receipt)
   if(!plan||plan.owner!==owner)throw Error('OCR_SCOPE_EXPIRED')
   plans.delete(receipt);clearTimeout(plan.timer)
   const finish=beginPreparation(),signal=preparationAbort!.signal
   starting={owner,receipt}
   let transferred=false
   const check=()=>{
    requireScope(plan.scope)
    if(signal.aborted||suspended||maintenanceHolds||plan.epoch!==epoch||plan.expires<Date.now())throw Error('OCR_SCOPE_EXPIRED')
   }
   try{
    check()
    const runtime=await deps.runtime.current()
    check()
    if(!runtime||runtime.fingerprint!==plan.runtime.fingerprint||runtime.remote?.backendId!==plan.runtime.remote?.backendId||runtime.remote?.serviceName!==plan.runtime.remote?.serviceName)throw Error('OCR_MODEL_CHANGED')
    if('items' in plan&&(await deps.host.readAssetContext([])).schemaVersion>=14){
     for(const item of plan.items){
      check()
      item.request={...plan.scope,assetId:item.assetId,sessionToken:item.snapshot.sessionToken,requestId:randomUUID(),capability:'ocr',assetRevision:item.assetRevision,previewGeneration:item.sourceRef,...ocrBinding(runtime)}
      await deps.host.beginBasicRequest!(item.request)
     }
    }
    check()
    const targets='items' in plan?plan.items:[plan]
    const record:Record={owner,receipt,partial:'region' in plan,job:{...plan.scope,id:randomUUID(),state:'running',items:targets.map(i=>({assetId:i.assetId,state:'queued'}))},abort:new AbortController(),done:Promise.resolve(),unconfirmed:false}
    active=record;transferred=true
    if('items' in plan){
     record.done=execute(plan,record)
     return structuredClone(record.job)
    }
    const result=executeRegion(plan,record)
    record.done=result.then(()=>{})
    const supplement=await result
    return {...structuredClone(record.job),...(supplement?{supplement}:{})}
   }finally{starting=undefined;if(!transferred)plan.release();finish()}
  },
  backgroundAvailability(){return{busy:!!busy()||preparing||maintenanceHolds>0||suspended||plans.size>0,unconfirmed:unreleased.size>0}},
  /** A reviewed basic batch and the single background scheduler reuse this same OCR owner. */
  async runAuthorized(request:BasicRequest,signal:AbortSignal,priority:AiWorkPriority,background?:BackgroundExecutionClaim){
   assertAdmission();if(plans.size)throw Error('OCR_BUSY');requireScope(request)
   const finish=beginPreparation(),abort=preparationAbort!,cancel=()=>abort.abort();signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel()
   let permit:{release():void}|undefined,claim:BasicClaim|undefined,unknown=false,sent=false,responded=false
   try{
    const runtime=await deps.runtime.current();if(!runtime||runtime.fingerprint!==request.bindingSha256)throw Error('OCR_MODEL_CHANGED')
    permit=await reserve(reserveBytes(runtime),abort.signal,priority,Boolean(runtime.remote));abort.signal.throwIfAborted()
    if((await deps.runtime.current())?.fingerprint!==runtime.fingerprint)throw Error('OCR_MODEL_CHANGED')
    const input=await freezeItem(request,request.assetId);abort.signal.throwIfAborted()
    claim=await deps.host.claimBasicAnalysis!({...request,inputSha256:input.inputSha256})
    await deps.host.markBasicAnalysisSent!(claim,background);sent=true;abort.signal.throwIfAborted()
    const observation=await runtime.run(input.preview,abort.signal);responded=true;abort.signal.throwIfAborted();requireScope(request)
    await deps.host.commitOcr({...request,expectedRevision:input.snapshot.revision,allowUpgrade:false,basicClaim:claim,background,evidence:{id:'ocr:'+claim.attemptId,assetId:request.assetId,assetRevision:input.assetRevision,sourceRef:input.sourceRef,inputSha256:input.inputSha256,createdAt:new Date().toISOString(),observation}},abort.signal)
    try{deps.changed(request)}catch{}
   }catch(error){
    unknown=error instanceof OcrProcessUnconfirmedError
    if(claim)try{await deps.host.finishBasicAnalysis!(claim,unknown?'unknown':abort.signal.aborted?'cancelled':'failed')}catch{}
    if(error instanceof OcrProcessUnconfirmedError){const held=permit;retain(error,()=>held?.release())}
    if(unknown||sent&&!responded&&abort.signal.aborted)throw Error(unknown?'OCR_PROCESS_EXIT_UNCONFIRMED':'OCR_CANCELLED')
    throw error
   }finally{if(!unknown)permit?.release();signal.removeEventListener('abort',cancel);finish()}
  },
  async runBackground(input:{scope:Scope;runtimeFingerprint:string;reserveBytes:number;signal:AbortSignal;claim():Promise<BackgroundOcrClaim|null>;sent(claim:BackgroundOcrClaim):Promise<void>;commit(claim:BackgroundOcrClaim,ocr:OcrCommit,signal:AbortSignal):Promise<BackgroundOcrReceipt>;finish(claim:BackgroundOcrClaim,state:'failed'|'cancelled'|'unknown'|'deferred'):Promise<void>}):Promise<BackgroundOcrReceipt|null>{
   assertAdmission();if(plans.size)throw Error('OCR_BUSY');requireScope(input.scope)
   const finish=beginPreparation(),abort=preparationAbort!,version=epoch,cancel=()=>abort.abort()
   input.signal.addEventListener('abort',cancel,{once:true});if(input.signal.aborted)cancel()
   let permit:{release():void}|undefined,unknown=false,claim:BackgroundOcrClaim|null=null,record:Record|undefined
   try{
    if(input.reserveBytes<OCR_HOST_RESERVE_BYTES)throw Error('OCR_RESOURCE_BUDGET')
    permit=await reserve(input.reserveBytes,abort.signal,'background');abort.signal.throwIfAborted()
    const runtime=await deps.runtime.current();if(!runtime||runtime.fingerprint!==input.runtimeFingerprint)throw Error('OCR_MODEL_CHANGED')
    if(version!==epoch)throw Error('OCR_SCOPE_EXPIRED');requireScope(input.scope);abort.signal.throwIfAborted()
    claim=await input.claim();if(!claim)return null
    record={job:{...input.scope,id:claim.attemptId,state:'running',items:[{assetId:claim.assetId,state:'running'}]},abort,done:preparation,unconfirmed:false};active=record
    const item=await freezeItem(input.scope,claim.assetId)
    abort.signal.throwIfAborted();if(version!==epoch)throw Error('OCR_SCOPE_EXPIRED');requireScope(input.scope)
    await input.sent(claim);abort.signal.throwIfAborted()
    const observation=await runtime.run(item.preview,abort.signal)
    abort.signal.throwIfAborted();if(version!==epoch)throw Error('OCR_SCOPE_EXPIRED');requireScope(input.scope)
    const receipt=await input.commit(claim,{...input.scope,assetId:claim.assetId,sessionToken:item.snapshot.sessionToken,expectedRevision:item.snapshot.revision,allowUpgrade:false,evidence:{id:'ocr:'+claim.attemptId,assetId:claim.assetId,assetRevision:item.assetRevision,sourceRef:item.sourceRef,inputSha256:item.inputSha256,createdAt:new Date().toISOString(),observation}},abort.signal)
    record.job.state='completed';record.job.items[0].state='completed';try{deps.changed({...input.scope,assetId:claim.assetId})}catch{}return receipt
   }catch(error){
    unknown=error instanceof OcrProcessUnconfirmedError
    if(record){record.unconfirmed=unknown;record.job.state=unknown?'failed':abort.signal.aborted?'cancelled':'failed';record.job.items[0].state=record.job.state;record.job.items[0].error=ocrMessage(error)}
    if(claim){try{await input.finish(claim,unknown?'unknown':abort.signal.aborted?'cancelled':error instanceof Error&&error.message==='BACKGROUND_OCR_RESOURCES_CHANGED'?'deferred':'failed')}catch{}}
    if(error instanceof OcrProcessUnconfirmedError){const held=permit;retain(error,()=>{held?.release();if(claim)void input.finish(claim,'failed').catch(()=>{})})}
    throw error
   }finally{if(!unknown)permit?.release();input.signal.removeEventListener('abort',cancel);finish()}
  },
  cancelOwner(owner:string){
   for(const [receipt,plan] of plans)if(plan.owner===owner)drop(receipt)
   if(starting?.owner===owner)preparationAbort?.abort()
   if(active?.owner===owner)active.abort.abort()
  },
  cancel(receipt?:string,owner='main'){
   if(receipt!==undefined){
    if(plans.get(receipt)?.owner===owner)drop(receipt)
    if(starting?.owner===owner&&starting.receipt===receipt)preparationAbort?.abort()
    if(active?.owner!==owner||active.receipt!==receipt)return null
   }else{
    if(starting?.owner===owner)preparationAbort?.abort()
    if(active?.owner&&active.owner!==owner)return null
    if(!starting&&!active?.owner)preparationAbort?.abort()
   }
   active?.abort.abort()
   return active?structuredClone(active.job):null
  },
  async correct(input:OcrCorrection){
   requireScope(input)
   const {libraryIdentity,generation,assetId}=input
   const scope={libraryIdentity,generation,assetId}
   const notify=async(result:OcrSnapshot)=>{
    try{deps.changed(scope)}catch{}
    if(input.allowUpgrade && (input.expectedSchemaVersion??20)<16 && (result.schemaVersion??0)>=16)
     await deps.onRetired?.(libraryIdentity)
   }
   let result:OcrSnapshot
   try{result=await deps.host.correctOcr(input)}
   catch(error){
    if(!(error instanceof Error)||!error.message.endsWith('_ACK_UNCERTAIN'))throw error
    const current=await deps.host.readOcr(scope).catch(()=>null)
    if(current&&current.sessionToken===input.sessionToken)await notify(current)
    throw Error('OCR_ACK_UNCERTAIN')
   }
   await notify(result)
   return result
  },
  invalidate,
  suspend,
  resume(){if(!drains&&!preparing&&!busy()){suspended=false;deps.runtime.resume?.()}},
  async suspendAndDrain(){
   suspend();drains++
   let timer:ReturnType<typeof setTimeout>|undefined
   try{
    await Promise.race([
     (async()=>{await Promise.all([preparation,deps.runtime.suspendAndDrain?.()]);await active?.done;await Promise.all([...unreleased])})(),
     new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('OCR_DRAIN_BLOCKED')),deps.drainTimeoutMs??5000)})
    ])
   }finally{clearTimeout(timer);drains--}
  }

 }
 async function freezeItem(scope:Scope,id:string):Promise<Plan['items'][number]>{
  const a=(await deps.host.readAssetContext([id])).assets.find(x=>x.id===id);if(!a)throw Error('OCR_SOURCE_CHANGED')
  const snapshot=await deps.host.readOcr({...scope,assetId:id}),bytes=await deps.host.readPreview(id)
  const preview=await prepareOcrPreview(bytes)
  return{assetId:id,assetRevision:a.revision,sourceRef:a.thumbnailRef,snapshot,preview,inputSha256:createHash('sha256').update(preview).digest('hex')}
 }
 async function executeRegion(plan:RegionPlan,record:Record):Promise<OcrSupplement|undefined>{
  const item=record.job.items[0],signal=record.abort.signal
  const check=()=>{signal.throwIfAborted();requireScope(plan.scope);if(plan.epoch!==epoch)throw Error('OCR_SCOPE_EXPIRED')}
  const checkSource=async()=>{
   check()
   const source=(await deps.host.readAssetContext([plan.assetId])).assets.find(a=>a.id===plan.assetId)
   if(!source||source.revision!==plan.assetRevision||source.thumbnailRef!==plan.sourceRef)throw Error('OCR_SOURCE_CHANGED')
   const snapshot=await deps.host.readOcr({...plan.scope,assetId:plan.assetId})
   if(snapshot.sessionToken!==plan.snapshot.sessionToken||snapshot.revision!==plan.snapshot.revision||
     transcriptionId(snapshot)!==plan.evidenceId)throw Error('OCR_RESULT_CONFLICT')
   check()
  }
  try{
   item.state='running'
   await checkSource()
   const original=await deps.host.readManagedOriginal!(plan.assetId,plan.assetRevision,plan.sourceRef)
    .catch(()=>{throw Error('OCR_SOURCE_CHANGED')})
   check()
   const {data,width,height}=await prepareOcrRegion(original.bytes,plan.region)
   check()
   const observation=validateOcrObservation(await plan.runtime.run(data,signal))
   if(observation.width!==width||observation.height!==height)throw Error('OCR_RESULT_INVALID')
   await checkSource()
   record.job.state=item.state='completed'
   return {region:plan.region,assetRevision:plan.assetRevision,revision:plan.snapshot.revision,evidenceId:plan.evidenceId,
    text:ocrText(observation),width,height}
  }catch(error){
   if(error instanceof OcrProcessUnconfirmedError){record.unconfirmed=true;retain(error,plan.release)}
   record.job.state=item.state=!record.unconfirmed&&(signal.aborted||plan.epoch!==epoch)?'cancelled':'failed'
   if(item.state==='failed')item.error=ocrMessage(error)
  }finally{if(!record.unconfirmed)plan.release()}
 }
 async function execute(plan:Plan,record:Record){
  try{for(const [index,input] of plan.items.entries()){
   const item=record.job.items[index]
   if(record.unconfirmed||record.abort.signal.aborted||plan.epoch!==epoch||!matches(plan.scope)){item.state='cancelled';continue}
   item.state='running'
   let claim:BasicClaim|undefined
   try{
    const before=await deps.host.readOcr({...plan.scope,assetId:item.assetId});if(before.sessionToken!==input.snapshot.sessionToken||before.revision!==input.snapshot.revision)throw Error('OCR_RESULT_CONFLICT')
    const source=(await deps.host.readAssetContext([item.assetId])).assets[0];if(!source||source.revision!==input.assetRevision||source.thumbnailRef!==input.sourceRef)throw Error('OCR_SOURCE_CHANGED')
    if(input.request){claim=await deps.host.claimBasicAnalysis!({...input.request,inputSha256:input.inputSha256});await deps.host.markBasicAnalysisSent!(claim)}
    const observation=await plan.runtime.run(input.preview,record.abort.signal)
    if(record.abort.signal.aborted||plan.epoch!==epoch)throw Error('OCR_CANCELLED');requireScope(plan.scope)
    await deps.host.commitOcr({...plan.scope,assetId:item.assetId,sessionToken:input.snapshot.sessionToken,expectedRevision:input.snapshot.revision,allowUpgrade:true,basicClaim:claim,evidence:{id:'ocr:'+(claim?.attemptId??randomUUID()),assetId:item.assetId,assetRevision:input.assetRevision,sourceRef:input.sourceRef,inputSha256:input.inputSha256,createdAt:new Date().toISOString(),observation}},record.abort.signal)
    item.state='completed';try{deps.changed({...plan.scope,assetId:item.assetId})}catch{}
   }catch(error){
    if(claim)try{await deps.host.finishBasicAnalysis!(claim,error instanceof OcrProcessUnconfirmedError?'unknown':record.abort.signal.aborted?'cancelled':'failed')}catch{}
    if(error instanceof OcrProcessUnconfirmedError){record.unconfirmed=true;retain(error,plan.release);item.state='failed';item.error=ocrMessage(error)}
    else{item.state=record.abort.signal.aborted||plan.epoch!==epoch?'cancelled':'failed';item.error=item.state==='failed'?ocrMessage(error):undefined}
   }
   finally{input.preview=new Uint8Array()}
  }}finally{const n=record.job.items.filter(i=>i.state==='completed').length;record.job.state=record.unconfirmed?'failed':n===record.job.items.length?'completed':n?'partial':record.abort.signal.aborted||plan.epoch!==epoch?'cancelled':'failed';plan.items=[];if(!record.unconfirmed)plan.release()}
 }
}
