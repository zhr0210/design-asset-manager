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

export async function dragOut(scope: WorkScope, assetIds: string[]) {
  return valueOf(await exportApi().drag({ ...scope, assetIds, format: 'original' }))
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
