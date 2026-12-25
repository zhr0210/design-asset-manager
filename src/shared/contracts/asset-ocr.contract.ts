/** A dedicated recognition result. Empty recognition is valid; failure is never represented as empty. */
export interface OcrBlock {text:string;confidence:number;polygon:Array<[number,number]>}
interface BoxedText {
 engine:'rapidocr-onnxruntime';version:'1.4.4';recipe:'rapidocr-preview-v1'
 modelSha256:{det:string;cls:string;rec:string}
 width:number;height:number;elapsedMs:number;threshold:number;blocks:OcrBlock[]
}
/** Text read by a vision model. It reports no positions and no confidence, so none are shown or invented. */
export interface PlainText {
 engine:'vision-model';version:string;recipe:'host-text-v1';modelSha256:string
 width:number;height:number;elapsedMs:number;blocks:Array<{text:string}>
}
export type OcrObservation=BoxedText|PlainText
function validatePlainText(r:PlainText):PlainText {
 const size=(n:number)=>Number.isInteger(n)&&n>0&&n<=1600
 const text=Array.isArray(r.blocks)&&r.blocks.length<=500&&r.blocks.every(b=>typeof b?.text==='string'&&b.text.trim()&&b.text.length<=2000)
 if(r.recipe!=='host-text-v1'||typeof r.version!=='string'||!/^[\w./:-]{1,200}$/.test(r.version)||typeof r.modelSha256!=='string'||!/^[a-f0-9]{64}$/.test(r.modelSha256)||
   !size(r.width)||!size(r.height)||!Number.isFinite(r.elapsedMs)||r.elapsedMs<0||!text||r.blocks.reduce((n,b)=>n+b.text.length,0)>16000)throw Error('OCR_RESULT_INVALID')
 return {engine:r.engine,version:r.version,recipe:r.recipe,modelSha256:r.modelSha256,width:r.width,height:r.height,elapsedMs:r.elapsedMs,blocks:r.blocks.map(b=>({text:b.text}))}
}
export function validateOcrObservation(input:unknown):OcrObservation {
 const fail=():never=>{throw Error('OCR_RESULT_INVALID')}
 if(!input||typeof input!=='object'||Array.isArray(input))return fail()
 if((input as OcrObservation).engine==='vision-model')return validatePlainText(input as PlainText)
 const r=input as BoxedText
 if(r.engine!=='rapidocr-onnxruntime'||r.version!=='1.4.4'||r.recipe!=='rapidocr-preview-v1'||
   !Number.isInteger(r.width)||!Number.isInteger(r.height)||r.width<1||r.height<1||r.width>1600||r.height>1600||
   !Number.isFinite(r.elapsedMs)||r.elapsedMs<0||r.elapsedMs>120000||r.threshold!==.5||
   !r.modelSha256||!['det','cls','rec'].every(k=>/^[a-f0-9]{64}$/.test(r.modelSha256[k as keyof typeof r.modelSha256]))||
   !Array.isArray(r.blocks)||r.blocks.length>500)return fail()
 let chars=0
 const blocks=r.blocks.map(b=>{
  if(!b||typeof b.text!=='string'||!b.text.trim()||b.text.length>2000||!Number.isFinite(b.confidence)||b.confidence<r.threshold||b.confidence>1||!Array.isArray(b.polygon)||b.polygon.length!==4)return fail()
  chars+=b.text.length;if(chars>16000)return fail()
  const polygon=b.polygon.map(p=>{if(!Array.isArray(p)||p.length!==2||p.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1))return fail();return [p[0],p[1]] as [number,number]})
  const area=Math.abs(polygon.reduce((sum,p,i)=>sum+p[0]*polygon[(i+1)%4][1]-polygon[(i+1)%4][0]*p[1],0));if(area<1e-10)return fail()
  return{text:b.text,confidence:b.confidence,polygon}
 })
 return{engine:r.engine,version:r.version,recipe:r.recipe,modelSha256:{det:r.modelSha256.det,cls:r.modelSha256.cls,rec:r.modelSha256.rec},width:r.width,height:r.height,elapsedMs:r.elapsedMs,threshold:.5,blocks}
}
export const ocrText=(result:OcrObservation)=>result.blocks.map((b:{text:string})=>b.text).join('\n')

export interface OcrScope {libraryIdentity:string;generation:string;assetId:string}
export interface OcrEvidence {id:string;assetId:string;assetRevision:string;sourceRef:string;inputSha256:string;createdAt:string;observation:OcrObservation}
export interface OcrSummary {evidenceId:string;revision:number;text:string;sourceText:string;edited:boolean;engine:string;version:string;createdAt:string;blockCount:number}
export interface VisualTranscription {
 id:string; model:string; createdAt:string; text:string; inputSha256:string; sourceRef:string
}
export interface OcrSnapshot {
 sessionToken:string;revision:number;requiresUpgrade:boolean;schemaVersion?:number;assetRevision?:string
 evidence:OcrEvidence|null;visual?:VisualTranscription;editedText:string|null
}
export const transcriptionId=(s:OcrSnapshot)=>s.evidence?.id??s.visual?.id
export const transcriptionSource=(s:OcrSnapshot)=>s.evidence?ocrText(s.evidence.observation):s.visual?.text??''
export const effectiveTranscription=(s:OcrSnapshot)=>s.editedText??transcriptionSource(s)
export interface OcrCommit extends OcrScope {sessionToken:string;expectedRevision:number;allowUpgrade:boolean;evidence:OcrEvidence;basicClaim?:import('./basic-analysis.contract').BasicClaim;background?:import('./background-analysis.contract').BackgroundExecutionClaim}
export interface OcrCorrection extends OcrScope {
 sessionToken:string;expectedRevision:number;evidenceId:string;text:string|null
 expectedSchemaVersion?:number;allowUpgrade?:boolean;expectedAssetRevision?:string
}
export interface OcrRegion {left:number;top:number;width:number;height:number}
export interface OcrSupplement {
 region:OcrRegion;assetRevision:string;revision:number;evidenceId:string;text:string;width:number;height:number
}
export interface OcrPreparation extends Omit<OcrScope,'assetId'> {assetIds:string[];region?:OcrRegion}
export interface OcrJob {supplement?:OcrSupplement;id:string;libraryIdentity:string;generation:string;state:'running'|'completed'|'partial'|'failed'|'cancelled';items:Array<{assetId:string;state:'queued'|'running'|'completed'|'failed'|'cancelled';error?:string}>}
export interface OcrReview {
  destination: import('./inference-host.contract').ReviewDestination;
  serviceName?:string;
  region?:OcrRegion;assetRevision?:string;receipt:string;count:number;requiresUpgrade:boolean;runtimeLabel:string;remote:boolean}
export type OcrResponse<T>={ok:true;value:T}|{ok:false;error:string}
export interface OcrStatus {configured:boolean;remote:boolean;label:string;job:OcrJob|null}
export interface OcrApi {
 status():Promise<OcrResponse<OcrStatus>>
 configure():Promise<OcrResponse<OcrStatus>>
 deactivate():Promise<OcrResponse<OcrStatus>>
 read(scope:OcrScope):Promise<OcrResponse<OcrSnapshot>>
 prepare(input:OcrPreparation):Promise<OcrResponse<OcrReview>>
 run(receipt:string):Promise<OcrResponse<OcrJob>>
 cancel(receipt?:string):Promise<OcrResponse<OcrJob|null>>
 correct(input:OcrCorrection):Promise<OcrResponse<OcrSnapshot>>
 onChanged(listener:(scope:OcrScope)=>void):()=>void
 onRuntimeChanged(listener:()=>void):()=>void
}
export const OCR_STATUS='asset-ocr:status',OCR_CONFIGURE='asset-ocr:configure',OCR_READ='asset-ocr:read',OCR_PREPARE='asset-ocr:prepare',OCR_RUN='asset-ocr:run',OCR_CANCEL='asset-ocr:cancel',OCR_CORRECT='asset-ocr:correct',OCR_CHANGED='asset-ocr:changed',OCR_RUNTIME_CHANGED='asset-ocr:runtime-changed'
