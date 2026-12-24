import { workspaceOwner } from '../local-host/client-context'
import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'
import type { MainIpcHandleRegistrar } from './ipc-registrar'
import type { createAssetCardController } from '../asset-card/asset-card-controller'
import type { createImageToolsController } from '../image-tools/image-tools-controller'

export function registerImageToolsIpc(deps: { controller?: ReturnType<typeof createImageToolsController>; card?: ReturnType<typeof createAssetCardController>; isMain(event: IpcMainInvokeEvent): boolean; handle: MainIpcHandleRegistrar }) {
  for (const action of ['prepare','export','cancel','save','status','stored','export-stored'] as const) deps.handle(`vectors:${action}`, async (event,input) => {
    const api=deps.controller?.vectors
    if (!api || !deps.isMain(event)) return {ok:false,error:'请在工作台使用 SVG 描摹。'}
    const owner=workspaceOwner(event)
    try {
      const value=action==='prepare' ? await api.prepare(owner,input)
        : action==='export' ? await api.export(owner,input)
        : action==='save' ? await api.save(owner,input)
        : action==='status' ? await api.status(owner,input)
        : action==='stored' ? await api.stored(input)
        : action==='export-stored' ? await api.exportStored(owner,input)
        : api.cancel(owner,input)
      return {ok:true,value}
    } catch (error) {
      return {ok:false,error:error instanceof Error && !/[\n/\\]|https?:|data:/.test(error.message) &&
        /[\u4e00-\u9fa5]/.test(error.message) ? error.message : '描摹操作未完成。请核对素材、目录与可用空间。'}
    }
  })
  for (const action of ['prepare', 'save', 'discard'] as const) deps.handle(`image-tools:${action}`, async (event, input) => {
    try {
      if (!deps.controller) throw new Error('图片工具当前不可用。')
      const main = deps.isMain(event)
      const card = !main && deps.card?.isTrusted(event) ? deps.card.inspect() : null
      if (!main && !card) throw new Error('当前窗口没有图片工具权限。')
      if (card && action === 'prepare' && (!input || input.assetId !== card.context.assetId || input.libraryIdentity !== card.context.libraryIdentity || input.generation !== card.context.generation)) throw new Error('卡片只能处理当前素材。')
      const owner = main ? workspaceOwner(event) : `card:${card!.token}`
      const value = action === 'prepare' ? await deps.controller.prepare(owner, input) : action === 'save' ? await deps.controller.save(owner, input) : deps.controller.discard(owner, input)
      return { ok: true, value }
    } catch (error) { return { ok: false, error: error instanceof Error && !/[\n/\\]|https?:|data:/.test(error.message) ? error.message : '图片工具操作未完成，请重试。' } }
  })
}
