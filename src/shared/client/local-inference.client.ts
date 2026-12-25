import { LOCAL_INFERENCE_CHANGED, type LocalInferenceApi } from '../contracts/local-inference.contract'
import type { WorkspaceTransport } from './workspace-transport'

export function localInferenceClient(transport: WorkspaceTransport): LocalInferenceApi & { onChanged(listener: () => void): () => void } {
  return {
    read: () => transport.invoke('local-inference:read'),
    install: () => transport.invoke('local-inference:install'),
    pause: () => transport.invoke('local-inference:pause'),
    remove: () => transport.invoke('local-inference:remove'),
    onChanged(listener) {
      const receive = () => listener()
      transport.on(LOCAL_INFERENCE_CHANGED, receive)
      return () => transport.removeListener(LOCAL_INFERENCE_CHANGED, receive)
    },
  }
}
