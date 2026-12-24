import type {AssetSearchRequest,AssetSearchPage} from './asset-search.contract'
import {validateAssetSearchRequest} from './asset-search.contract'
export interface RetrievalLanguageEvidence {
  language:'zh'|'en'|'mixed'
  correct:number
  total:number
}
interface Encoder {image:string;text:string;name:string;related:number;group:number;relevant?:{baseline:readonly string[];floor:number;window:number}}
/** Changing these words needs a new recipe name in `asset-retrieval-store`, because their average is stored with the vectors. */
const baselineWords=['图片','文字','一件物品','风景','人物','动物','建筑','交通工具','食品','文件','a photo','a document','an object','a place','a person','abstract',
  '科技','自然','运动','音乐','家具','衣服','节日','颜色'] as const
/** Each encoder's exact input recipes, its name, and the image-to-image cosine at which its results count as related or grouped.
 * `relevant` drops text matches that are only nearest neighbours. Some pictures sit close to every query, so scores are taken
 * above each picture's average for the everyday `baseline` words. The picture counts twice, or once together with the asset's own
 * words when those fit better; that sum needs `floor` and may trail the best one by `window`. */
export const retrievalEncoders=[
  {image:'siglip2-rgb-224-v1',text:'siglip2-original-text-64-v1',name:'SigLIP2',related:.65,group:.90},
  {image:'embeddinggemma2-rgb-1024-white-v1',text:'embeddinggemma2-search-query-v1',name:'EmbeddingGemma 2',related:.80,group:.94,relevant:{baseline:baselineWords,floor:.07,window:.07}}
] as const satisfies readonly Encoder[]
export type RetrievalEncoder=typeof retrievalEncoders[number]
export const retrievalEncoder=(imageRecipe:string):Encoder=>retrievalEncoders.find(e=>e.image===imageRecipe)??retrievalEncoders[0]
export interface RetrievalQualification {
  fingerprint:string
  spaceId:string
  dimension:768
  encoding:'float32-le'
  normalization:'l2'
  distance:'cosine'
  imageRecipe:RetrievalEncoder['image']
  textRecipe:RetrievalEncoder['text']
  languages:RetrievalLanguageEvidence[]
  validationRecipe?:'public-subjects-and-colour-report-v1'|'public-subjects-v1'
  imageChecks?:{correct:number;total:number}
  additionalChecks?:RetrievalLanguageEvidence[]
  testedAt:string
  peakRamBytes:number
}
export interface RetrievalModelSummary {
  id:string
  name:string
  bytes:number
  source:'modelscope-cn'
  repository:string
  revision:string
  license:'apache-2.0'
  trusted:boolean
  qualified:boolean
  qualification:RetrievalQualification|null
  lastSourceCheck:number
}
export interface RetrievalTransferSummary {
  id:string
  state:'running'|'paused'|'interrupted'|'failed'|'complete'|'abandoned'
  completedBytes:number
  totalBytes:number
  error:string|null
  modelId:string|null
}
export interface RetrievalInstallReview {
  receipt:string
  name:string
  source:'modelscope-cn'
  repository:string
  revision:string
  license:'apache-2.0'
  bytes:number
  freeDiskBytes:number
  reserveRamBytes:number
}
export interface RetrievalWorkspaceStatus {
  models:RetrievalModelSummary[]
  tasks:RetrievalTransferSummary[]
  runtime:{state:'unconfigured'|'inactive'|'checking'|'loading'|'ready'|'stopping'|'unknown'|'failed';
    modelId:string|null;spaceId:string|null;error:string|null;peakRamBytes:number|null;loadMs:number|null;pythonSelected:boolean}
}
export interface RetrievalSpaceReview {
  spaceId:string
  fingerprint:string
  imageRecipe:string
  textRecipe:string
  dimension:number
  runnerAvailable:boolean
  qualityReady:boolean
  stored:number
  indexed:number
  missing:number
  estimatedPeakBytes:number
  readyToSwitch:boolean
  reviewId:string
}

export interface RetrievalCoverage {
  spaces?:RetrievalSpaceReview[]
  verifyingSwitch?:boolean
  servingGeneration?:number
  state:'unprepared'|'ready'|'partial'|'building'|'recovering'
  spaceId:string|null
  selectedSpaceId:string|null
  indexed:number
  total:number
  indexGeneration:string
  error:string|null
  jobs:Array<{id:string;spaceId:string;state:'running'|'paused'|'interrupted'|'failed'|'complete';total:number;completed:number;skipped?:number;failed:number;error:string|null;failures?:Array<{id:string;code:string}>}>
}
export function canSearchByImage(coverage:RetrievalCoverage|null|undefined):boolean {
  const serving=coverage?.spaces?.find(entry=>entry.spaceId===coverage.spaceId)
  return Boolean(coverage?.spaceId&&coverage.indexed>0&&coverage.state!=='unprepared'&&
    (coverage.spaces?serving?.runnerAvailable:coverage.selectedSpaceId))
}
export interface RetrievalScope {libraryIdentity:string;generation:string}
export interface QueryFileReview {grant:string;name:string;bytes:number;expiresAt:number;inputSha256:string}
export interface RetrievalGenerationRequest extends RetrievalScope {selection:'whole-library'|'selected';assetIds?:readonly string[];targetSpaceId?:string;reviewId?:string}
export interface AssetSemanticSearchRequest extends AssetSearchRequest {
  mode:'semantic'|'hybrid'|'image'
  queryId?:string
  imageAssetId?:string
  imageRevision?:string
  externalGrant?:string
  /** For an agent that judges relevance itself: keeps the closest pictures even when none is a clear match. */
  nearest?:boolean
  /** Waits for a sleeping model instead of answering by words first. */
  patient?:boolean
}
export const SIMILARITY_LIMIT = 80
export interface SimilarityReviewRequest {
  search: AssetSemanticSearchRequest
  pageId: string
  requestId: string
}
export interface SimilarityReview {
  spaceId: string
  related: number
  group: number
  compared: number
  recommendations: Array<{id:string;relatedId:string;similarity:number}>
  groups: string[][]
}
export function parseSimilarityReview(input:unknown):SimilarityReviewRequest {
  const v=input as SimilarityReviewRequest
  const id=(x:unknown)=>typeof x==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
  if(!v || typeof v!=='object' || Array.isArray(v) || Object.keys(v).sort().join(',')!=='pageId,requestId,search' ||
    !id(v.pageId) || !id(v.requestId) || parseAssetSemanticSearch(v.search).cursor)throw Error('RETRIEVAL_REVIEW_INVALID')
  return v
}
export interface AssetSemanticSearchPage extends AssetSearchPage {
  similarityPageId?:string
  mode:'semantic'|'hybrid'|'image'|'lexical-only'
  coverage:RetrievalCoverage
  notice:string|null
  /** The model was still starting. Asking again after this long is expected to include pictures. */
  retryAfterMs?:number
}
const validId=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:~-]{0,255}$/.test(value)
export function parseRetrievalGeneration(value:unknown):RetrievalGenerationRequest {
  const v=value as RetrievalGenerationRequest
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!['libraryIdentity','generation','selection','assetIds','targetSpaceId','reviewId'].includes(k))||
    v.reviewId!==undefined&&(!v.targetSpaceId||typeof v.reviewId!=='string'||!/^[a-f0-9]{64}$/.test(v.reviewId))||
    v.targetSpaceId!==undefined&&(typeof v.targetSpaceId!=='string'||!/^[a-f0-9]{64}$/.test(v.targetSpaceId))||
    !validId(v.libraryIdentity)||!validId(v.generation)||!['whole-library','selected'].includes(v.selection)||
    v.selection==='whole-library'&&v.assetIds!==undefined||v.selection==='selected'&&(!Array.isArray(v.assetIds)||v.assetIds.length<1||v.assetIds.length>5000||v.assetIds.some(id=>!validId(id))))throw Error('RETRIEVAL_SELECTION_INVALID')
  return v
}
export function parseAssetSemanticSearch(value:unknown):AssetSemanticSearchRequest {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('RETRIEVAL_QUERY_INVALID')
  const {mode,queryId,imageAssetId,imageRevision,externalGrant,nearest,patient,...lexical}=value as AssetSemanticSearchRequest
  validateAssetSearchRequest(lexical)
  if([nearest,patient].some(flag=>flag!==undefined&&typeof flag!=='boolean')||lexical.sort && lexical.sort!=='relevance'||!['semantic','hybrid','image'].includes(mode)||queryId!==undefined&&!validId(queryId)||imageAssetId!==undefined&&!validId(imageAssetId)||
    imageRevision!==undefined&&(!imageAssetId||typeof imageRevision!=='string'||!imageRevision.trim()||imageRevision.length>256||/[\\/\0\r\n]/u.test(imageRevision))||
    externalGrant!==undefined&&(typeof externalGrant!=='string'||!/^query-file:[a-f0-9-]{36}$/.test(externalGrant))||
    mode==='image'&&Boolean(imageAssetId)===Boolean(externalGrant)||mode!=='image'&&(imageAssetId!==undefined||externalGrant!==undefined||!lexical.query.trim()))throw Error('RETRIEVAL_QUERY_INVALID')
  return value as AssetSemanticSearchRequest
}
export type RetrievalModelAction=
  |{kind:'review-install'|'select-runtime'|'release-idle'|'cancel-validation'}
  |{kind:'confirm-install';receipt:string}
  |{kind:'pause'|'resume'|'abandon';taskId:string}
  |{kind:'verify-use'|'revoke'|'restore';modelId:string}
export function parseRetrievalModelAction(value:unknown):RetrievalModelAction {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('RETRIEVAL_ACTION_INVALID')
  const v=value as Record<string,unknown>,keys=Object.keys(v).sort().join(',')
  if(['review-install','select-runtime','release-idle','cancel-validation'].includes(String(v.kind))&&keys==='kind')return v as RetrievalModelAction
  if(v.kind==='confirm-install'&&keys==='kind,receipt'&&typeof v.receipt==='string'&&/^retrieval-review:[a-f0-9-]{36}$/.test(v.receipt))return v as RetrievalModelAction
  if(['pause','resume','abandon'].includes(String(v.kind))&&keys==='kind,taskId'&&typeof v.taskId==='string'&&/^retrieval-transfer:[a-f0-9-]{36}$/.test(v.taskId))return v as RetrievalModelAction
  if(['verify-use','revoke','restore'].includes(String(v.kind))&&keys==='kind,modelId'&&typeof v.modelId==='string'&&/^retrieval-model:[a-f0-9-]{36}$/.test(v.modelId))return v as RetrievalModelAction
  throw Error('RETRIEVAL_ACTION_INVALID')
}
