import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevicePolling, type DeviceObservation } from '../src/main/local-ai-resources/device-sampler'
import { createVisualAdmission } from '../src/main/visual-ai/visual-admission'
const GiB = 1024 ** 3
function fixture() {
  let time = 100
  const pending: Array<{ resolve(value: DeviceObservation): void; reject(e: unknown): void }> = []
  const sampler = createDevicePolling({
    now: () => time,
    read: () => new Promise<DeviceObservation>((resolve, reject) => pending.push({ resolve, reject })),
  })
  const admission = createVisualAdmission({
    memory: sampler.memory,
    devices: sampler.read,
    clock: { now: () => time, scheduleTimeout: () => () => {} },
  })
  return {
    pending,
    sampler,
    admission,
    advance: (n: number) => {
      time += n
    },
  }
}
function memory(free: number): DeviceObservation {
  return {
    memory: { free: free * GiB, total: 32 * GiB },
    devices: [
      {
        id: '0:METAL',
        name: 'unified',
        state: 'known',
        topology: 'shared',
        source: 'macos-system',
        freeBytes: free * GiB,
        totalBytes: 32 * GiB,
      },
    ],
  }
}

test('unknown memory, failed reads, expired and time-reversed samples never authorize a new heavy model', async () => {
  const f = fixture()
  const ok = () => f.admission.canAdmitModel({ ramBytes: GiB, gpuBytes: {} })
  assert.equal(ok(), false)
  const sample = f.sampler.refresh()
  f.pending.shift()!.resolve(memory(20))
  await sample
  assert.equal(ok(), true)
  const failure = f.sampler.refresh()
  f.pending.shift()!.reject(Error('unsupported'))
  await failure
  assert.equal(ok(), false)
  assert.equal(f.admission.resourceStatus().sample.kind, 'unknown')
  assert.equal(f.sampler.read()[0].freeBytes, null)
  const next = f.sampler.refresh()
  f.pending.shift()!.resolve(memory(20))
  await next
  f.advance(5000)
  assert.equal(ok(), false)
  assert.notEqual(f.sampler.read()[0].state, 'known')
  f.advance(-5001)
  assert.equal(ok(), false)
  await f.sampler.stop()
})

test('suspend invalidates the running sample, wake reads again and a late reply cannot restore pre-sleep headroom', async () => {
  const f = fixture()
  const old = f.sampler.refresh()
  const prior = f.pending.shift()!
  f.sampler.suspend()
  await f.sampler.refresh()
  assert.equal(f.pending.length, 0)
  const fresh = f.sampler.resume()
  assert.equal(f.pending.length, 1)
  assert.equal(f.admission.resourceStatus().sample.kind, 'unknown')
  f.pending.shift()!.resolve(memory(6))
  await fresh
  prior.resolve(memory(24))
  await old
  assert.equal(f.admission.resourceStatus().sample.freeRamBytes, 6 * GiB)
  assert.equal(f.sampler.read()[0].freeBytes, 6 * GiB)
  assert.equal(f.admission.canAdmitModel({ ramBytes: 8 * GiB, gpuBytes: {} }), false)
  const finishing = f.sampler.refresh()
  const stopped = f.sampler.stop()
  f.pending.shift()!.resolve(memory(30))
  await Promise.all([finishing, stopped])
  await f.sampler.resume()
  assert.equal(f.pending.length, 0)
  assert.equal(f.admission.resourceStatus().sample.kind, 'unknown')
})

test('a delayed OS query is dated at launch and a wake without a suspend event still invalidates it', async () => {
  const f = fixture()
  const slow = f.sampler.refresh()
  f.advance(5100)
  f.pending.shift()!.resolve(memory(24))
  await slow
  assert.equal(f.admission.resourceStatus().sample.kind, 'unknown')
  const before = f.sampler.refresh()
  const after = f.sampler.resume()
  assert.equal(f.pending.length, 2)
  f.pending.shift()!.resolve(memory(22))
  await before
  assert.equal(f.admission.resourceStatus().sample.kind, 'unknown')
  f.pending.shift()!.resolve(memory(18))
  await after
  assert.equal(f.admission.resourceStatus().sample.freeRamBytes, 18 * GiB)
  await f.sampler.stop()
})

test('stale pressure, clock rollback and adapter throws stay unavailable until another successful poll', async () => {
  const f = fixture()
  const read = f.sampler.refresh()
  f.pending.shift()!.resolve(memory(20))
  await read
  f.advance(5000)
  assert.equal(f.sampler.memory().total, 0)
  f.advance(-4999)
  assert.equal(f.sampler.memory().total, 0)
  await f.sampler.stop()
  const broken = createDevicePolling({
    now: () => 0,
    read() {
      throw Error('unsupported')
    },
  })
  await broken.refresh()
  await broken.refresh()
  assert.equal(broken.memory().total, 0)
  await broken.stop()
})

test('local work queued before the first device observation wakes without a timer tick', async () => {
  const { EventEmitter } = await import('node:events')
  const { bindDevicePower } = await import('../src/main/local-ai-resources/device-sampler')
  const f = fixture()
  const sample = f.sampler.refresh()
  const detach = bindDevicePower(new EventEmitter(), f.sampler, f.admission)
  const waiting = f.admission.reserveLocalWork('index', 1024, new AbortController().signal)
  assert.equal(f.admission.inspect().waiting, 1)
  f.pending.shift()!.resolve(memory(16))
  await sample
  assert.equal(f.admission.inspect().waiting, 0)
  const permit = await waiting
  permit.release()
  detach()
  await f.sampler.stop()
})

test('repeated system wake never resumes a library hold, resurrects cancellation, or reuses a pending sample', async () => {
  const { EventEmitter } = await import('node:events')
  const { bindDevicePower } = await import('../src/main/local-ai-resources/device-sampler')
  const f = fixture(),
    power = new EventEmitter()
  const detach = bindDevicePower(power, f.sampler, f.admission)
  const first = f.sampler.refresh()
  f.pending.shift()!.resolve(memory(18))
  await first
  const controller = new AbortController(),
    signal = new AbortController().signal
  const owner = f.admission.reserveResident('retrieval-runtime', 4 * GiB, signal)
  owner.observe(3 * GiB)
  const active = await f.admission.reserveManagedProbe(signal)
  const cancelled = f.admission.reserveLocalWork('retrieval', 128, controller.signal)
  const waiting = f.admission.reserveLocalWork('retrieval', 128, signal)
  power.emit('suspend')
  controller.abort()
  await assert.rejects(cancelled, /CANCELLED/)
  active.release()
  assert.equal(f.admission.inspect().waiting, 1)
  assert.equal(f.admission.resourceStatus().sample.kind, 'unknown')
  power.emit('resume')
  const old = f.sampler.refresh()
  power.emit('suspend')
  f.pending.shift()!.resolve(memory(18))
  await old
  assert.equal(f.admission.inspect().waiting, 1)
  assert.equal(f.admission.resourceStatus().sample.kind, 'unknown')
  f.advance(60000)
  power.emit('resume')
  const fresh = f.sampler.refresh()
  f.pending.shift()!.resolve(memory(16))
  await fresh
  const permit = await waiting
  assert.equal(f.admission.resourceStatus().work.active, 'retrieval')
  assert.equal(f.admission.resourceStatus().pressure, true)
  assert.equal(f.admission.resourceStatus().residentBytes, 4 * GiB)
  permit.release()
  owner.release()
  f.admission.suspend()
  power.emit('resume')
  const other = f.sampler.refresh()
  f.pending.shift()!.resolve(memory(20))
  await other
  assert.equal(f.admission.inspect().accepting, false)
  f.admission.resume()
  assert.equal(f.admission.inspect().waiting, 0)
  detach()
  assert.equal(power.listenerCount('suspend') + power.listenerCount('resume'), 0)
  await f.sampler.stop()
})
