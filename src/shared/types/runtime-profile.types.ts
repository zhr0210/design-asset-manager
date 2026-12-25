import type { AiRuntimeKind } from './ai-runtime.types'
import type { PlatformArch, PlatformName } from './platform.types'

export type RuntimeProfileId =
  | 'windows-cpu'
  | 'windows-nvidia-cuda'
  | 'macos-apple-silicon'
  | 'macos-intel'
  | 'external-inference-only'
  | 'unknown'

export type RuntimeCapability =
  | 'local-ai-worker'
  | 'external-inference'
  | 'ocr'
  | 'tagging'
  | 'embedding'
  | 'gpu-acceleration'
  | 'python-mps'
  | 'onnx-runtime'
  | 'llama-metal'
  | 'coreml'
  | 'cpu-only'
  | 'model-download'
  | 'runtime-package'

export type RuntimeInferenceMode = 'local-python-worker' | 'external-http' | 'disabled'
export type RuntimeOcrMode = 'local' | 'external' | 'disabled'

export interface RuntimeProfile {
  id: RuntimeProfileId
  label: string
  description: string
  platform: PlatformName | 'all'
  arch: PlatformArch | 'all'
  requirements: string[]
  capabilities: RuntimeCapability[]
  inferenceMode: RuntimeInferenceMode
  ocrMode: RuntimeOcrMode
  recommendedRuntimeKinds: AiRuntimeKind[]
  recommendedPackages: string[]
  optionalPackages: string[]
  warnings: string[]
  fallbackProfileId: RuntimeProfileId | null
  isExperimental: boolean
}
