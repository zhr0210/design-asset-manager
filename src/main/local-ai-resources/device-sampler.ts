import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import os from 'node:os'
import type { VisualAdmission } from '../visual-ai/visual-admission'
import type { AiDeviceResourceSample } from '../../shared/contracts/local-ai-resources.contract'

const run = promisify(execFile)
const unknownMemory = { free: 0, total: 0 }
const readMemory = () => ({ free: os.freemem(), total: os.totalmem() })
type Device = Omit<AiDeviceResourceSample, 'sampledAt'>
export interface DeviceObservation {
  memory: { free: number; total: number }
  devices: Device[]
}

export function createDevicePolling(deps: { now(): number; read(): Promise<DeviceObservation> }) {
  let epoch = 0,
    sleeping = false,
    stopped = false,
    expired = false
  let memory = unknownMemory,
    sampledAt: number | null = null,
    devices: Device[] = []
  const pending = new Map<number, Promise<void>>()
  function valid() {
    const age = sampledAt === null ? Infinity : deps.now() - sampledAt
    if (!(age >= 0 && age < 5000)) expired = true
    return !expired
  }
  const invalidate = () => {
    epoch++
    sampledAt = null
    memory = unknownMemory
  }
  function refresh() {
    if (stopped || sleeping) return Promise.resolve()
    const existing = pending.get(epoch)
    if (existing) return existing
    const generation = epoch,
      start = deps.now()
    const task = (async () => deps.read())()
      .then(value => {
        if (generation !== epoch) return
        memory = value.memory
        devices = value.devices
        sampledAt = start
        expired = false
      })
      .catch(() => {
        if (generation === epoch) {
          memory = unknownMemory
          sampledAt = null
        }
      })
      .finally(() => {
        pending.delete(generation)
      })
    pending.set(generation, task)
    return task
  }
  return {
    refresh,
    memory: () => ({ ...(valid() ? memory : unknownMemory) }),
    read(): AiDeviceResourceSample[] {
      const current = valid()
      return devices.map(device => ({
        ...device,
        sampledAt,
        ...(current
          ? {}
          : { state: sampledAt === null ? ('unknown' as const) : ('stale' as const), freeBytes: null }),
      }))
    },
    suspend() {
      sleeping = true
      invalidate()
    },
    resume() {
      sleeping = false
      invalidate()
      return refresh()
    },
    async stop() {
      stopped = true
      invalidate()
      await Promise.all(pending.values())
    },
  }
}

async function windowsDevices() {
  const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'nvidia-smi.exe')
  const { stdout } = await run(
    executable,
    [
      '--query-gpu=index,uuid,name,memory.total,memory.free,driver_version,compute_cap',
      '--format=csv,noheader,nounits',
    ],
    { windowsHide: true, shell: false, timeout: 2000, maxBuffer: 8192 },
  )
  const devices: Device[] = []
  for (const line of stdout.trim().split(/\r?\n/).slice(0, 16)) {
    const [index, uuid, name, total, free, driver, cc] = line.split(',').map(value => value.trim())
    if (!/^\d{1,2}$/.test(index ?? '') || !/^GPU-[a-f0-9-]{36}$/i.test(uuid ?? '') || !name || name.length > 120)
      continue
    const totalBytes = Math.floor(Number(total) * 1024 ** 2),
      freeBytes = Math.floor(Number(free) * 1024 ** 2)
    const known =
      Number.isSafeInteger(totalBytes) &&
      totalBytes > 0 &&
      Number.isSafeInteger(freeBytes) &&
      freeBytes >= 0 &&
      freeBytes <= totalBytes
    devices.push({
      id: index + ':' + uuid,
      name,
      topology: 'dedicated',
      source: 'nvidia-smi',
      state: known ? 'known' : 'unknown',
      totalBytes: known ? totalBytes : null,
      freeBytes: known ? freeBytes : null,
      driver: /^\d+(?:\.\d+)+$/.test(driver ?? '') ? driver : undefined,
      computeCapability: /^\d+\.\d+$/.test(cc ?? '') ? cc : undefined,
    })
  }
  return devices
}

/** Fixed, bounded OS queries. Only the display model and memory measurements are retained. */
export function createLocalAiDeviceSampler() {
  let metalName: string | undefined
  const polling = createDevicePolling({
    now: Date.now,
    async read() {
      if (process.platform === 'darwin') {
        const { stdout } = await run('/usr/bin/memory_pressure', ['-Q'], {
          timeout: 2000,
          maxBuffer: 8192,
          shell: false,
        })
        const value = /System-wide memory free percentage:\s*(\d+)%/.exec(stdout)?.[1]
        if (value === undefined || Number(value) > 100) throw Error('AI_MEMORY_UNKNOWN')
        const total = os.totalmem(),
          free = Math.floor((total * Number(value)) / 100)
        return {
          memory: { free, total },
          devices: metalName
            ? [
                {
                  id: '0:METAL',
                  name: metalName,
                  topology: 'shared',
                  source: 'macos-system',
                  state: 'known',
                  totalBytes: total,
                  freeBytes: free,
                  driver: os.release(),
                },
              ]
            : [],
        }
      }
      const devices = process.platform === 'win32' ? await windowsDevices().catch(() => []) : []
      return { memory: readMemory(), devices }
    },
  })
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    execFile(
      '/usr/sbin/system_profiler',
      ['SPDisplaysDataType', '-json'],
      { timeout: 5000, maxBuffer: 65536, shell: false },
      (error, stdout) => {
        if (error) return
        try {
          const display = JSON.parse(stdout).SPDisplaysDataType?.find(
            (v: any) => v.sppci_model && (v.spdisplays_metal || v.spdisplays_mtlgpufamilysupport),
          )
          if (display && /^Apple /.test(display.sppci_model)) {
            metalName = String(display.sppci_model).slice(0, 120)
            void polling.refresh()
          }
        } catch {
          /* CPU availability does not require an identified GPU. */
        }
      },
    )
  }
  void polling.refresh()
  const timer = setInterval(() => {
    void polling.refresh()
  }, 2000)
  timer.unref?.()
  return {
    ...polling,
    async stop() {
      clearInterval(timer)
      await polling.stop()
    },
  }
}

type DevicePower = {
  on(event: 'suspend' | 'resume', callback: () => void): unknown
  off(event: 'suspend' | 'resume', callback: () => void): unknown
}

export function bindDevicePower(
  power: DevicePower,
  sampler: ReturnType<typeof createDevicePolling> | undefined,
  admission: Pick<VisualAdmission, 'invalidateDeviceObservations' | 'resourceSampled'>,
) {
  let epoch = 0
  void sampler?.refresh().then(() => {
    if (epoch === 0) admission.resourceSampled()
  })
  const suspend = () => {
    epoch++
    sampler?.suspend()
    admission.invalidateDeviceObservations(true)
  }
  const resume = () => {
    const generation = ++epoch
    const fresh = sampler?.resume()
    // Device availability is independent of holds during library maintenance.
    admission.invalidateDeviceObservations()
    void fresh?.then(() => {
      if (generation === epoch) admission.resourceSampled()
    })
  }
  power.on('suspend', suspend)
  power.on('resume', resume)
  return () => {
    epoch++
    power.off('suspend', suspend)
    power.off('resume', resume)
  }
}
