export function cleanElectronEnv(extra = {}) {
  const env = { ...process.env, ...extra }
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

export async function closeElectronApp(app, { timeoutMs = 15000, force = false } = {}) {
  if (!app) return
  const proc = app.process()
  if (proc.exitCode !== null || proc.signalCode !== null) return
  if (force) {
    try { proc.kill('SIGKILL') } catch {}
    await app.close().catch(() => {})
    return
  }
  let closed = false
  const closing = app.close().finally(() => { closed = true })
  const deadline = Date.now() + timeoutMs
  while (!closed && Date.now() < deadline) {
    for (const win of app.windows()) {
      try {
        if (win.isClosed()) continue
        const confirmButton = win.getByRole('button', { name: '保留草稿并退出 DAM', exact: true })
        if (await confirmButton.isVisible().catch(() => false)) {
          await confirmButton.click({ timeout: 2000 }).catch(() => {})
        }
      } catch {}
    }
    if (closed) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  if (!closed) {
    try { proc.kill('SIGKILL') } catch {}
  }
  await closing.catch(() => {})
}
