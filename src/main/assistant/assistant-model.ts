import {
  assistantLimit,
  assistantQuants,
  assistantRepository,
  type AssistantCapability,
  type AssistantQuant,
  type AssistantEngine,
} from '../../shared/contracts/assistant.contract'
import type { ModelResourceCost } from '../../shared/contracts/local-ai-resources.contract'

export interface AssistantRequest {
  question: string
  images: readonly Uint8Array[]
}
export interface AssistantExecution {
  signal: AbortSignal
  delta: (text: string) => Promise<void>
  loaded: () => void
  closed: () => void
}
export interface AssistantRuntime {
  readonly engine: AssistantEngine
  readonly quant: AssistantQuant
  readonly repository: typeof assistantRepository
  readonly fingerprint: string
  readonly maxImages: number
  readonly tools: boolean
  readonly controlled: boolean
  readonly cost: ModelResourceCost
  run(input: AssistantRequest, execution: AssistantExecution): Promise<readonly unknown[]>
}
export function platformEngine(platform: NodeJS.Platform): AssistantEngine | null {
  return platform === 'darwin' ? 'Splash' : platform === 'win32' ? 'Strata' : null
}
export function assistantIdentity(runtime?: AssistantRuntime) {
  if (!runtime) return
  const { engine, repository, quant, fingerprint, maxImages, tools, controlled, cost } = runtime
  return JSON.stringify([engine, repository, quant, fingerprint, maxImages, tools, controlled, cost])
}
export function capability(platform: NodeJS.Platform, runtime?: AssistantRuntime): AssistantCapability {
  const engine = platformEngine(platform)
  if (
    engine &&
    runtime &&
    runtime.engine === engine &&
    runtime.repository === assistantRepository &&
    assistantQuants.includes(runtime.quant) &&
    /^[0-9a-f]{64}$/.test(runtime.fingerprint) &&
    Number.isSafeInteger(runtime.maxImages) &&
    runtime.maxImages >= 1 &&
    runtime.maxImages <= assistantLimit
  ) {
    return {
      engine,
      quant: runtime.quant,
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
      ? engine + ' 未就绪。本机尚无通过读图验证的 Unsloth UD 权重、PLE 表和视觉组件组合。'
      : '当前系统尚无通过验证的本机助手。',
  }
}
