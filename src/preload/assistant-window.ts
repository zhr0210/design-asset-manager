import { contextBridge, ipcRenderer } from 'electron'
import type { AssistantPanelApi } from '../shared/contracts/assistant.contract'

const api: AssistantPanelApi = {
  read: () => ipcRenderer.invoke('assistant-window:read'),
  act: input => ipcRenderer.invoke('assistant-window:act', input),
  onChanged(listener) {
    const receive = () => listener()
    ipcRenderer.on('assistant:changed', receive)
    return () => ipcRenderer.removeListener('assistant:changed', receive)
  },
}
contextBridge.exposeInMainWorld('assistantWindowAPI', Object.freeze(api))
