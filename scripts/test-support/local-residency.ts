import assert from 'node:assert/strict'
import { projectAssetDiscovery } from '../../src/shared/workflows/asset-discovery.workflow'
import {
  createLocalAiResourceGovernor,
  type ResidencyPermit,
} from '../../src/main/local-ai-resources/resource-governor'
import { VISUAL_ADMISSION_PROFILE } from '../../src/main/visual-ai/visual-admission'
import { systemVisualAiClock } from '../../src/main/visual-ai/visual-ai-clock'

export type Strategy = 'reuse' | 'immediate' | 'pressure' | 'both'
export type WorkerRole = 'vision' | 'retrieval'
export type Task = { role: 'vision'; index: number } | { role: 'retrieval'; index: number; text: string }
export const posters = [
  ['红色海报', 'red poster'],
  ['绿色海报', 'green poster'],
  ['蓝色海报', 'blue poster'],
] as const
const library = posters.flatMap(([title, english], group) =>
  [0, 1].map(copy => ({
    id: String(group * 2 + copy),
    title,
    fileName: english + '.png',
    fileType: 'png',
  })),
)
interface Query {
  text: string
  initial: number[]
  firstMs: number
  final: number[] | null
  finalMs: number | null
}
interface Worker {
  run(task: Task): Promise<number[]>
  close(): Promise<void>
}
interface Probe {
  memory(): { free: number; total: number }
  start(role: WorkerRole, permit: ResidencyPermit, signal: AbortSignal): Promise<Worker>
  preview(index: number): Promise<void>
}
const MiB = 1024 ** 2
const roles = ['vision', 'retrieval'] as const
const owner = (role: WorkerRole) => (role === 'vision' ? 'managed-vision:development-sample' : 'retrieval-runtime')
export async function exerciseLoad(
  strategy: Strategy,
  probe: Probe,
  capabilities = { vision: true, retrieval: true },
) {
  const started = performance.now()
  const controller = new AbortController()
  const deadline = setTimeout(() => controller.abort(Error('MEASUREMENT_TIMEOUT')), 60000)
  const { signal } = controller
  let pressure = false,
    offset = 0
  const governor = createLocalAiResourceGovernor({
    capacity: VISUAL_ADMISSION_PROFILE,
    memory: () => {
      const value = probe.memory()
      return pressure ? { ...value, free: 0 } : value
    },
    clock: { ...systemVisualAiClock, now: () => Date.now() + offset },
  })
  const workers = new Map<WorkerRole, { permit: ResidencyPermit; worker: Worker }>()
  const launches: { role: WorkerRole; loadMs: number }[] = [],
    closes: { role: WorkerRole; closeMs: number }[] = []
  const queries: Query[] = [],
    committed: number[] = [],
    waiting: { role: WorkerRole; waitMs: number }[] = []
  let cancelled = 0,
    pressureEvents = 0,
    previews = 0
  const close = async (role: WorkerRole) => {
    const item = workers.get(role)
    if (!item) return
    const start = performance.now()
    item.permit.setPhase('releasing')
    await item.worker.close()
    if (governor.resourceStatus().residents.some(r => r.owner === owner(role))) {
      item.permit.markUnconfirmed()
      throw Error('EXIT_UNCONFIRMED')
    }
    closes.push({ role, closeMs: performance.now() - start })
    workers.delete(role)
  }
  async function start(role: WorkerRole) {
    const current = workers.get(role)
    if (current) return current
    if (strategy !== 'both') await close(role === 'vision' ? 'retrieval' : 'vision')
    signal.throwIfAborted()
    const permit = governor.reserveResident(owner(role), 256 * MiB, signal)
    const boot = performance.now()
    const worker = await probe.start(role, permit, signal)
    launches.push({ role, loadMs: performance.now() - boot })
    workers.set(role, { permit, worker })
    return { permit, worker }
  }
  async function run(task: Task) {
    const sent = performance.now()
    let entry: Query | undefined
    if (task.role === 'retrieval') {
      const initial = projectAssetDiscovery({ assets: library, query: task.text })
        .matches.slice(0, 2)
        .map(row => Number(row.asset.id))
      assert.deepEqual(initial, [task.index & ~1, (task.index & ~1) + 1])
      entry = { text: task.text, initial, firstMs: performance.now() - sent, final: null, finalMs: null }
      queries.push(entry)
    }
    if (!capabilities[task.role]) return
    const permit =
      task.role === 'vision'
        ? await governor.acquire('combined', 8 * MiB, signal, 64 * MiB, 'background')
        : await governor.acquire('retrieval', 64 * MiB, signal, 0, 'foreground')
    try {
      signal.throwIfAborted()
      waiting.push({ role: task.role, waitMs: performance.now() - sent })
      const instance = await start(task.role)
      instance.permit.setPhase('executing')
      const result = await instance.worker.run(task)
      signal.throwIfAborted()
      if (entry) {
        assert.deepEqual(result, entry.initial)
        entry.final = result
        entry.finalMs = performance.now() - sent
      } else {
        assert.deepEqual(result, [task.index])
        assert.ok(!committed.includes(task.index))
        committed.push(task.index)
      }
      instance.permit.setPhase('idle')
      if (strategy === 'immediate') await close(task.role)
    } catch (err) {
      controller.abort(err)
      throw err
    } finally {
      permit.release()
    }
  }
  async function preview(index: number) {
    const permit = await governor.acquire('combined', 8 * MiB, signal)
    try {
      await probe.preview(index)
      previews++
    } finally {
      permit.release()
    }
  }
  async function cancelPending() {
    const closed = new AbortController()
    const pending = governor.acquire('retrieval', MiB, closed.signal)
    closed.abort()
    await assert.rejects(pending, /CANCELLED/)
    cancelled++
  }
  const closeAll = async () => {
    const settled = await Promise.allSettled(roles.map(close))
    const failure = settled.find(r => r.status === 'rejected')
    if (failure) throw failure.reason
  }
  try {
    if (governor.resourceStatus().reason || governor.resourceStatus().pressure) throw Error('RESOURCE_NOT_READY')
    for (const [group, terms] of posters.entries()) {
      const i = group * 2
      const jobs = [
        run({ role: 'vision', index: i }),
        run({ role: 'vision', index: i + 1 }),
        run({ role: 'retrieval', index: i, text: terms[0] }),
        run({ role: 'retrieval', index: i + 1, text: terms[1] }),
      ]
      if (capabilities.vision || capabilities.retrieval) jobs.push(cancelPending())
      jobs.push(preview(i))
      const done = await Promise.allSettled(jobs)
      signal.throwIfAborted()
      const failed = done.find(entry => entry.status === 'rejected')
      if (failed) throw failed.reason
      assert.equal(governor.resourceStatus().waiting, 0)
      if (strategy === 'pressure' && group < 2) {
        pressure = true
        assert.ok(governor.resourceStatus().pressure)
        await closeAll()
        pressure = false
        assert.ok(governor.resourceStatus().pressure)
        offset += 10000
        if (governor.resourceStatus().pressure) throw Error('RESOURCE_NOT_RECOVERED')
        pressureEvents++
      }
    }
  } finally {
    clearTimeout(deadline)
    await closeAll()
  }
  const status = governor.resourceStatus()
  assert.equal(
    status.residentBytes + status.materialBytes + status.computeBytes + status.waiting + status.requests,
    0,
  )
  return {
    strategy,
    capabilities,
    elapsedMs: performance.now() - started,
    launches,
    closes,
    waiting,
    queries,
    committed,
    previews,
    cancelled,
    pressureEvents,
  }
}
