export interface TraceOptions {
  colors: number
  detail: 'pixel' | 'balanced' | 'smooth'
  denoise: boolean
}

export function validateTraceOptions(raw: unknown): TraceOptions {
  const options = raw as TraceOptions
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(key => !['colors', 'detail', 'denoise'].includes(key)) ||
      !Number.isInteger(options.colors) || options.colors < 2 || options.colors > 16 ||
      !['pixel', 'balanced', 'smooth'].includes(options.detail) || typeof options.denoise !== 'boolean') {
    throw Error('请检查描摹参数。')
  }
  return { colors: options.colors, detail: options.detail, denoise: options.denoise }
}

export interface VectorRequest {
  libraryIdentity: string
  generation: string
  assetId: string
  sourceRevision: string
  requestId: string
  source: 'preview' | 'original'
  options: TraceOptions
}

export interface VectorReview {
  schemaVersion:number
  receipt: string
  source: VectorRequest['source']
  sourceWidth: number
  sourceHeight: number
  width: number
  height: number
  paths: number
  nodes: number
  bytes: number
  digest: string
  before: Uint8Array
  after: Uint8Array
  fileName: string
  expiresAt: string
}

export type VectorExport =
  | {kind:'download'; fileName:string; bytes:Uint8Array}
  | {kind:'cancelled'}
  | {kind:'saved'; fileName:string; cleanupPending?:true}

export type VectorReply<T> = {ok:true; value:T} | {ok:false; error:string}

export interface VectorApi {
  prepare(request: VectorRequest): Promise<VectorReply<VectorReview>>
  export(receipt: string): Promise<VectorReply<VectorExport>>
  save(input:{receipt:string;allowUpgrade:boolean}):Promise<VectorReply<VectorSaved>>
  status(input:{receipt:string}):Promise<VectorReply<VectorSaved>>
  stored(input:StoredVectorScope):Promise<VectorReply<StoredVectorDetails>>
  exportStored(input:StoredVectorScope & {digest:string}):Promise<VectorReply<VectorExport>>
  cancel(requestId: string): Promise<VectorReply<void>>
}

export function validateVectorRequest(input: VectorRequest): VectorRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key=>!['libraryIdentity','generation','assetId','sourceRevision','requestId','source','options'].includes(key)) ||
      ![input.libraryIdentity,input.generation,input.assetId,input.sourceRevision,input.requestId].every(value=>
        typeof value === 'string' && value.length>0 && value.length<=512) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId) ||
      (input.source !== 'preview' && input.source !== 'original')) throw Error('请重新选择当前素材和描摹来源。')
  return {...input,options:validateTraceOptions(input.options)}
}

export type VectorSaved = {outcome:'saved';assetId:string} | {outcome:'pending'|'absent'}
export type StoredVectorDetails = {fileName:string;info:VectorProvenance;bytes:number}
export type VectorLibraryScope = Pick<VectorRequest,'libraryIdentity'|'generation'>
export interface StoredVectorScope extends VectorLibraryScope {
  assetId:string
  revision:string
}
export interface VectorProvenance {
  kind:'vector-trace'
  version:1
  sourceAssetId:string
  sourceRevision:string
  sourceTitle:string
  previewDigest:string
  source:VectorRequest['source']
  sourceHash:string
  previewGeneration:string
  options:TraceOptions
  digest:string
}

export interface VectorLibraryStatus {
  sessionToken:string
  schemaVersion:number
  outcome:'absent'|'pending'|'saved'
  assetId?:string
  digest?:string
}

// Only Main constructs the intake from a reviewed, window-bound plan.
export interface VectorIntake extends VectorRequest {
  sessionToken:string
  expectedSchemaVersion:number
  allowUpgrade:boolean
  previewGeneration:string
  sourceHash:string
  sourceIdentity?:string
  document:string
  fileName:string
}
