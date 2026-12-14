import { BrowserWindow, screen, session, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { recoverCardBounds } from '../work-mode/work-window-bounds'
import { isTrustedLibrarySender } from '../trusted-sender'

interface Options {
  entryUrl: string
  preloadPath: string
  onClosed(): void
  onHide(): void
}
export function createAssistantWindow(options: Options) {
  const partition = session.fromPartition('assistant:' + randomUUID())
  partition.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
  partition.setPermissionCheckHandler(() => false)
  const w = new BrowserWindow({
    title: '本机助手',
    width: 400,
    height: 596,
    minWidth: 326,
    minHeight: 394,
    show: false,
    resizable: true,
    autoHideMenuBar: true,
    backgroundColor: '#f6f6f6',
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: options.preloadPath,
      session: partition,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  const frame = w.webContents.mainFrame
  const url = options.entryUrl.split('#')[0] + '#/assistant'
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', e => e.preventDefault())
  w.webContents.on('page-title-updated', e => e.preventDefault())
  w.webContents.on('render-process-gone', () => {
    if (!w.isDestroyed()) w.destroy()
  })
  let showRequested = false
  function hide(notify = true) {
    showRequested = false
    if (!w.isDestroyed()) w.hide()
    if (notify) options.onHide()
  }
  w.on('close', e => {
    e.preventDefault()
    hide()
  })
  w.once('closed', options.onClosed)
  const ready = w.loadURL(url).catch(() => {
    if (!w.isDestroyed()) w.destroy()
    throw Error('助手窗口启动失败，请重试。')
  })
  return {
    isTrusted: (context: IpcMainInvokeEvent) => isTrustedLibrarySender(context, w, options.entryUrl, frame),
    async show() {
      showRequested = true
      await ready
      if (showRequested && !w.isDestroyed()) {
        w.show()
        w.focus()
        w.webContents.send('assistant:changed')
      }
    },
    hide,
    pin: (value: boolean) => {
      if (!w.isDestroyed()) w.setAlwaysOnTop(value)
    },
    changed: () => {
      if (!w.isDestroyed() && !w.webContents.isLoadingMainFrame()) w.webContents.send('assistant:changed')
    },
    destroy: () => {
      showRequested = false
      if (!w.isDestroyed()) w.destroy()
    },
    recoverDisplays() {
      if (w.isDestroyed()) return
      const bounds = w.getBounds(),
        next = recoverCardBounds(
          bounds,
          screen.getAllDisplays().map(d => d.workArea),
        )
      if (next !== bounds) w.setBounds(next)
    },
  }
}
export type AssistantWindow = ReturnType<typeof createAssistantWindow>
