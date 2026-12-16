import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs/promises'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  createManagedGgufPackages,
  nativeEngineOptions,
  miniCpmEngine,
  type NativeGgufRuntimeBinding,
} from '../../src/main/services/ai-runtime/managed-gguf-packages'
import { launchGgufVisionProcess } from '../../src/main/services/ai-runtime/managed-gguf-transport'
import { createVisualAdmission } from '../../src/main/visual-ai/visual-admission'
import { createLocalAiDeviceSampler } from '../../src/main/local-ai-resources/device-sampler'
import { readOwnedMacProcessMemory, verifiedMacExecutable } from '../../src/main/platform/macos-owned-memory'
import { readOwnedWindowsProcessMemory } from '../../src/main/platform/windows-process-memory.internal'
import { verifyTransferredFile } from '../../src/main/model-library-workspace/model-file-transfer'
import type { PhysicalReading } from '../../src/main/background-analysis/analysis-run'
import { inspectFiles, prepareFiles } from './retrieval-packages'
import { sha } from './analysis-panel'
import { miniCpmInstruction } from '../../src/main/background-analysis/minicpm'
import { directions } from './analysis-probe'

const projector = {
  name: 'mmproj-model-f16.gguf',
  bytes: 1110117984,
  sha256: 'fb9cc047a3cdad5317fd8433a4aeda2d22f00f02ca4bd93b34ad84165b25a900',
}
export const profiles = {
  q4: [
    {
      name: 'MiniCPM-V-4_7-1B-Q4_K_M.gguf',
      bytes: 672003680,
      sha256: 'f18f594747e5317ab490cff9c06339c9cfb89acbe2f02ebc48a4e167bc23576d',
    },
    projector,
  ],
  f16: [
    {
      name: 'MiniCPM-V-4_7-1B-F16.gguf',
      bytes: 2024372320,
      sha256: '71bc942bf5e07b839a7e73e4c9faa2fa27f97993cddd124c63b5dcd66a432ee1',
    },
    projector,
  ],
}

export type LocalSetup = {
  kind: 'local'
  profile: keyof typeof profiles
  weights: string
  archive: string
  metal?: true
  optimized?: true
  mode: 'separate' | 'paired' | 'fine'
}
export function parseProbeArguments(
  args: string[],
): LocalSetup | { kind: 'not-configured' } | { kind: 'controlled' } {
  if (!args.length) return { kind: 'not-configured' }
  if (args.length === 1 && args[0] === '--controlled') return { kind: 'controlled' }
  const [option, weights, archive, variant] = args
  const profile = option === '--q4' ? 'q4' : option === '--f16' ? 'f16' : null
  const optimized = variant === '--metal-optimized'
  const metal = (variant === '--metal' || optimized) && process.platform === 'darwin' && process.arch === 'arm64' &&
    !!archive && path.basename(archive) === miniCpmEngine().files[0].name
  const mode =
    variant === '--fine' ? 'fine' : variant === '--paired' ? 'paired' : variant === undefined || metal ? 'separate' : null
  if (
    !profile ||
    !mode ||
    args.length < 3 ||
    args.length > 4 ||
    !path.isAbsolute(weights) ||
    !path.isAbsolute(archive)
  )
    throw Error('ANALYSIS_ARGUMENTS')
  return { kind: 'local', profile, weights, archive, mode, ...(optimized ? { optimized: true as const } : {}), ...(metal ? { metal: true as const } : {}) }
}

const helperRoot = path.resolve('build/macos-runtime')
async function bind(setup: LocalSetup, home: string, signal: AbortSignal) {
  const variant = process.platform === 'darwin' ? (process.arch === 'arm64' ? 'macos-arm64' : 'macos-x64') : 'cpu'
  const miniCpmProbe = variant === 'macos-arm64' && path.basename(setup.archive) === miniCpmEngine().files[0].name
  const engine = miniCpmProbe ? miniCpmEngine() : nativeEngineOptions().find(option => option.variant === variant)
  if (!engine || engine.files.length !== 1) throw Error('ANALYSIS_PLATFORM')
  const [archive] = engine.files,
    files = profiles[setup.profile]
  if (path.basename(setup.archive) !== archive.name) throw Error('ANALYSIS_RUNTIME_ARCHIVE')
  await inspectFiles(files, setup.weights, signal)
  await verifyTransferredFile(setup.archive, archive, signal)
  if (process.platform === 'darwin') await verifiedMacExecutable('owned-memory', helperRoot)
  const disk = await fs.statfs(home)
  if (disk.bavail * disk.bsize < engine.requiredBytes + files.reduce((s, f) => s + f.bytes, 0))
    throw Error('ANALYSIS_DISK')
  const modelRoot = path.join(home, 'model')
  await prepareFiles(files, setup.weights, modelRoot, signal)
  const db = new Database(':memory:')
  try {
    const packages = createManagedGgufPackages({
      database: db,
      miniCpmProbe,
      root: path.join(home, 'engine'),
      changed() {},
      async fetch(url, options) {
        signal.throwIfAborted()
        if (new URL(url).pathname.split('/').at(-1) !== archive.name || new Headers(options.headers).has('Range'))
          throw Error('ANALYSIS_RUNTIME_ARCHIVE')
        const buffer = await fs.readFile(setup.archive, { signal })
        return new Response(buffer, { headers: { 'content-length': String(buffer.length) } })
      },
    })
    const binding = await packages.prepare(variant, signal)
    return { binding, modelRoot, files, engine }
  } finally {
    db.close()
  }
}

const cpu = {
  context: 4096,
  batch: 256,
  microBatch: 128,
  gpuLayers: 0,
  kvType: 'f16',
  deviceIndex: null,
  projectorOnGpu: false,
  kvOnGpu: false,
} as const
const threads = 2,
  maxTokens = 1024
const limitBytes = 6 * 1024 ** 3

export interface TrialEngine {
  modelSha256: string
  optimized?: true
  invoke(q: PhysicalReading): Promise<unknown>
}
async function recheck(
  binding: NativeGgufRuntimeBinding,
  root: string,
  files: typeof profiles.q4,
  signal: AbortSignal,
) {
  for (const file of binding.files) await verifyTransferredFile(path.join(binding.root, file.name), file, signal)
  for (const file of files) await verifyTransferredFile(path.join(root, file.name), file, signal)
}

export async function withLocalGguf<T>(
  setup: LocalSetup,
  home: string,
  parent: AbortSignal,
  trial: (engine: TrialEngine, signal: AbortSignal) => Promise<T>,
) {
  const stop = new AbortController()
  const signal = AbortSignal.any([parent, stop.signal])
  const { binding, modelRoot, files, engine } = await bind(setup, home, signal)
  const imageTokens = setup.mode === 'fine' ? 1024 : 256
  const plan = setup.metal
    ? { ...cpu, gpuLayers: 99, deviceIndex: 0, deviceBackend: 'metal' as const, projectorOnGpu: true, kvOnGpu: true }
    : cpu
  const contracts = engine.release === 'b13360' ? {
    tags: 'tags-nfkc-lower-v1', caption: 'caption-v1', text: setup.optimized ? 'minicpm-text-v2' : 'analysis-text-v1', style: 'analysis-style-v1',
  } as const : undefined
  const identity = {
    repository: 'OpenBMB/MiniCPM-V-4.7-1B-gguf',
    files,
    template: setup.optimized ? 'image-first-ocr-tags-v2' : 'embedded-non-thinking',
    engine: engine.release,
    contracts,
    build: binding.fingerprint,
    ...(setup.metal ? { metal: plan } : { cpu }),
    threads,
    imageTokens,
    maxTokens,
  }
  const modelSha256 = sha(JSON.stringify(identity))
  const sampler = createLocalAiDeviceSampler()
  const admission = createVisualAdmission({
    memory: sampler.memory,
    devices: sampler.read,
    activity: () => 'unknown',
  })
  let resident: ReturnType<typeof admission.reserveModel> | undefined
  let peakBytes = 0,
    observations = 0,
    loadMs = 0
  try {
    await sampler.refresh()
    if (setup.metal) {
      const ready = () => sampler.read().some(device => device.id === '0:METAL' && device.topology === 'shared' && device.state === 'known')
      for (let i = 0; i < 50 && !ready(); i++) await delay(100, undefined, { signal })
      if (!ready()) throw Error('ANALYSIS_METAL_UNKNOWN')
    }
    const initial = admission.resourceStatus().sample
    if (initial.kind !== 'known') throw Error('ANALYSIS_MEMORY_UNKNOWN')
    resident = admission.reserveModel('analysis-probe', { ramBytes: limitBytes, gpuBytes: {} }, signal)
    const start = performance.now()
    const transport = await launchGgufVisionProcess(
      {
        binding,
        plan,
        threads,
        model: 'dam-analysis-probe',
        language: path.join(modelRoot, files[0].name),
        projector: path.join(modelRoot, files[1].name),
        probe: { home, imageTokens, imageFirst: setup.optimized },
      },
      signal,
    )
    const { child } = transport
    let closed = false,
      requested = false,
      forced = false
    const exit = new Promise<void>(resolve =>
      child.once('close', () => {
        closed = true
        if (!requested) stop.abort(Error('ANALYSIS_EXITED'))
        resolve()
      }),
    )
    let sampling: Promise<void> | undefined
    const observe = () => {
      if (sampling) return sampling
      sampling = (async () => {
        signal.throwIfAborted()
        if (closed || !child.pid) throw Error('ANALYSIS_EXITED')
        const launch = { pid: child.pid, ...transport.launch }
        const sample =
          process.platform === 'darwin'
            ? await readOwnedMacProcessMemory(launch, helperRoot)
            : await readOwnedWindowsProcessMemory(launch)
        resident!.observe(sample.rssBytes, sample.peakRamBytes)
        observations++
        peakBytes = Math.max(peakBytes, sample.peakRamBytes)
        const status = admission.resourceStatus()
        if (status.pressure || status.sample.kind !== 'known') throw Error('ANALYSIS_MEMORY_PRESSURE')
      })()
        .catch(e => {
          stop.abort(e)
          throw e
        })
        .finally(() => {
          sampling = undefined
        })
      return sampling
    }
    const timer = setInterval(() => {
      void observe().catch(() => {})
    }, 1000)
    let result: T
    try {
      await transport.ready.catch(error => { signal.throwIfAborted(); throw error })
      loadMs = performance.now() - start
      await observe()
      resident.setPhase('idle')
      result = await trial(
        {
          modelSha256,
          optimized: setup.optimized,
          invoke: async q => {
            signal.throwIfAborted()
            if (q.input.modelSha256 !== modelSha256 || sha(q.image) !== q.input.inputSha256) {
              stop.abort(Error('ANALYSIS_CHANGED'))
              signal.throwIfAborted()
            }
            const deadline = new AbortController()
            const timer = setTimeout(() => deadline.abort(Error('ANALYSIS_TIMEOUT')), 120000)
            const request = AbortSignal.any([q.signal, signal, deadline.signal])
            const permit = await admission.reserveManagedProbe(request).catch(error => {
              clearTimeout(timer)
              stop.abort(error)
              throw error
            })
            try {
              resident!.setPhase('executing')
              const instruction = setup.optimized ? miniCpmInstruction(q.fields) : undefined
              const payload = await transport.invoke({
                outputContract: q.fields.length === 1 ? contracts?.[q.fields[0]] : undefined,
                systemPrompt: instruction ? '' : q.prompt,
                userPrompt: instruction ?? directions,
                imageDataUrl: 'data:image/png;base64,' + Buffer.from(q.image).toString('base64'),
                maxTokens,
                signal: request,
              })
              await observe()
              return payload
            } catch (e) {
              stop.abort(e)
              throw e
            } finally {
              clearTimeout(timer)
              resident!.setPhase('idle')
              permit.release()
            }
          },
        },
        signal,
      )
      await observe()
      signal.throwIfAborted()
    } finally {
      clearInterval(timer)
      await sampling?.catch(() => {})
      resident.setPhase('releasing')
      requested = true
      if (!closed) child.kill('SIGTERM')
      const hardStop = setTimeout(() => {
        if (!closed) {
          forced = true
          resident?.markUnconfirmed()
          child.kill('SIGKILL')
        }
      }, 3000)
      await exit
      clearTimeout(hardStop)
      await transport.dispose()
    }
    resident.release()
    resident = undefined
    if (forced || admission.resourceStatus().residentBytes !== 0) throw Error('ANALYSIS_RELEASE_FAILED')
    await recheck(binding, modelRoot, files, signal)
    return { identity, modelSha256, initial, limitBytes, peakBytes, observations, loadMs, exited: true, result }
  } finally {
    resident?.release()
    await sampler.stop()
  }
}
