import { workspaceOwner } from '../local-host/client-context'
import { CHANNEL_VISUAL_AI_PREPARE, CHANNEL_VISUAL_AI_RUN, CHANNEL_VISUAL_AI_INSPECT, CHANNEL_VISUAL_AI_CANCEL, CHANNEL_VISUAL_AI_RESULTS, CHANNEL_VISUAL_AI_BACKENDS, CHANNEL_VISUAL_AI_CONFIRM_TAG } from '../../shared/contracts/visual-ai.contract'
import type { createVisualAiController } from '../visual-ai/visual-ai-controller'
import type { MainIpcHandleRegistrar } from './ipc-registrar'
import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'

export function registerVisualAiIpc(deps: { controller?: ReturnType<typeof createVisualAiController>; isMain(event: IpcMainInvokeEvent): boolean; handle: MainIpcHandleRegistrar }) {
  const handle = (channel: string, operation: (owner: string, input: any) => unknown) => deps.handle(channel, async (event, input) => {
    try {
      if (!deps.controller) throw new Error('AI 功能当前不可用。')
      if (!deps.isMain(event)) throw new Error('当前窗口没有分析权限。')
      const value = await operation(workspaceOwner(event), input)
      return { ok: true, value }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      const messages: Record<string, string> = {
        AI_LOCATION_UNCONFIRMED: '无法确认处理位置。请在模型服务配置中核对本机处理或外部转发，本次未发送素材。',
        VISUAL_CODEC_UNQUALIFIED: '当前平台或图像组件尚未通过视觉预处理资格验证。请等待对应平台支持；本次未发送素材，OCR 与模型探测仍按各自资格检查。',
        VISUAL_CODEC_ESTIMATE_EXCEEDED: '图像处理的资源证据不安全，已暂停共享资源申请。请退出并检查环境后重试。',
        VISUAL_ADMISSION_SUSPENDED: '共享资源申请已暂停，请先完成资料库切换或检查资源安全状态。'
      }
      return { ok: false, error: messages[code] ?? (error instanceof Error && !/\n|https?:|data:|[/\\]/.test(code) ? code : 'AI 操作未完成，请重新检查配置与素材。') }
    }
  })
  handle(CHANNEL_VISUAL_AI_BACKENDS, () => deps.controller!.backends())
  handle(CHANNEL_VISUAL_AI_PREPARE, (owner, input) => deps.controller!.prepare(owner, input))
  handle('visual-ai:discard-review',(owner,receipt)=>deps.controller!.discardReview(owner,receipt))
  handle(CHANNEL_VISUAL_AI_RUN, (owner, receipt) => deps.controller!.run(owner, receipt))
  handle(CHANNEL_VISUAL_AI_INSPECT, (owner, id) => deps.controller!.inspect(owner, id))
  handle(CHANNEL_VISUAL_AI_CANCEL, (owner, id) => deps.controller!.cancel(owner, id))
  handle(CHANNEL_VISUAL_AI_RESULTS, (_owner, input) => deps.controller!.results(input))
  handle(CHANNEL_VISUAL_AI_CONFIRM_TAG, (_owner, input) => deps.controller!.confirmTag(input))
}
