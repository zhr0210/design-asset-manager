import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { changeInSwap, measureProcesses } from './test-support/residency-process'
import path from 'node:path'
import { readOwnedMacProcessMemory } from '../src/main/platform/macos-owned-memory'

const directory = path.resolve('build/macos-runtime')
await test(
  'owned-process disk reads, page-ins and peak footprint are separate measured counters, scoped to one launch',
  {
    skip:
      process.platform !== 'darwin' || !existsSync(path.join(directory, 'owned-memory'))
        ? 'build:macos-runtime required'
        : false,
  },
  async () => {
    const startedAfter = Date.now()
    const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] })
    const closed = once(child, 'close')
    try {
      await once(child, 'spawn')
      const launch = { pid: child.pid!, startedAfter, startedBefore: Date.now() }
      const first = await readOwnedMacProcessMemory(launch, directory)
      const second = await readOwnedMacProcessMemory(launch, directory)
      assert.ok(Number.isSafeInteger(first.diskReadBytes) && first.diskReadBytes >= 0)
      assert.ok(Number.isSafeInteger(first.pageIns) && first.pageIns >= 0)
      assert.ok(second.diskReadBytes >= first.diskReadBytes && second.pageIns >= first.pageIns)
      assert.ok(second.peakRamBytes >= second.rssBytes && second.peakRamBytes >= first.peakRamBytes)
      await assert.rejects(
        readOwnedMacProcessMemory({ ...launch, startedBefore: startedAfter - 1 }, directory),
        /OBSERVATION_INVALID/,
      )
      await assert.rejects(
        readOwnedMacProcessMemory(
          { ...launch, startedAfter: startedAfter + 3000, startedBefore: startedAfter + 3001 },
          directory,
        ),
        /OBSERVATION_INVALID/,
      )
    } finally {
      child.stdin.end()
      await closed
    }
  },
)

import { exerciseLoad, type Strategy, type Task, type WorkerRole } from './test-support/local-residency'

function fixture() {
  const open = new Set<WorkerRole>()
  const executed: Task[] = []
  let peak = 0
  const profiles = {
    memory: () => ({ free: 16 * 1024 ** 3, total: 32 * 1024 ** 3 }),
    preview: async () => {},
    async start(role: WorkerRole, permit: { release(): void }) {
      assert.equal(open.has(role), false)
      open.add(role)
      peak = Math.max(peak, open.size)
      return {
        async run(task: Task) {
          executed.push(task)
          return task.role === 'vision' ? [task.index] : [task.index & ~1, (task.index & ~1) + 1]
        },
        async close() {
          assert.equal(open.delete(role), true)
          permit.release()
        },
      }
    },
  }
  return { profiles, open, peak: () => peak, executed }
}
for (const strategy of ['reuse', 'immediate', 'pressure', 'both'] as const) {
  await test(
    'residency: ' + strategy + ' protects user work, fair dispatch, cancellation, results and physical release',
    async () => {
      const f = fixture()
      const round = await exerciseLoad(strategy, f.profiles)
      assert.equal(f.open.size, 0)
      assert.equal(f.peak(), strategy === 'both' ? 2 : 1)
      const loads: Record<Strategy, number> = { reuse: 7, immediate: 12, pressure: 9, both: 2 }
      assert.equal(round.launches.length, loads[strategy])
      assert.equal(round.closes.length, loads[strategy])
      assert.equal(round.cancelled, 3)
      assert.equal(round.previews, 3)
      assert.equal(round.pressureEvents, strategy === 'pressure' ? 2 : 0)
      assert.deepEqual(round.committed, [0, 1, 2, 3, 4, 5])
      assert.deepEqual(
        round.queries.map(q => q.final),
        [
          [0, 1],
          [0, 1],
          [2, 3],
          [2, 3],
          [4, 5],
          [4, 5],
        ],
      )
      assert.ok(round.queries.every(q => q.initial.length === 2 && q.finalMs !== null && q.firstMs <= q.finalMs))
      assert.equal(f.executed.length, 12)
      for (const base of [0, 4, 8])
        assert.deepEqual(
          f.executed.slice(base, base + 4).map(t => t.role),
          ['vision', 'retrieval', 'retrieval', 'vision'],
        )
    },
  )
}
for (const vision of [true, false])
  for (const retrieval of [true, false]) {
    await test('ability isolation vision=' + vision + ' retrieval=' + retrieval, async () => {
      const f = fixture()
      const round = await exerciseLoad('reuse', f.profiles, { vision, retrieval })
      assert.equal(round.committed.length, vision ? 6 : 0)
      assert.equal(round.queries.length, 6)
      assert.equal(round.queries.filter(q => q.finalMs !== null).length, retrieval ? 6 : 0)
      assert.ok(round.queries.every(q => q.initial.length === 2))
      assert.equal(f.executed.length, 6 * (+vision + +retrieval))
      assert.equal(round.previews, 3)
      assert.equal(f.open.size, 0)
    })
  }

await test('a failed worker never produces an invented measurement or leaves the peer resident', async () => {
  const f = fixture(),
    { start } = f.profiles
  await assert.rejects(
    exerciseLoad('both', {
      ...f.profiles,
      async start(role, permit) {
        const worker = await start(role, permit)
        if (role === 'retrieval')
          worker.run = async () => {
            throw Error('CONTROLLED_PROCESS_FAILURE')
          }
        return worker
      },
    }),
    /CONTROLLED_PROCESS_FAILURE/,
  )
  assert.equal(f.open.size, 0)
})
await test('an unconfirmed stop blocks switching to another process', async () => {
  const f = fixture(),
    { start } = f.profiles
  await assert.rejects(
    exerciseLoad('reuse', {
      ...f.profiles,
      async start(role, permit) {
        const worker = await start(role, permit)
        worker.close = async () => {}
        return worker
      },
    }),
    /EXIT_UNCONFIRMED/,
  )
  assert.equal(f.peak(), 1)
  assert.equal(f.executed.length, 1)
})

await test('unknown or reset swap counters cannot prove an absence of swapping', () => {
  const first = { input: 32768, output: 65536 }
  assert.equal(changeInSwap(null, first), null)
  assert.equal(changeInSwap(first, null), null)
  assert.equal(changeInSwap(first, { ...first, input: 16384 }), null)
  assert.equal(changeInSwap(first, { ...first, output: 49152 }), null)
  assert.deepEqual(changeInSwap(first, { input: 32768, output: 81920 }), { swapInBytes: 0, swapOutBytes: 16384 })
})
await test('a real worker that fails before reporting ready is reaped without publishing a result', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dam-control-no-png-'))
  try {
    const probe = measureProcesses(root, fixture().profiles.memory)
    await assert.rejects(
      exerciseLoad('both', { ...probe, preview: async () => {} }, { vision: false, retrieval: true }),
      /CONTROLLED_WORKER_EXIT/,
    )
    const { processes } = probe.results()
    assert.equal(processes.length, 1)
    assert.ok(processes[0].closedMs !== null)
    assert.equal(processes[0].logicalBytes, null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
