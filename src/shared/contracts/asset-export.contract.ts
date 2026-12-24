import { workId, workRecord, validateWorkScope, type WorkScope } from './work-set.contract'

export type ExportFormat = 'original' | 'png' | 'jpeg' | 'webp'
export const EXPORT_LIMIT = 500
/** A browser receives one response, so its archive stays within memory the Host can hold. */
export const EXPORT_DOWNLOAD_LIMIT = 64
export const EXPORT_PROGRESS = 'asset-export:progress'

export type ExportRequest = WorkScope & {
  assetIds: string[]
  format: ExportFormat
  /** Longest edge in pixels. Pictures are never enlarged; vectors are drawn at this size. */
  maxEdge?: number
}

export interface ExportFailure { title: string; reason: string }
export interface ExportResult {
  saved: number
  total: number
  failed: ExportFailure[]
  cancelled?: boolean
  /** Folder or file name the user chose, for the confirmation line. */
  place?: string
  /** Lets the owner reveal this export in Finder or Explorer. */
  receipt?: string
}
export interface ExportDownload { reference: string; fileName: string; failed: ExportFailure[] }

export interface AssetExportApi {
  save(request: ExportRequest): Promise<ExportAnswer<ExportResult>>
  download(request: ExportRequest): Promise<ExportAnswer<ExportDownload>>
  drag(request: ExportRequest): Promise<ExportAnswer<{ count: number; failed: ExportFailure[] }>>
  copy(request: ExportRequest): Promise<ExportAnswer<{ width: number; height: number }>>
  reveal(receipt: string): Promise<ExportAnswer<null>>
  cancel(): Promise<ExportAnswer<null>>
  onProgress(listener: (value: { done: number; total: number }) => void): () => void
}
export type ExportAnswer<T> = { ok: true; value: T } | { ok: false; error: string }

export function parseExportRequest(value: unknown): ExportRequest {
  const r = workRecord(value, ['libraryIdentity', 'generation', 'assetIds', 'format', 'maxEdge'])
  const scope = validateWorkScope({ libraryIdentity: r.libraryIdentity, generation: r.generation })
  if (!Array.isArray(r.assetIds) || !r.assetIds.length) throw Error('请先选择要导出的素材。')
  if (r.assetIds.length > EXPORT_LIMIT) throw Error(`一次最多导出 ${EXPORT_LIMIT} 份素材，请分批导出。`)
  const assetIds = [...new Set(r.assetIds.map(workId))]
  if (!['original', 'png', 'jpeg', 'webp'].includes(r.format as string)) throw Error('导出格式无效。')
  if (r.maxEdge !== undefined && (!Number.isInteger(r.maxEdge) || Number(r.maxEdge) < 64 || Number(r.maxEdge) > 8192)) throw Error('导出尺寸无效。')
  return { ...scope, assetIds, format: r.format as ExportFormat, ...(r.maxEdge !== undefined && r.format !== 'original' ? { maxEdge: Number(r.maxEdge) } : {}) }
}
