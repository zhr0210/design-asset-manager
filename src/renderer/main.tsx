import React from 'react'
import ReactDOM from 'react-dom/client'
import { getWorkspaceClient, installWorkspaceClient } from './workspace-client'
import { createWorkspaceClient } from '../shared/client/workspace-client'
import { createBrowserTransport } from './browser-transport'
import './styles/globals.css'
import './components/gallery/tokens.css'
import './styles/app-design.css'

async function startWorkspace() {
  const {assistantWindowAPI} = window as Window & {assistantWindowAPI?:import('../shared/contracts/assistant.contract').AssistantPanelApi}
  if(assistantWindowAPI){
    document.documentElement.classList.add('app-design')
    document.documentElement.classList.toggle('dark',window.matchMedia('(prefers-color-scheme: dark)').matches)
    const {default:AssistantPanel}=await import('./components/assistant/AssistantPanel')
    ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><AssistantPanel api={assistantWindowAPI}/></React.StrictMode>)
    return
  }
  const native = window as Window & { assetCardAPI?: unknown; workWindowAPI?: unknown }
  if (native.assetCardAPI || native.workWindowAPI) {
    if (native.assetCardAPI && !native.workWindowAPI) document.documentElement.classList.add('app-design')
    const { default: NativeSurface } = native.workWindowAPI
      ? await import('./routes/WorkSetWindow')
      : await import('./routes/AssetCardWindow')
    ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><NativeSurface /></React.StrictMode>)
    return
  }
  const client = getWorkspaceClient() ?? createWorkspaceClient(await createBrowserTransport())
  document.documentElement.classList.add('app-design')
  if (client) installWorkspaceClient(client)
  const { default: App } = await import('./App')
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode><App /></React.StrictMode>
  )
}
void startWorkspace().catch(() => {
  const root = document.getElementById('root')!
  root.textContent = '无法连接本机 DAM。请重新使用 DAM 浏览器版入口启动或授权此界面。'
})
