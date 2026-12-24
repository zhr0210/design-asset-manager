import { INFERENCE_HOST_CHANGED, type InferenceHostApi } from '../contracts/inference-host.contract'
import type { WorkspaceTransport } from './workspace-transport'

export function inferenceHostClient(transport: WorkspaceTransport): InferenceHostApi & { onChanged(listener: () => void): () => void } {
  return {
    read: () => transport.invoke('inference-host:read'),
    review: input => transport.invoke('inference-host:review', input),
    confirm: receipt => transport.invoke('inference-host:confirm', receipt),
    refresh: () => transport.invoke('inference-host:refresh'),
    disconnect: () => transport.invoke('inference-host:disconnect'),
    onChanged(listener) {
      const receive = () => listener()
      transport.on(INFERENCE_HOST_CHANGED, receive)
      return () => transport.removeListener(INFERENCE_HOST_CHANGED, receive)
    },
  }
}
