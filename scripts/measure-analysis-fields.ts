import { readFile, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { analysisPanel, sha } from './test-support/analysis-panel'
import { profiles, parseProbeArguments, withLocalGguf, type TrialEngine } from './test-support/analysis-gguf'
import { controlResponse, measurePanel, recipe, trialOrder } from './test-support/analysis-probe'

const stop = new AbortController()
const cancel = () => stop.abort()
process.once('SIGTERM', cancel)
process.once('SIGINT', cancel)
const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(60 * 60 * 1000)])
const protocolSha256 = '4eaa75890a5f91685f66a666988f85b7e8fd8af1df872153d0b7b9d1f1ae1b48'
const limits = {
  releaseQualified: false,
  activeBindingChanged: false,
  existingBaseline: null,
  independentHoldout: null,
  dedicatedOcr: null,
  humanReview: null,
}

async function run() {
  const setup = parseProbeArguments(process.argv.slice(3))
  if (sha(await readFile('docs/checkpoints/issue-37-20261213/analysis-protocol.md')) !== protocolSha256)
    throw Error('ANALYSIS_PROTOCOL_CHANGED')
  if (setup.kind === 'not-configured')
    return {
      state: 'NOT_RUN',
      ...limits,
      profiles,
      message: '尚未指定本机已有的权重、视觉投影和运行器压缩包。未加载模型。使用 --controlled 可核对合成调度。',
    }
  const fine = setup.kind === 'local' && setup.mode === 'fine'
  const panel = await analysisPanel(fine ? 4096 : 1024)
  const originals = setup.kind === 'local' && setup.optimized ? await analysisPanel(4096) : undefined
  const order = setup.kind === 'controlled' || setup.mode === 'paired' ? trialOrder() : ['A', 'A', 'A']
  const trial = async (engine: TrialEngine, signal: AbortSignal) => {
    const runs = []
    for (const side of order) {
      const result = await measurePanel(panel, {
        ...engine,
        originals,
        signal,
        combined: side === 'B',
        fields: fine ? ['text'] : undefined,
      })
      runs.push(result)
      if (
        result.samples.some(s =>
          s.results.some(r => ['unknown', 'stale', 'cancelled', 'unavailable'].includes(r.status)),
        )
      )
        break
    }
    const styles =
      fine || runs.length !== order.length
        ? null
        : await measurePanel(panel, { ...engine, signal, combined: false, fields: ['style'] })
    return { runs, styles }
  }
  const base = {
    ...limits,
    protocolSha256,
    recipe,
    order,
    partition: 'development',
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    cpu: os.cpus()[0]?.model ?? null,
    ramBytes: os.totalmem(),
    samples: panel.map(({ image: _, ...item }) => item),
  }
  if (setup.kind === 'controlled')
    return {
      ...base,
      state: 'CONTROL_ONLY',
      loadMs: null,
      peakBytes: null,
      result: await trial({ modelSha256: sha('fixed-response-not-a-model'), invoke: controlResponse }, signal),
    }
  const home = await mkdtemp(path.join(os.tmpdir(), 'dam-analysis-'))
  try {
    const measured = await withLocalGguf(setup, home, signal, trial)
    return { ...base, state: 'DEVELOPMENT_ONLY', ...measured }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

try {
  console.log(JSON.stringify(await run()))
} catch (e) {
  const code =
    e instanceof Error && /^(ANALYSIS|PROBE|MODEL|NATIVE|LOCAL|AI)_[A-Z_]+$/.test(e.message)
      ? e.message
      : signal.aborted
        ? 'ANALYSIS_CANCELLED'
        : (e as NodeJS.ErrnoException).code === 'ENOENT'
          ? 'ANALYSIS_PREREQUISITE_MISSING'
          : 'ANALYSIS_FAILED'
  console.error(JSON.stringify({ state: 'FAILED', ...limits, code }))
  process.exitCode = 1
} finally {
  process.removeListener('SIGTERM', cancel)
  process.removeListener('SIGINT', cancel)
}
