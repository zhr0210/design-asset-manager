/** The owner's own machine that runs models for this app. One address and one key serve every role. */
export const INFERENCE_HOST_ID = 'dam-inference-host'
export const INFERENCE_HOST_CHANGED = 'inference-host:changed'
export const hostRoles = ['analysis', 'assistant', 'embeddings'] as const
export type HostRole = (typeof hostRoles)[number]

export interface HostModel {
  role: HostRole
  name: string
  fingerprint: string
  maxImages: number
}
export type HostModelState = 'idle' | 'loading' | 'ready' | 'stopping' | 'failed'
export interface InferenceHostStatus {
  configured: boolean
  address: string | null
  state: 'unconfigured' | 'checking' | 'online' | 'offline' | 'rejected' | 'changed'
  models: Array<HostModel & { state: HostModelState | null; matches: boolean }>
  checkedAt: number | null
}
export interface InferenceHostReview {
  receipt: string
  address: string
  models: HostModel[]
  notice: string
  expiresAt: number
}
export interface InferenceHostApi {
  read(): Promise<InferenceHostStatus>
  review(input: { address: string; key: string }): Promise<InferenceHostReview>
  confirm(receipt: string): Promise<InferenceHostStatus>
  refresh(): Promise<InferenceHostStatus>
  disconnect(): Promise<InferenceHostStatus>
}

/** Where work runs, in the words shown to the owner. The service may be on this computer or on another one of theirs. */
export function processingPlace(location: 'local' | 'external', backendId: string | undefined) {
  return location === 'local' ? '本机' : backendId === INFERENCE_HOST_ID ? '自己的推理服务' : '外部服务'
}

export const hostErrors: Record<string, string> = {
  HOST_ADDRESS_INVALID: '地址无效。请填写主机的地址和端口，例如 192.168.64.1:18080。',
  HOST_ADDRESS_PUBLIC: '这个地址不在你的私有网络内。公网地址或域名必须使用 https。',
  HOST_KEY_REQUIRED: '请填写访问密钥。',
  HOST_KEY_REJECTED: '主机拒绝了这把密钥，请检查后重试。',
  HOST_UNREACHABLE: '连不上这台主机。请确认推理服务已启动，并且两台设备在同一网络。',
  HOST_LOCAL_NETWORK: '连不上这台主机，可能是 macOS 还没有允许 DAM 使用本地网络。请在系统弹窗里选“允许”，或到“系统设置 → 隐私与安全性 → 本地网络”打开 DAM，再重试。如果已经允许，请确认主机已开机并且在同一网络。',
  HOST_UNSUPPORTED: '请检查主机地址、服务版本和模型是否正确。',
  HOST_REVIEW_EXPIRED: '连接已超时，请重试。',
  HOST_NOT_CONFIGURED: '尚未连接推理主机。',
}
export function hostErrorMessage(error: unknown) {
  const text = error instanceof Error ? error.message : ''
  const code = Object.keys(hostErrors).find(c => text.includes(c))
  return code ? hostErrors[code] : '推理主机暂时不可用，请稍后重试。'
}

export type ReviewDestination = 'local' | 'own-host' | 'external'
export function canStartOnClick(review: {destination: ReviewDestination; requiresUpgrade: boolean}) {
  return review.requiresUpgrade === false && (review.destination === 'local' || review.destination === 'own-host')
}
