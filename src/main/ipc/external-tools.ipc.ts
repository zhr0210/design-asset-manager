import { isBrowserContext } from '../local-host/client-context'
import type { MainIpcHandleRegistrar } from './ipc-registrar'
import type { ExternalToolsService } from '../external-tools/external-tools'

export const EXTERNAL_TOOLS_ACTIONS = ['read', 'enable', 'grant', 'revoke', 'decide'] as const

/** Keys are issued and suggestions accepted only in the desktop window. */
export function registerExternalToolsIpc(deps: { service: ExternalToolsService; handle: MainIpcHandleRegistrar }) {
  for (const action of EXTERNAL_TOOLS_ACTIONS) deps.handle('external-tools:' + action, async (event, input) => {
    try {
      if (isBrowserContext(event)) throw Error('请在桌面版管理外部工具。')
      return { ok: true, value: await deps.service[action](input) }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      return { ok: false, error: /[\u4e00-\u9fa5]/.test(message) && !/[\n/\\]/.test(message) ? message : '操作没有完成，请重试。' }
    }
  })
}
