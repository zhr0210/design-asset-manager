import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createWorkspaceClient } from '../shared/client/workspace-client'

const client = createWorkspaceClient({
  nativeFiles: true,
  filePath: file => webUtils.getPathForFile(file),
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (channel, listener) => { ipcRenderer.on(channel, listener) },
  removeListener: (channel, listener) => { ipcRenderer.removeListener(channel, listener) }
})
contextBridge.exposeInMainWorld('damClient', client)
