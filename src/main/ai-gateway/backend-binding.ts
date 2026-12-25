import {createHash} from 'node:crypto'
import type {AiBackendConfig} from '../../shared/types/ai-backend.types'
import {INFERENCE_HOST_ID} from '../../shared/contracts/inference-host.contract'
/** Legacy byte identity retained; new connections also freeze transport and credential identity.
 * An account key decides who pays and who receives the pictures. The owner's host is identified by its address and
 * model files alone, so entering its key again does not stop work already agreed to. */
export function backendExecutionBinding(b:AiBackendConfig,model:string){return createHash('sha256').update(JSON.stringify({baseUrl:b.baseUrl,type:b.type,model,vision:b.capabilities.vision,...(b.transport||b.credentialRef?{transport:b.transport??'legacy',processingLocation:b.processingLocation??null,providerKind:b.providerKind??'openai-compatible',authMode:b.authMode??'none',credentialRef:b.credentialRef??b.id,...(b.id===INFERENCE_HOST_ID?{}:{credentialRevision:b.credentialRevision??0})}:b.processingLocation?{processingLocation:b.processingLocation}:{}),...(b.reasoning!==undefined?{reasoning:b.reasoning}:{}),...(b.runtimeFingerprint?{runtimeFingerprint:b.runtimeFingerprint}:{})})).digest('hex')}

export function localEndpoint(url: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
}

export function backendLocation(backend: AiBackendConfig): 'local' | 'external' {
  const loopback = localEndpoint(backend.baseUrl)
  if (backend.processingLocation === 'external-service') return 'external'
  if (backend.processingLocation === 'own-host') {
    if (backend.id === INFERENCE_HOST_ID) return 'external'
    throw Error('AI_LOCATION_UNCONFIRMED')
  }
  if (backend.processingLocation === 'local-service') {
    if (loopback && (!backend.providerKind || backend.providerKind === 'openai-compatible') && backend.authMode !== 'oauth') return 'local'
    throw Error('AI_LOCATION_UNCONFIRMED')
  }
  if (loopback) throw Error('AI_LOCATION_UNCONFIRMED')
  return 'external'
}

// Keep stored execution bindings compatible. The UI needs a separate, explicit
// destination because both remote transports have historically been 'external'.
export function reviewDestination(backend: AiBackendConfig) {
  const location = backendLocation(backend)
  return backend.processingLocation === 'own-host' && backend.id === INFERENCE_HOST_ID ? 'own-host' : location
}

export function executionCostNotice(backend: AiBackendConfig, count: number): string {
  if (backendLocation(backend) === 'local') return ''
  if (backend.id === INFERENCE_HOST_ID) return '图片预览只发送到你自己的主机，不产生服务费用。 '
  return `外部服务可能收费，每份最多 2 次请求，本次最多 ${count * 2} 次。费用取决于服务计价和实际用量，无法预估总额。请先核对服务端费用限制。 `
}

/** Compute reserved on this computer. The owner's host does its own work, so it takes none here. */
export function localComputeBytes(backend: AiBackendConfig): number {
  return backend.runtimeFingerprint && backend.id !== INFERENCE_HOST_ID ? 1024 ** 3 : 0
}
