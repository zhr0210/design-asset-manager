import type { AssistantApi, AssistantNavigation } from '../contracts/assistant.contract'
import type { WorkspaceTransport } from './workspace-transport'

export function assistantClient(transport: WorkspaceTransport): AssistantApi {
  return {
    open: input => transport.invoke('assistant:open', input),
    models: () => transport.invoke('assistant:models'),
    check: input => transport.invoke('assistant:check',input),
    status: () => transport.invoke('assistant:status'),
    read: () => transport.invoke('assistant:read'),
    act: input => transport.invoke('assistant:act', input),
    onChanged(listener) {
      const receive = () => listener()
      transport.on('assistant:changed', receive)
      return () => transport.removeListener('assistant:changed', receive)
    },
    onNavigate(listener) {
      const receive = (_: unknown, value: AssistantNavigation) => listener(value)
      transport.on('assistant:navigate', receive)
      return () => transport.removeListener('assistant:navigate', receive)
    },
  }
}
