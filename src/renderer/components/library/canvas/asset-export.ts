import type { AssetExportApi, ExportAnswer, ExportFormat, ExportRequest } from '../../../../shared/contracts/asset-export.contract'
import type { WorkScope } from '../../../../shared/contracts/work-set.contract'
import { requireWorkspaceClient } from '../../../workspace-client'

/** The desktop preload provides its client; a browser page builds one for itself. */
export const onDesktop = () => typeof window !== 'undefined' && Boolean((window as Window & { damClient?: unknown }).damClient)

export const exportApi = (): AssetExportApi => requireWorkspaceClient().assetExport

export function valueOf<T>(answer: ExportAnswer<T>): T {
  if (!answer?.ok) throw Error(answer?.error || '导出没有完成，请重试。')
  return answer.value
}

/** Calls `tell` only when files were left out, because it often shares its place with messages of other actions. */
export async function dragOut(scope: WorkScope, assetIds: string[], tell: (message: string) => void) {
  try {
    const { count, failed } = valueOf(await exportApi().drag({ ...scope, assetIds, format: 'original' }))
    if (!failed.length) return
    const named = failed.slice(0, 3).map(item => `${item.title}（${item.reason.replace(/。$/, '')}）`).join('、')
    tell(`只拖出了 ${count} 份，${failed.length} 份没有拖出：${named}${failed.length > 3 ? ' 等' : ''}。`)
  } catch (error) { tell(error instanceof Error ? error.message : '没有拖出文件，请重试。') }
}

export async function startDownload(request: ExportRequest) {
  const { reference, fileName, failed } = valueOf(await exportApi().download(request))
  if (!/^\/media\/export\/[a-f0-9-]{36}$/.test(reference)) throw Error('下载地址无效，请重试。')
  const link = document.createElement('a')
  link.href = reference
  link.download = fileName
  link.click()
  return { fileName, failed }
}

const KEY = 'dam.export'
export interface ExportChoice { format: ExportFormat; maxEdge?: number }
export function readChoice(): ExportChoice {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '')
    if (['original', 'png', 'jpeg', 'webp'].includes(value?.format)) return { format: value.format, ...(Number.isInteger(value.maxEdge) ? { maxEdge: value.maxEdge } : {}) }
  } catch { /* First use. */ }
  return { format: 'original' }
}
export const rememberChoice = (choice: ExportChoice) => { try { localStorage.setItem(KEY, JSON.stringify(choice)) } catch { /* A private window forgets. */ } }
