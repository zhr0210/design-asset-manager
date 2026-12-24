import { splashIdentity } from '../../shared/contracts/assistant.contract'
import type { HostRole } from '../../shared/contracts/inference-host.contract'
import type { InferenceHost } from '../inference-host/inference-host'
import type { AssistantRuntime } from './assistant-model'
import { collectChat } from './splash-protocol'
import { untilAborted } from './assistant-execution'
import { converse, warmUp } from './conversation'

/** `local/Qwen4-35B-A3B-UD-Q4_K_XL` names a model folder and its quantisation. */
function modelIdentity(name: string) {
  const parts = /^(.+?)-((?:UD-)?I?Q\d\w*)$/.exec(name)
  const [repository, quant] = parts ? [parts[1], parts[2]] : [name, 'default']
  return splashIdentity(repository, quant) ? { repository, quant } : null
}

/** Returns the same object while the confirmed model is unchanged, because a session is bound to it. */
export function createHostAssistant(host: Pick<InferenceHost, 'call' | 'calling' | 'model' | 'status'>) {
  const waking = new Map<HostRole, Promise<void>>()
  /**
   * Starts a sleeping model. The connection accepts four calls at once, so one that runs or is already being called
   * gets nothing optional. A failure is left for the question itself to meet and explain.
   */
  const wake = (role: HostRole, path: string, body: object) => {
    if (host.calling(role) || !host.status().models.some(model => model.role === role && model.state !== 'ready')) return
    waking.set(role, host.call(role, path, body, AbortSignal.timeout(180000), async response => { await response.arrayBuffer() })
      .catch(() => {}).finally(() => { waking.delete(role) }))
  }
  /** Lookups need the second model. */
  const wakeSearch = () => wake('embeddings', '/v1/embeddings', { input: [{ type: 'query', value: '素材' }] })
  let known: { key: string; runtime: AssistantRuntime | undefined } | undefined
  return (): AssistantRuntime | undefined => {
    const model = host.model('assistant')
    const key = JSON.stringify(model)
    if (known?.key === key) return known.runtime
    const identity = model && modelIdentity(model.name)
    const runtime: AssistantRuntime | undefined = model && identity ? {
      engine: 'Host', ...identity, fingerprint: model.fingerprint, localVision: true, controlled: false,
      maxImages: model.maxImages, tools: true, cost: null,
      prepare() {
        // Starting the search model may push an assistant that runs unused out of a small host's memory.
        if (host.status().models.some(entry => entry.role === 'assistant' && entry.state === 'ready')) return
        wake('assistant', '/v1/chat/completions', warmUp)
        wakeSearch()
      },
      async run(input, exec) {
        try {
          // Queued behind the warm-up, a stopped question could not end before the model has loaded.
          await untilAborted(waking.get('assistant') ?? Promise.resolve(), exec.signal)
          let loaded = false
          return await converse(model.name, input, exec, true, (body, allowed) => {
            const answer = host.call('assistant', '/v1/chat/completions', body, exec.signal, async response => {
              if (!response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type') ?? '')) throw Error('HOST_REQUEST_FAILED')
              if (!loaded) exec.loaded()
              loaded = true
              return collectChat(response.body, model.name, performance.now(), exec.signal, exec.delta, allowed)
            })
            if (exec.library && !loaded) wakeSearch()
            return answer
          })
        } finally {
          exec.closed()
        }
      },
    } : undefined
    known = { key, runtime }
    return runtime
  }
}
