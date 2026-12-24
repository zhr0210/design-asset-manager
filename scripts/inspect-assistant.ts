import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { assistantCatalog } from '../src/main/assistant/assistant-catalog'
import { createLocalAiDeviceSampler } from '../src/main/local-ai-resources/device-sampler'
import { parseOptions, trialOrder, makeTrials, judgeTrial, control } from './assistant-trials'
import { inspectInputs } from './test-support/assistant-splash'
import { macTrial } from './test-support/assistant-mac-trial'

const run = promisify(execFile),
  stop = new AbortController()
const cancel = () => stop.abort()
process.once('SIGINT', cancel)
process.once('SIGTERM', cancel)
const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(2 * 60 * 60 * 1000)])
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const protocol = 'c6cc63d5caac76817e00849248ab75063649abae2363543730ffc7ae8676fa66'
const base = { protocol, qualified: false, recommended: null, enabled: false, activeBindingChanged: false }
async function main() {
  const options = parseOptions(process.argv.slice(3))
  const reference = await readFile('docs/checkpoints/issue-37-20261213/assistant-protocol.md')
  if (sha256(reference) !== protocol) throw Error('ASSISTANT_PROTOCOL_CHANGED')
  const trials = await makeTrials()
  const cards = trials.filter(t => t.kind === 'single').map(t => sha256(t.images[0]))
  if (options.mode === 'controlled')
    return {
      ...base,
      cards,
      kind: 'controlled',
      modelRan: false,
      mac: trialOrder('Splash', false),
      windows: trialOrder('Strata', false),
      checks: trials.map(t => judgeTrial(t, control(t))),
    }
  const sampler = createLocalAiDeviceSampler()
  const sample = async () => {
    await sampler.refresh()
    return sampler.memory()
  }
  try {
    const version =
      process.platform === 'darwin'
        ? (await run('/usr/bin/sw_vers', ['-productVersion'], { timeout: 3000 })).stdout.trim()
        : os.release()
    const memory = await sample()
    const device = {
      version,
      platform: process.platform,
      arch: process.arch,
      processor: os.cpus()[0]?.model ?? '',
      memory: os.totalmem(),
      devices: sampler.read(),
    }
    const { bundles, ...system } = assistantCatalog(device)
    const preflight = { ...base, kind: options.mode, system, memory, modelRan: false }
    if (options.mode === 'device')
      return {
        ...preflight,
        variants: bundles.map(({ quant, bytes, ple, standard, fingerprint }) => ({
          quant,
          bytes,
          ple,
          standard,
          fingerprint,
        })),
      }
    const root = resolve(options.root)
    if (options.mode === 'verify') {
      const check = await inspectInputs(device, options.quant, root, signal)
      const complete = check.files.every(item => item.state === 'verified')
      if (!complete) process.exitCode = 1
      return { ...preflight, check, completeModelFiles: complete }
    }
    if (system.engine !== 'Splash' || !system.eligible) {
      process.exitCode = 1
      return { ...preflight, blocked: system.reason || 'ASSISTANT_SPLASH_ONLY' }
    }
    const runs = []
    for (const quant of trialOrder('Splash', false)) {
      signal.throwIfAborted()
      const item = await macTrial(device, quant, root, trials, sample, signal)
      runs.push(item)
      if (
        !item.cancelConfirmed ||
        item.measurements.some(m => !m.result.details || !m.result.stream || m.result.tools === false)
      )
        process.exitCode = 1
    }
    return {
      ...base,
      kind: 'splash',
      modelRan: true,
      cards,
      system,
      runs,
      untested: ['editing', 'wake', 'long-context', 'total-residency', 'independent-review'],
    }
  } finally {
    await sampler.stop()
  }
}
try {
  console.log(JSON.stringify(await main(), null, 2))
} catch (error) {
  process.exitCode = 1
  const text = error instanceof Error ? error.message : ''
  console.error(
    JSON.stringify({
      ...base,
      reason: signal.aborted ? 'CANCELLED' : /^ASSISTANT_[A-Z_]+$/.test(text) ? text : 'ASSISTANT_PROBE_INCOMPLETE',
    }),
  )
} finally {
  process.removeListener('SIGINT', cancel)
  process.removeListener('SIGTERM', cancel)
}
