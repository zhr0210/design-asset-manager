import { isBrowserContext, type MainInvokeContext } from '../local-host/client-context'
import type { MainIpcHandleRegistrar } from './ipc-registrar'
import type { AssetExport } from '../asset-export/asset-export'

/** Native windows save, drag and copy; a browser client only receives a download link. */
export const ASSET_EXPORT_DESKTOP = ['save', 'drag', 'copy', 'reveal'] as const

export function registerAssetExportIpc(deps: { exports: AssetExport; owner(event: MainInvokeContext): string; handle: MainIpcHandleRegistrar }) {
  for (const action of [...ASSET_EXPORT_DESKTOP, 'download', 'cancel'] as const)
    deps.handle('asset-export:' + action, async (event, input) => {
      try {
        const owner = deps.owner(event)
        if (isBrowserContext(event) && (ASSET_EXPORT_DESKTOP as readonly string[]).includes(action)) throw Error('请在桌面版使用这项操作。')
        return { ok: true, value: await deps.exports[action](owner, input) ?? null }
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        return { ok: false, error: /[\u4e00-\u9fa5]/.test(message) && !/[\n\\]/.test(message) ? message : '导出没有完成，请检查目标文件夹后重试。' }
      }
    })
}
