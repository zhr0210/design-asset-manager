import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { test } from 'node:test'
import { closeElectronApp } from './electron-e2e-close.mjs'

function spawnSleeper() {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
}

function makeFakeApp(proc, { closeImpl, windowsImpl } = {}) {
  return {
    process: () => proc,
    windows: windowsImpl ?? (() => []),
    close: closeImpl ?? (() => Promise.resolve())
  }
}

test('rejects when process already exited with non-zero exitCode', async () => {
  const proc = spawn(process.execPath, ['-e', 'process.exit(7)'], { stdio: 'ignore' })
  await once(proc, 'exit')
  const app = makeFakeApp(proc)
  await assert.rejects(() => closeElectronApp(app, { timeoutMs: 500 }), /exitCode|non-zero|退出/i)
})

test('rejects when process already exited due to signal', async () => {
  const proc = spawnSleeper()
  const exited = once(proc, 'exit')
  proc.kill('SIGTERM')
  await exited
  const app = makeFakeApp(proc)
  await assert.rejects(() => closeElectronApp(app, { timeoutMs: 500 }), /signal|SIGTERM|退出/i)
})

test('rejects on normal close timeout, kills only its own process, and emits no unhandled rejection', async () => {
  const unhandled = []
  const onUnhandled = reason => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  const proc = spawnSleeper()
  let rejectClose
  const app = makeFakeApp(proc, {
    closeImpl: () => new Promise((_resolve, reject) => { rejectClose = reject })
  })
  try {
    await assert.rejects(() => closeElectronApp(app, { timeoutMs: 300 }), /timed out after 300ms/)
    assert.ok(proc.exitCode !== null || proc.signalCode !== null, 'Child process must be terminated after timeout cleanup')
    // Simulate late rejection from Playwright close() after SIGKILL.
    rejectClose?.(new Error('Target closed'))
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', onUnhandled)
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
  }
})

test('rejects when app.close() rejects and cleans up live child without unhandled rejection', async () => {
  const unhandled = []
  const onUnhandled = reason => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  const proc = spawnSleeper()
  const app = makeFakeApp(proc, {
    closeImpl: () => Promise.reject(new Error('IPC close failed'))
  })
  try {
    await assert.rejects(() => closeElectronApp(app, { timeoutMs: 500 }), /IPC close failed/)
    assert.ok(proc.exitCode !== null || proc.signalCode !== null, 'Live child must be cleaned up when close() rejects')
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', onUnhandled)
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
  }
})

test('rejects when app.close() resolves but child exits with non-zero code', async () => {
  const proc = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(3), 50)'], { stdio: 'ignore' })
  const app = makeFakeApp(proc, {
    closeImpl: () => once(proc, 'exit').then(() => {})
  })
  await assert.rejects(() => closeElectronApp(app, { timeoutMs: 1000 }), /exitCode|3|退出/i)
})

test('succeeds after clicking quit-review button and child exits cleanly with code 0', async () => {
  const proc = spawn(process.execPath, ['-e', 'process.stdin.once("data", () => process.exit(0))'], { stdio: ['pipe','ignore','ignore'] })
  let reviewVisible = false
  let clicked = false
  const fakeWindow = {
    isClosed: () => proc.exitCode !== null,
    getByRole: (_role, opts) => ({
      isVisible: async () => reviewVisible && opts?.name === '保留草稿并退出 DAM',
      click: async () => {
        clicked = true
        reviewVisible = false
        proc.stdin.end('confirmed')
      }
    })
  }
  const app = makeFakeApp(proc, {
    windowsImpl: () => [fakeWindow],
    closeImpl: async () => {
      reviewVisible = true
      await once(proc, 'exit')
    }
  })
  try {
    await closeElectronApp(app, { timeoutMs: 2000 })
    assert.equal(clicked, true)
    assert.equal(proc.exitCode, 0)
    assert.equal(proc.signalCode, null)
  } finally {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
  }
})

test('force cleanup terminates hanging child boundedly and never throws over original business error', async () => {
  const unhandled = []
  const onUnhandled = reason => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  const proc = spawnSleeper()
  const app = makeFakeApp(proc, {
    closeImpl: () => Promise.reject(new Error('close failure during cleanup'))
  })
  const businessError = new Error('ORIGINAL_BUSINESS_FAILURE')
  let caught
  try {
    try {
      throw businessError
    } finally {
      await closeElectronApp(app, { force: true, timeoutMs: 500 })
    }
  } catch (error) {
    caught = error
  } finally {
    process.off('unhandledRejection', onUnhandled)
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
  }
  assert.equal(caught, businessError)
  assert.ok(proc.exitCode !== null || proc.signalCode !== null)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual(unhandled, [])
})
