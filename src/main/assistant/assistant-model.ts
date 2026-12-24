import {
  assistantLimit,
  assistantQuants,
  assistantRepository,
  type AssistantCapability,
  splashIdentity,
  type AssistantQuant,
  type AssistantEngine,
} from '../../shared/contracts/assistant.contract'
import type { ModelResourceCost } from '../../shared/contracts/local-ai-resources.contract'

export interface AssistantRequest {
  question: string
  images: readonly Uint8Array[]
  /** Earlier turns of this conversation, oldest first. */
  history?: readonly PastTurn[]
}
export interface LibraryLookup { name: string; args: Record<string, unknown> }
export interface PastTurn {
  question: string
  answer: string
  /** What was looked up before answering. Without this the model learns to answer without looking. */
  lookups?: readonly LibraryLookup[]
}
export interface AssistantExecution {
  signal: AbortSignal
  delta: (text: string) => Promise<void>
  loaded: () => void
  closed: () => void
  /** Runs one library lookup and returns what the model may read. */
  library?: (name: string, args: Record<string, unknown>) => Promise<string>
  /** Whether a number such as A3 belongs to an asset a lookup has returned. */
  known?: (ref: string) => boolean
  /** Takes back the text written so far. */
  retract?: () => Promise<void>
}
export interface AssistantRuntime {
  readonly engine: AssistantEngine
  readonly quant: string
  readonly repository: string
  readonly localVision?: true
  readonly fingerprint: string
  readonly maxImages: number
  readonly tools: boolean
  readonly controlled: boolean
  /** null when another machine computes, so nothing is reserved here. */
  readonly cost: ModelResourceCost | null
  /** Wakes sleeping models while a question is being written, so that its answer starts sooner. Never fails. */
  prepare?(): void
  run(input: AssistantRequest, execution: AssistantExecution): Promise<readonly unknown[]>
}
export function platformEngine(platform: NodeJS.Platform): AssistantEngine | null {
  return platform === 'darwin' ? 'Splash' : platform === 'win32' ? 'Strata' : null
}
export function assistantIdentity(runtime?: AssistantRuntime) {
  if (!runtime) return
  const { engine, repository, quant, fingerprint, maxImages, tools, controlled, cost } = runtime
  return JSON.stringify([engine, runtime.localVision, repository, quant, fingerprint, maxImages, tools, controlled, cost])
}
export function capability(platform: NodeJS.Platform, runtime?: AssistantRuntime): AssistantCapability {
  const engine = runtime?.engine === 'Host' ? runtime.engine : platformEngine(platform)
  if (
    engine &&
    runtime &&
    runtime.engine === engine &&
    (runtime.localVision
      ? engine !== 'Strata' && !runtime.controlled && splashIdentity(runtime.repository, runtime.quant)
      : runtime.repository === assistantRepository && assistantQuants.includes(runtime.quant as AssistantQuant)) &&
    /^[0-9a-f]{64}$/.test(runtime.fingerprint) &&
    Number.isSafeInteger(runtime.maxImages) &&
    runtime.maxImages >= 1 &&
    runtime.maxImages <= assistantLimit
  ) {
    return {
      engine,
      quant: runtime.quant,
      ...(runtime.localVision ? { repository: runtime.repository } : {}),
      ready: true,
      tools: runtime.tools,
      maxImages: runtime.maxImages,
      reason: '',
      controlled: runtime.controlled,
    }
  }
  return {
    engine,
    quant: null,
    ready: false,
    tools: false,
    controlled: false,
    maxImages: assistantLimit,
    reason: engine
      ? engine + ' 未就绪。本机尚无通过读图验证的模型与运行器组合。'
      : '当前系统尚无通过验证的本机助手。',
  }
}
