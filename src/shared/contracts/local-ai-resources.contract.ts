export interface AiResourcePolicy {
  mode: 'quiet' | 'normal' | 'accelerated'
  reserveFraction: number
}

export function isResourcePolicy(value: unknown): value is AiResourcePolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const policy = value as Partial<AiResourcePolicy>
  return Object.keys(value).length === 2 &&
    (policy.mode === 'quiet' || policy.mode === 'normal' || policy.mode === 'accelerated') &&
    typeof policy.reserveFraction === 'number' && policy.reserveFraction >= 0.05 && policy.reserveFraction <= 0.8
}

export function sameResourcePolicy(left: AiResourcePolicy, right: AiResourcePolicy): boolean {
  return left.mode === right.mode && left.reserveFraction === right.reserveFraction
}

export interface AiDeviceResourceSample {
  id: string
  name: string
  topology: 'dedicated' | 'shared' | 'unknown'
  state: 'known' | 'stale' | 'unknown'
  totalBytes: number | null
  freeBytes: number | null
  sampledAt: number | null
  source: 'nvidia-smi' | 'macos-system' | 'unsupported'
  driver?: string
  computeCapability?: string
}
export interface ModelResourceCost { ramBytes: number; gpuBytes: Record<string, number> }
export type GgufLoadMode = 'cpu' | 'gpu' | 'hybrid'
export type ModelRecommendationPreference = 'balanced' | 'efficient' | 'quality'
export interface GgufLoadPlan {
  deviceBackend?: 'cuda' | 'metal'
  driverVersion?:string|null
  computeCapability?:string|null
  mode: GgufLoadMode
  deviceId: string | null
  deviceIndex: number | null
  gpuLayers: number
  projectorOnGpu: boolean
  context: number
  batch: number
  microBatch: number
  kvType: 'f16'
  kvOnGpu: boolean
  cost: ModelResourceCost
  components: { cpuWeights: number; gpuWeights: number; kv: number; workspace: number;
    mapping: number; transfer: number; loading: number; cache: number }
  estimateSource: string
  identity: string
}
export interface GgufModelRecommendation {
  bundleId: string
  model: string
  sourceKind: 'official' | 'community'
  recommended: boolean
  plans: Array<{ plan: GgufLoadPlan; fits: boolean; reason: string
    proof?: { modelEntryId: string; peakRamBytes: number } }>
}

export type InferenceKind = 'vision' | 'retrieval' | 'ocr'
export type ResidentPhase = 'loading' | 'executing' | 'idle' | 'releasing'
export type AdmissionWaitReason = 'exit-unconfirmed' | 'inference' | 'memory-unknown' | 'memory' | 'pressure' | 'capacity'
export interface LocalWorkStatus {
  active: InferenceKind | null
  ocrRequests: number
  queue: Array<{ kind: InferenceKind | 'local'; priority: 'foreground' | 'background'; waitMs: number; reason: AdmissionWaitReason }>
  peakWaitMs: { foreground: number; background: number }
  recentReleases: Array<{ kind: 'retrieval' | 'vision'; peakBytes: number; heldMs: number; releasedAt: number }>
}
