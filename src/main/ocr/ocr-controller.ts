import type {BackgroundOcrClaim,BackgroundOcrReceipt} from '../../shared/contracts/background-ocr.contract'
import {randomUUID,createHash} from 'node:crypto'
import sharp from 'sharp'
import {OcrProcessUnconfirmedError} from './local-ocr-process'
import type {BasicRequest,BasicClaim} from '../../shared/contracts/basic-analysis.contract'
import type {BackgroundExecutionClaim} from '../../shared/contracts/background-analysis.contract'
import type {AiWorkPriority} from '../visual-ai/visual-admission'
import type {ActiveLibraryHost} from '../../shared/contracts/active-library.contract'
import type {OcrScope,OcrCommit,OcrJob,OcrReview,OcrSnapshot,OcrCorrection} from '../../shared/contracts/asset-ocr.contract'
import type {OcrRuntime,OcrRuntimeHandle} from './ocr-runtime'
type Scope=Omit<OcrScope,'assetId'>
type Host=Pick<ActiveLibraryHost,'inspect'|'readAssetContext'|'readPreview'|'readOcr'|'commitOcr'|'correctOcr'>
// Host-side decode/codec/frozen/transport/result upper accounting reserve; not a model peak estimate.
// macOS CPU wheels measured 874 MB at the declared maximum input. Reserve
// the full observed envelope plus the existing 25% margin; the Governor charges
// this larger allocation instead of relaxing qualification or input limits.
export const OCR_WORKER_RESERVE_BYTES=(process.platform==='darwin'?1280:1024)*1024**2
export const OCR_HOST_RESERVE_BYTES=2*32*1048576+4*40000000+3*16*1048576+2*1048576+128*1048576+OCR_WORKER_RESERVE_BYTES
interface Plan{release():void;timer?:ReturnType<typeof setTimeout>;scope:Scope;expires:number;epoch:number;runtime:OcrRuntimeHandle;items:Array<{assetId:string;assetRevision:string;sourceRef:string;inputSha256:string;preview:Uint8Array;snapshot:OcrSnapshot;request?:BasicRequest}>}
export const ocrMessage=(error:unknown)=>{
 const code=error instanceof Error?error.message:''
 const messages:Record<string,string>={OCR_SCOPE_EXPIRED:'素材库已变化，请重新选择素材。',OCR_RESULT_CONFLICT:'OCR 已在其他位置更新，草稿已保留，请重新载入后核对。',OCR_SOURCE_CHANGED:'素材预览已变化，本次结果没有保存。',OCR_RUNTIME_UNAVAILABLE:'本地 OCR 环境不可用，请先选择已安装的环境。',OCR_TIMEOUT:'文字识别超时，本次没有保存结果。',OCR_CANCELLED:'文字识别已取消。',OCR_PROCESS_EXIT_UNCONFIRMED:'尚未确认 OCR 进程退出，已阻止新的识别与维护操作。',OCR_DRAIN_BLOCKED:'OCR 尚未安全停止，请稍后重试关闭。',OCR_UPGRADE_REQUIRED:'请先确认 OCR 存储升级。',OCR_MODEL_CHANGED:'OCR 模型文件已变化，请重新配置并确认。',OCR_EDITED_SOURCE_CHANGED:'已有修订属于旧预览，结果保留，请先检查素材版本。'}
 if(code==='OCR_BUSY')return '文字识别仍在处理或等待选择环境。请先完成或取消当前操作，再重试。'
 if(code==='LOCAL_DEPENDENCY_MISSING'||code==='OCR_DEPENDENCY_MISSING')return '所选 Python 环境缺少 OCR 所需依赖，请选择已完整安装的可信环境。'
 if(code==='OCR_CAPABILITY_FAILED')return 'OCR 未通过识字、空图或最大输入的真实验证，尚未启用。'
 if(code==='OCR_RESOURCE_ESTIMATE_EXCEEDED')return 'OCR 的实测占用超过受支持预算，尚未启用；其他已配置能力仍可使用。'
 return messages[code]||'OCR 操作未完成；已有结果和输入保留，请检查本地环境后重试。'
}
export function createOcrController(deps:{host:Host&Partial<Pick<ActiveLibraryHost,'readVisualSession'|'readAssetContext'|'beginBasicRequest'|'claimBasicAnalysis'|'markBasicAnalysisSent'|'finishBasicAnalysis'>>;runtime:OcrRuntime;changed(scope:OcrScope):void;drainTimeoutMs?:number;runtimeChanged?():void;reserve?(bytes:number,signal:AbortSignal,priority?:AiWorkPriority):Promise<{release():void}>}){
 let epoch=0,preparing=false,maintenanceHolds=0,drains=0,suspended=false
 type Record={job:OcrJob;abort:AbortController;done:Promise<void>;unconfirmed:boolean}
 let active:Record|null=null,preparation=Promise.resolve(),preparationAbort:AbortController|null=null
 const unreleased=new Set<Promise<void>>()
 const beginPreparation=()=>{preparing=true;preparationAbort=new AbortController();let done!:()=>void;preparation=new Promise<void>(r=>{done=r});return()=>{preparing=false;preparationAbort=null;done()}}
 const plans=new Map<string,Plan>()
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
  async status(){const runtime=await deps.runtime.current();return{configured:!!runtime,label:runtime?.label||deps.runtime.unavailabilityReason?.()||'尚未选择本地 OCR 环境',job:active&&matches(active.job)?structuredClone(active.job):null}},
  holdForMaintenance(){if(suspended||busy()||preparing)throw Error('OCR_BUSY');maintenanceHolds++;epoch++;clearPlans();let held=true;return()=>{if(held){held=false;maintenanceHolds--}}},
  async configure(){assertAdmission();const finish=beginPreparation();try{clearPlans();const before=deps.runtimeChanged?await deps.runtime.current():null;await deps.runtime.configure(preparationAbort!.signal);if(deps.runtimeChanged&&(await deps.runtime.current())?.fingerprint!==before?.fingerprint)deps.runtimeChanged()}finally{finish()}},
  async deactivate(){await this.suspendAndDrain();try{await deps.runtime.deactivate?.();deps.runtimeChanged?.()}finally{this.resume()}},
  read:(scope:OcrScope)=>{requireScope(scope);return deps.host.readOcr(scope)},
  async prepare(input:Scope&{assetIds:string[]}):Promise<OcrReview>{
   assertAdmission()
   if(!input||Object.keys(input).some(k=>!['libraryIdentity','generation','assetIds'].includes(k))||!Array.isArray(input.assetIds)||!input.assetIds.length||input.assetIds.length>8||new Set(input.assetIds).size!==input.assetIds.length)throw Error('OCR_INPUT_INVALID')
   requireScope(input);const finish=beginPreparation();clearPlans();const version=epoch;let permit:{release():void}|undefined,transferred=false
   try{
    if((await deps.host.readAssetContext(input.assetIds)).assets.some(asset=>asset.fileType==='mp4'))throw Error('视频暂不支持整段 OCR；工作集可播放和保存参考帧。')
    const runtime=await deps.runtime.current();if(!runtime)throw Error('OCR_RUNTIME_UNAVAILABLE')
    permit=await reserve(OCR_HOST_RESERVE_BYTES+7*16*1048576,preparationAbort!.signal)
    const items:Plan['items']=[]
    for(const id of input.assetIds)items.push(await freezeItem(input,id))
    requireScope(input);if(version!==epoch)throw Error('OCR_SCOPE_EXPIRED')
    const receipt=randomUUID(),plan:Plan={release:()=>permit!.release(),scope:{libraryIdentity:input.libraryIdentity,generation:input.generation},epoch:version,expires:Date.now()+300000,runtime,items};plans.set(receipt,plan);transferred=true;plan.timer=setTimeout(()=>{if(plans.get(receipt)===plan){plans.delete(receipt);plan.release()}},300000);plan.timer.unref?.()
    return{receipt,count:items.length,requiresUpgrade:items.some(i=>i.snapshot.requiresUpgrade),runtimeLabel:runtime.label}
   }finally{if(!transferred)permit?.release();finish()}
  },
  async run(receipt:string){assertAdmission();const plan=plans.get(receipt);if(!plan||plan.epoch!==epoch||plan.expires<Date.now())throw Error('OCR_SCOPE_EXPIRED');requireScope(plan.scope)
   const finish=beginPreparation()
   try{
    const runtime=await deps.runtime.current();if(runtime?.fingerprint!==plan.runtime.fingerprint)throw Error('OCR_MODEL_CHANGED')
    requireScope(plan.scope);if(suspended||maintenanceHolds||plan.epoch!==epoch||!plans.has(receipt))throw Error('OCR_SCOPE_EXPIRED');plans.delete(receipt);clearTimeout(plan.timer)
    if((await deps.host.readAssetContext([])).schemaVersion>=14){for(const item of plan.items){item.request={...plan.scope,assetId:item.assetId,sessionToken:item.snapshot.sessionToken,requestId:randomUUID(),capability:'ocr',assetRevision:item.assetRevision,previewGeneration:item.sourceRef,backendId:'local-ocr',model:runtime!.label,bindingSha256:runtime!.fingerprint,recipe:'rapidocr-onnxruntime-1.4.4',location:'local'};await deps.host.beginBasicRequest!(item.request)}}
    const record:Record={job:{...plan.scope,id:randomUUID(),state:'running',items:plan.items.map(i=>({assetId:i.assetId,state:'queued'}))},abort:new AbortController(),done:Promise.resolve(),unconfirmed:false};active=record
    record.done=execute(plan,record);return structuredClone(record.job)
   }finally{finish()}
  },
  backgroundAvailability(){return{busy:!!busy()||preparing||maintenanceHolds>0||suspended||plans.size>0,unconfirmed:unreleased.size>0}},
  /** A reviewed basic batch and the single background scheduler reuse this same OCR owner. */
  async runAuthorized(request:BasicRequest,signal:AbortSignal,priority:AiWorkPriority,background?:BackgroundExecutionClaim){
   assertAdmission();if(plans.size)throw Error('OCR_BUSY');requireScope(request)
   const finish=beginPreparation(),abort=preparationAbort!,cancel=()=>abort.abort();signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel()
   let permit:{release():void}|undefined,claim:BasicClaim|undefined,unknown=false,sent=false,responded=false
   try{
    permit=await reserve(OCR_HOST_RESERVE_BYTES,abort.signal,priority);abort.signal.throwIfAborted()
    const runtime=await deps.runtime.current();if(!runtime||runtime.fingerprint!==request.bindingSha256)throw Error('OCR_MODEL_CHANGED')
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
  cancel(){preparationAbort?.abort();active?.abort.abort();return active?structuredClone(active.job):null},
  async correct(input:OcrCorrection){requireScope(input);const result=await deps.host.correctOcr(input);try{deps.changed(input)}catch{}return result},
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
  if(bytes.byteLength>32*1024*1024)throw Error('OCR_INPUT_INVALID')
  const preview=await sharp(bytes,{limitInputPixels:40000000}).rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'}).png().toBuffer()
  if(preview.length>16*1024*1024)throw Error('OCR_INPUT_INVALID')
  return{assetId:id,assetRevision:a.revision,sourceRef:a.thumbnailRef,snapshot,preview,inputSha256:createHash('sha256').update(preview).digest('hex')}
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
