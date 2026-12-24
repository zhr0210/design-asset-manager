export function cleanElectronEnv(extra = {}) {
  const env = { ...process.env, ...extra }
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function waitForProcessExit(proc, timeoutMs) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(true)
  return new Promise(resolve => {
    let settled = false
    const done = exited => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      proc.off('exit', onExit)
      resolve(exited)
    }
    const onExit = () => done(true)
    const timer = setTimeout(() => done(proc.exitCode !== null || proc.signalCode !== null), Math.max(0, timeoutMs))
    proc.once('exit', onExit)
    if (proc.exitCode !== null || proc.signalCode !== null) done(true)
  })
}

async function forceTerminateProcess(proc, waitMs = 3000) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
  try { proc.kill('SIGKILL') } catch {}
  await waitForProcessExit(proc, waitMs)
}

export async function forceCloseElectronApp(app, { timeoutMs = 3000 } = {}) {
  if (!app) return
  const proc = app.process()
  await forceTerminateProcess(proc, timeoutMs)
  const closeAttempt = Promise.resolve().then(() => app.close()).catch(() => {})
  await Promise.race([closeAttempt, delay(Math.min(500, timeoutMs))])
}

export async function closeElectronApp(app, { timeoutMs = 15000, force = false } = {}) {
  if (!app) return
  if (force) return forceCloseElectronApp(app, { timeoutMs: Math.min(timeoutMs, 3000) })

  const proc = app.process()
  if (proc.exitCode !== null || proc.signalCode !== null) {
    if (proc.exitCode === 0 && proc.signalCode === null) return
    throw new Error(`Electron process already exited abnormally (exitCode=${proc.exitCode}, signal=${proc.signalCode})`)
  }

  let closeSettled = false
  let closeError = null
  const closing = Promise.resolve()
    .then(() => app.close())
    .then(
      () => { closeSettled = true },
      error => { closeSettled = true; closeError = error }
    )

  const deadline = Date.now() + timeoutMs
  while (!closeSettled && Date.now() < deadline) {
    for (const win of app.windows()) {
      try {
        if (win.isClosed()) continue
        const confirmButton = win.getByRole('button', { name: '保留草稿并退出 DAM', exact: true })
        if (await confirmButton.isVisible().catch(() => false)) {
          await confirmButton.click({ timeout: 2000 }).catch(() => {})
        }
      } catch {}
    }
    if (closeSettled) break
    await Promise.race([closing, delay(Math.min(100, Math.max(10, deadline - Date.now())))])
  }

  if (!closeSettled) {
    await forceTerminateProcess(proc, 3000)
    throw new Error(`Electron app.close() timed out after ${timeoutMs}ms (exitCode=${proc.exitCode}, signal=${proc.signalCode})`)
  }

  if (closeError !== null) {
    await forceTerminateProcess(proc, 3000)
    throw closeError instanceof Error ? closeError : new Error(String(closeError))
  }

  const remaining = Math.max(0, deadline - Date.now())
  await waitForProcessExit(proc, Math.min(Math.max(remaining, 500), 3000))
  if (proc.exitCode === null && proc.signalCode === null) {
    await forceTerminateProcess(proc, 3000)
    throw new Error('Electron process remained alive after app.close() resolved')
  }
  if (proc.exitCode !== 0 || proc.signalCode !== null) {
    throw new Error(`Electron process exited abnormally (exitCode=${proc.exitCode}, signal=${proc.signalCode})`)
  }
}
