import { assistantBundle, assistantCatalog, type AssistantDevice } from './assistant-catalog'
import { verifyLocalSet } from './assistant-files'
import { platformEngine, type AssistantRuntime } from './assistant-model'
import { parseAssistantCheck, type AssistantCheckResult } from '../../shared/contracts/assistant-models.contract'

export function createAssistantModels(options: { device(): AssistantDevice; select(): Promise<string | null> }) {
  let pending: { owner: string; id: string; stop: AbortController; done: Promise<AssistantCheckResult> } | undefined
  let suspended = false

  async function check(owner: string, input: unknown): Promise<AssistantCheckResult> {
    const request = parseAssistantCheck(input)
    if (request.kind === 'cancel') {
      if (!pending || pending.id !== request.requestId || pending.owner !== owner) throw Error('这次核对已结束。')
      pending.stop.abort()
      return { state: 'cancelled' }
    }
    if (suspended || pending) throw Error('正在核对其他文件或切换资料库，请稍后再试。')
    const engine = platformEngine(options.device().platform)
    if (!engine) throw Error('当前设备暂不支持本机助手。')
    const bundle = assistantBundle(engine, request.quant)
    const stop = new AbortController()
    const done = (async (): Promise<AssistantCheckResult> => {
      try {
        const root = await options.select()
        if (!root || stop.signal.aborted) return { state: 'cancelled' }
        const files = await verifyLocalSet(root, bundle.files, stop.signal)
        return { state: 'finished', fingerprint: bundle.fingerprint, files }
      } catch {
        if (stop.signal.aborted) return { state: 'cancelled' }
        throw Error('无法核对所选文件夹，请确认位置和读取权限。')
      }
    })()
    pending = { owner, id: request.requestId, stop, done }
    try {
      return await done
    } finally {
      if (pending?.stop === stop) pending = undefined
    }
  }
  return {
    check,
    catalog: () => assistantCatalog(options.device()),
    // A component digest is not image qualification. This build has no qualified device/runner pair.
    runtime: (): AssistantRuntime | undefined => undefined,
    release(owner: string) {
      if (pending?.owner === owner) pending.stop.abort()
    },
    async suspendAndDrain() {
      suspended = true
      pending?.stop.abort()
      await pending?.done.catch(() => {})
    },
    resume() {
      suspended = false
    },
  }
}
