import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import fs, { type FileHandle } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  assistantBundle,
  deviceEligibility,
  type AssistantDevice,
} from '../../src/main/assistant/assistant-catalog'
import { readOwnedMacProcessMemory, verifiedMacExecutable } from '../../src/main/platform/macos-owned-memory'
import type { AssistantQuant } from '../../src/shared/contracts/assistant.contract'
import { changeInSwap, controlledEnv, swapCounters } from './residency-process'
import { inspectInputs, requestSplash, limitsFor, trialCommands, validateLaunch } from './assistant-splash'
import { trialInput, judgeTrial, type Trial } from '../assistant-trials'

const run = promisify(execFile)
const helper = resolve('build/macos-runtime')
const sleep = (signal: AbortSignal) => delay(250, undefined, { signal })
const GiB = 1024 ** 3

async function stage(
  device: AssistantDevice,
  quant: AssistantQuant,
  source: string,
  home: string,
  signal: AbortSignal,
) {
  let current = '',
    fd: FileHandle | undefined
  try {
    const checked = await inspectInputs(device, quant, source, signal, async (file, chunk) => {
      const path = join(home, file.folder, file.name)
      if (path !== current) {
        await fd?.close()
        if (file.folder) await fs.mkdir(join(home, file.folder), { recursive: true, mode: 0o700 })
        fd = await fs.open(path, 'wx', 0o600)
        current = path
      }
      await fd!.writeFile(chunk, { signal })
    })
    validateLaunch(checked)
    return checked
  } finally {
    await fd?.close()
  }
}

export async function macTrial(
  device: AssistantDevice,
  quant: AssistantQuant,
  source: string,
  probes: Trial[],
  sample: () => Promise<{ free: number; total: number }>,
  signal: AbortSignal,
) {
  const reason = deviceEligibility(device)
  if (process.platform !== 'darwin' || device.platform !== 'darwin' || reason)
    throw Error(reason || 'ASSISTANT_PLATFORM')
  const bundle = assistantBundle('Splash', quant)
  const home = await fs.mkdtemp('/tmp/dam-q4-')
  let gone = true
  try {
    const env = {
      ...controlledEnv(home),
      HF_HUB_OFFLINE: '1',
      HF_HUB_DISABLE_TELEMETRY: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONNOUSERSITE: '1',
    }
    const estimate = await fs.statfs(home),
      initial = await sample()
    limitsFor(initial.free, initial.total, estimate.bavail * estimate.bsize, bundle.bytes)
    await verifiedMacExecutable('owned-memory', helper)
    const inputs = await stage(device, quant, source, home, signal)
    const archive = inputs.archives[0].name
    await run('/usr/bin/tar', ['-xzf', archive], { shell: false, signal, timeout: 120000, cwd: home, env })
    const runtime = join(home, archive.slice(0, -7))
    if (JSON.parse(await fs.readFile(join(runtime, 'release.json'), 'utf8')).version !== inputs.engineVersion)
      throw Error('ASSISTANT_BUILD')
    const memory = await sample()
    const limits = limitsFor(memory.free, memory.total, estimate.bavail * estimate.bsize, bundle.bytes)
    const disk = await fs.statfs(home)
    if (disk.bavail * disk.bsize < 10 * GiB) throw Error('ASSISTANT_DISK')
    const swap = await swapCounters()
    signal.throwIfAborted()
    const start = performance.now(),
      startedAfter = Date.now()
    const child = spawn(
      join(runtime, 'python/bin/python3'),
      ['-u', join(runtime, 'install/launcher.py'), ...trialCommands(bundle, limits, home)],
      {
        cwd: home,
        env,
        detached: true,
        stdio: 'ignore',
        shell: false,
      },
    )
    const startedBefore = Date.now(),
      exit = new AbortController()
    const closed = new Promise<void>(resolve => {
      const finish = () => {
        exit.abort(Error('ASSISTANT_PROCESS_STOPPED'))
        resolve()
      }
      child.once('error', finish)
      child.once('close', finish)
    })
    const pid = child.pid
    if (!pid) {
      await closed
      throw Error('ASSISTANT_START')
    }
    gone = false
    const lifetime = AbortSignal.any([signal, exit.signal, AbortSignal.timeout(20 * 60 * 1000)])
    const client = requestSplash(home, bundle.repository + ':' + quant, lifetime)
    const measurements = []
    let releaseMs: number,
      loadedMs: number,
      aborted = false,
      cancelConfirmed = false,
      firstStatus,
      finalStatus,
      launcher
    try {
      const loading = AbortSignal.any([lifetime, AbortSignal.timeout(180000)])
      while (true) {
        loading.throwIfAborted()
        try {
          await client.requireVision()
          break
        } catch (err) {
          if ((err as Error).message === 'ASSISTANT_VISION_IDENTITY') throw err
          await sleep(loading)
        }
      }
      loadedMs = performance.now() - start
      firstStatus = await client.status()
      for (const p of probes) {
        const before = await sample()
        if (before.free < 2 * GiB) throw Error('ASSISTANT_PRESSURE')
        const response = await client.send(trialInput(p, quant), lifetime)
        const metric = await client.status()
        const observed = await readOwnedMacProcessMemory({ pid, startedAfter, startedBefore }, helper)
        launcher = observed
        measurements.push({
          result: judgeTrial(p, response),
          response,
          metric,
          freeBefore: before.free,
          launcher: observed,
        })
      }
      const previous = await client.status(),
        cancel = new AbortController()
      const pending = client.send(trialInput(probes[2], quant), cancel.signal)
      const settled = pending.then(
        () => false,
        () => cancel.signal.aborted,
      )
      try {
        for (let i = 0; i < 20; i++) {
          if ((await client.status()).active) {
            cancel.abort()
            break
          }
          if (await Promise.race([settled.then(() => true), delay(40, false, { signal: lifetime })])) break
        }
        aborted = await settled
      } finally {
        cancel.abort()
      }
      for (let i = 0; i < 20; i++) {
        finalStatus = await client.status()
        if (finalStatus.active === 0) break
        await sleep(lifetime)
      }
      cancelConfirmed =
        aborted &&
        previous.cancelled !== null &&
        finalStatus?.cancelled != null &&
        finalStatus.cancelled > previous.cancelled &&
        finalStatus.active === 0
    } finally {
      const stop = performance.now()
      const groupAlive = () => {
        try {
          process.kill(-pid, 0)
          return true
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false
          throw e
        }
      }
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
      for (let i = 0; i < 460; i++) {
        if (!groupAlive()) {
          gone = true
          break
        }
        if (i === 420) {
          try {
            process.kill(-pid, 'SIGKILL')
          } catch {}
        }
        await delay(100)
      }
      if (!gone) throw Error('ASSISTANT_EXIT_UNCONFIRMED')
      await closed
      releaseMs = performance.now() - stop
    }
    return {
      quant,
      engine: inputs.engineVersion,
      revision: bundle.revision,
      fingerprint: bundle.fingerprint,
      archive: inputs.archives[0],
      initial,
      memory,
      limits,
      loadedMs,
      firstStatus,
      measurements,
      finalStatus,
      launcher,
      aborted,
      cancelConfirmed,
      releaseMs,
      processGroupGone: gone,
      after: await sample(),
      systemSwap: changeInSwap(swap, await swapCounters()),
    }
  } finally {
    if (gone) await fs.rm(home, { recursive: true, force: true })
  }
}
