import { PiProcessUnconfirmedError } from '../ai-gateway/pi-runtime-host'
import { parseAssistantTool, type AssistantTool } from '../../shared/contracts/assistant.contract'
import type { VisualAdmission } from '../visual-ai/visual-admission'
import {
  boundPreview,
  checkImages,
  type BoundLibrary,
  type AssistantLibrary,
  type BoundImage,
} from './assistant-attachments'
import type { AssistantRuntime, PastTurn } from './assistant-model'

interface Execution {
  timing?: { timeoutMs: number; closeMs: number }
  host: AssistantLibrary
  admission: VisualAdmission
  runtime: AssistantRuntime
  binding: BoundLibrary
  images: BoundImage[]
  question: string
  history: readonly PastTurn[]
  library?: (name: string, args: Record<string, unknown>) => Promise<string>
  known?: (ref: string) => boolean
  signal: AbortSignal
  valid(): boolean
  changed(text: string, loading: boolean): void
}
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}
export async function executeAssistant(input: Execution) {
  const { host, admission, runtime, binding, images, question, signal } = input
  function live() {
    signal.throwIfAborted()
    if (!input.valid()) throw Error('ASSISTANT_REVOKED')
  }
  async function verify() {
    live()
    await checkImages(host, binding, images)
    live()
  }
  await verify()
  const material = admission.open('assistant', binding)
  const cancel = () => material.dispose()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    for (const image of images) {
      live()
      await material.prepare(image.attachment.assetId, () => boundPreview(host, binding, image))
    }
    await verify()
    material.consume()
    return await material.withImages(
      images.map(t => t.attachment.assetId),
      signal,
      async (bytes, stop) => {
        await verify()
        stop.throwIfAborted()
        const permit = runtime.cost
          ? admission.reserveModel('assistant', runtime.cost, stop)
          : { release() {}, setPhase() {}, markUnconfirmed() {} }
        let closed = false,
          loaded = false,
          text = ''
        let released!: () => void
        const release = new Promise<void>(resolve => {
          released = resolve
        })
        const finish = () => {
          if (!closed) {
            closed = true
            permit.release()
            released()
          }
        }
        const deadline = new AbortController()
        const runtimeSignal = AbortSignal.any([stop, deadline.signal])
        const timeout = setTimeout(() => deadline.abort(), input.timing?.timeoutMs ?? 300000)
        let grace: ReturnType<typeof setTimeout> | undefined
        let expired!: () => void
        const interrupted = new Promise<never>((_, reject) => {
          expired = () => reject(Error('ASSISTANT_TIMEOUT'))
        })
        const interrupt = () => {
          grace = setTimeout(expired, input.timing?.closeMs ?? 2250)
        }
        runtimeSignal.addEventListener('abort', interrupt, { once: true })
        try {
          input.changed('', true)
          runtimeSignal.throwIfAborted()
          const tools = await Promise.race([
            interrupted,
            runtime.run(
              { question, images: bytes, ...(input.history.length ? { history: input.history } : {}) },
              {
                ...(input.library ? {
                  async library(name: string, args: Record<string, unknown>) {
                    runtimeSignal.throwIfAborted()
                    live()
                    // Stopping must not wait for a lookup that is itself waiting for a model.
                    const answer = await untilAborted(input.library!(name, args), runtimeSignal)
                    runtimeSignal.throwIfAborted()
                    live()
                    return answer
                  },
                } : {}),
                ...(input.known ? { known: input.known } : {}),
                async retract() {
                  runtimeSignal.throwIfAborted()
                  live()
                  text = ''
                  input.changed(text, false)
                },
                signal: runtimeSignal,
                closed: finish,
                loaded() {
                  runtimeSignal.throwIfAborted()
                  live()
                  if (closed || loaded) throw Error('ASSISTANT_INVALID_OUTPUT')
                  loaded = true
                  permit.setPhase('executing')
                },
                async delta(content) {
                  if (
                    closed ||
                    !loaded ||
                    typeof content !== 'string' ||
                    !content ||
                    content.includes('\0') ||
                    text.length + content.length > 32000
                  )
                    throw Error('ASSISTANT_INVALID_OUTPUT')
                  await verify()
                  runtimeSignal.throwIfAborted()
                  if (closed) throw Error('ASSISTANT_INVALID_OUTPUT')
                  text += content
                  input.changed(text, false)
                },
              },
            ),
          ])
          runtimeSignal.throwIfAborted()
          await verify()
          if (!loaded || !text.trim() || !Array.isArray(tools) || tools.length > 16)
            throw Error('ASSISTANT_INVALID_OUTPUT')
          const actions: AssistantTool[] = runtime.tools ? tools.map(t => parseAssistantTool(t, images.length)) : []
          return actions
        } catch (error) {
          if (deadline.signal.aborted) throw Error('ASSISTANT_TIMEOUT')
          throw error
        } finally {
          clearTimeout(timeout)
          clearTimeout(grace)
          runtimeSignal.removeEventListener('abort', interrupt)
          if (!closed) {
            permit.markUnconfirmed()
            deadline.abort()
            throw new PiProcessUnconfirmedError(release)
          }
        }
      },
      runtime.cost === null,
    )
  } finally {
    signal.removeEventListener('abort', cancel)
    material.dispose()
  }
}
