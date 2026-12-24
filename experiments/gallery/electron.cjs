const { app, BrowserWindow } = require('electron')
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 1180,
    height: 800,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  window.webContents.setWindowOpenHandler(({ url }) =>
    url === 'about:blank'
      ? {
          action: 'allow',
          overrideBrowserWindowOptions: {
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        }
      : { action: 'deny' },
  )
  const workspace = new URL('/', process.env.GALLERY_START).href
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== workspace) event.preventDefault()
  })
  await window.loadURL(process.env.GALLERY_START)
})
app.on('window-all-closed', () => app.quit())
