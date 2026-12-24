import { splashIdentity } from '../../shared/contracts/assistant.contract'
import type { InferenceHost } from '../inference-host/inference-host'
import type { AssistantRuntime } from './assistant-model'
import { collectChat } from './splash-protocol'
import { splashQuestion } from './splash-runtime'

/** `local/Qwen4-35B-A3B-UD-Q4_K_XL` names a model folder and its quantisation. */
function modelIdentity(name: string) {
  const parts = /^(.+?)-((?:UD-)?I?Q\d\w*)$/.exec(name)
  const [repository, quant] = parts ? [parts[1], parts[2]] : [name, 'default']
  return splashIdentity(repository, quant) ? { repository, quant } : null
}

/** Returns the same object while the confirmed model is unchanged, because a session is bound to it. */
export function createHostAssistant(host: Pick<InferenceHost, 'call' | 'model'>) {
  let known: { key: string; runtime: AssistantRuntime | undefined } | undefined
  return (): AssistantRuntime | undefined => {
    const model = host.model('assistant')
    const key = JSON.stringify(model)
    if (known?.key === key) return known.runtime
    const identity = model && modelIdentity(model.name)
    const runtime: AssistantRuntime | undefined = model && identity ? {
      engine: 'Host', ...identity, fingerprint: model.fingerprint, localVision: true, controlled: false,
      maxImages: model.maxImages, tools: true, cost: null,
      async run(input, exec) {
        try {
          return await host.call('assistant', '/v1/chat/completions', splashQuestion(model.name, input, true), exec.signal, async response => {
            if (!response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type') ?? '')) throw Error('HOST_REQUEST_FAILED')
            exec.loaded()
            return (await collectChat(response.body, model.name, performance.now(), exec.signal, exec.delta)).tools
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
