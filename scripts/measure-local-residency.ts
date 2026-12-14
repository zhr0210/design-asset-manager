import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { createLocalAiDeviceSampler } from '../src/main/local-ai-resources/device-sampler'
import { verifiedMacExecutable } from '../src/main/platform/macos-owned-memory'
import { exerciseLoad, type Strategy } from './test-support/local-residency'
import {
  changeInSwap,
  controlledEnv,
  createSamples,
  measureProcesses,
  swapCounters,
} from './test-support/residency-process'

const run = promisify(execFile)
const args = process.argv.slice(3)
const report = {
  scope: 'controlled-processes-no-models',
  approvedForCoResidency: false,
  productionModels: 'NOT_RUN',
  platform: process.platform,
  arch: process.arch,
  version: process.version,
  ramBytes: os.totalmem(),
  samples: [] as string[],
  rounds: [] as unknown[],
  state: 'NOT_RUN',
  error: null as string | null,
}
function classify(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  return /^[A-Z][A-Z_]{3,63}$/.test(message) ? message : 'MEASUREMENT_FAILED'
}
async function openEditor(root: string) {
  const binary = process.env.DAM_VERIFY_INKSCAPE
  if (!binary?.startsWith('/') || !binary.endsWith('/Inkscape.app/Contents/MacOS/inkscape'))
    throw Error('EDITOR_REQUIRED')
  const home = await fs.mkdtemp(path.join(root, 'editor-'))
  const options = { cwd: home, env: controlledEnv(home), timeout: 30000, maxBuffer: 65536, shell: false as const }
  const version = (await run(binary, ['--version'], options)).stdout.match(/^Inkscape [\d.]+/)?.[0]
  if (!version) throw Error('EDITOR_UNKNOWN')
  return async (index: number) => {
    const input = path.join(root, String(index * 2) + '.png'),
      output = path.join(home, 'render.png')
    const openedMs = performance.now()
    await run(
      binary,
      [input, '--export-area-page', '--export-width=512', '--export-height=320', '--export-filename=' + output],
      options,
    )
    const closedMs = performance.now()
    const pixels = (file: string) => sharp(file).ensureAlpha().raw().toBuffer()
    const actual = await pixels(output)
    if (!actual.equals(await pixels(input))) throw Error('EDITOR_CHANGED_PIXELS')
    return { version, openedMs, closedMs, pixelSha256: createHash('sha256').update(actual).digest('hex') }
  }
}
async function measure() {
  if (!args.length) return
  if (!['--controlled', '--controlled --editor'].includes(args.join(' '))) throw Error('INVALID_ARGUMENTS')
  if (process.platform !== 'darwin') throw Error('MACOS_PROBE_REQUIRED')
  await verifiedMacExecutable('owned-memory', path.resolve('build/macos-runtime'))
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dam-residency-'))
  const sampler = createLocalAiDeviceSampler()
  try {
    await sampler.refresh()
    report.samples = await createSamples(root)
    async function round(stage: string, iteration: number, strategy: Strategy) {
      await sampler.refresh()
      const before = await swapCounters()
      const resources = measureProcesses(root, sampler.memory)
      const editor = stage === 'editor' ? await openEditor(root) : undefined
      const [exercise, render] = await Promise.allSettled([exerciseLoad(strategy, resources), editor?.(iteration)])
      const system = changeInSwap(before, await swapCounters())
      if (exercise.status === 'rejected' || render.status === 'rejected') {
        report.rounds.push({ stage, iteration, strategy, state: 'FAILED' })
        throw exercise.status === 'rejected'
          ? exercise.reason
          : render.status === 'rejected'
            ? render.reason
            : Error('RUN_FAILURE')
      }
      const read = resources.results()
      const reception = render.value
      const overlap = reception
        ? read.processes.some(p => p.closedMs! > reception.openedMs && p.openedMs < reception.closedMs)
        : null
      report.rounds.push({ stage, iteration, ...exercise.value, ...read, system, reception, overlap })
      if (overlap === false) throw Error('NO_EDITOR_OVERLAP')
    }
    if (args.includes('--editor')) {
      for (let i = 0; i < 3; i++) await round('editor', i, 'both')
    } else {
      for (let i = 0; i < 3; i++) await round('baseline', i, 'reuse')
      const lineup: Strategy[] = ['reuse', 'immediate', 'pressure', 'both']
      for (let i = 0; i < 3; i++)
        for (const strategy of i % 2 ? [...lineup].reverse() : lineup) await round('crossover', i, strategy)
    }
    report.state = 'CONTROLLED_COMPLETE'
  } finally {
    await sampler.stop()
    await fs.rm(root, { recursive: true, force: true })
  }
}
try {
  await measure()
} catch (e) {
  report.state = 'FAILED'
  report.error = classify(e)
  process.exitCode = 1
}
console.log(JSON.stringify(report, null, 2))
