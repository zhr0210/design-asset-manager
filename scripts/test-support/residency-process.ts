import assert from 'node:assert/strict'
import { fork, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { readOwnedMacProcessMemory } from '../../src/main/platform/macos-owned-memory'
import type { ResidencyPermit } from '../../src/main/local-ai-resources/resource-governor'
import { insertCandidate } from '../../src/main/retrieval-workspace/ranking'
import type { Task, WorkerRole } from './local-residency'

const run = promisify(execFile)
const executable = path.resolve('scripts/test-support/residency-worker.mjs')
const directory = path.resolve('build/macos-runtime')
export const controlledEnv = (home: string) => ({
  HOME: home,
  USERPROFILE: home,
  CFFIXED_USER_HOME: home,
  PATH: '/usr/bin:/bin',
  TMPDIR: home,
  XDG_CONFIG_HOME: path.join(home, '.config'),
  XDG_CACHE_HOME: path.join(home, '.cache'),
  INKSCAPE_PROFILE_DIR: path.join(home, 'profile'),
  LANG: 'en_US.UTF-8',
})
export async function createSamples(root: string) {
  const hashes: string[] = []
  for (let group = 0; group < 3; group++) {
    const rgb = [32, 32, 32]
    rgb[group] = 224
    for (let copy = 0; copy < 2; copy++) {
      const block = { create: { width: 48 + copy * 32, height: 72, channels: 3 as const, background: '#eef0f2' } }
      const bytes = await sharp({
        create: { width: 512, height: 320, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } },
      })
        .composite([{ input: block, top: 128, left: 128 + copy * 96 }])
        .png()
        .toBuffer()
      await fs.writeFile(path.join(root, String(2 * group + copy) + '.png'), bytes, { flag: 'wx' })
      hashes.push(createHash('sha256').update(bytes).digest('hex'))
    }
  }
  assert.equal(new Set(hashes).size, 6)
  return hashes
}

export async function swapCounters() {
  try {
    const { stdout } = await run('/usr/bin/vm_stat', [], {
      timeout: 2500,
      maxBuffer: 16384,
      shell: false,
      env: { LANG: 'C' },
    })
    const bytes = Number(/page size of (\d+) bytes/.exec(stdout)?.[1])
    const input = Number(/Swapins:\s*(\d+)\./.exec(stdout)?.[1]) * bytes
    const output = Number(/Swapouts:\s*(\d+)\./.exec(stdout)?.[1]) * bytes
    if (Number.isSafeInteger(input) && Number.isSafeInteger(output) && bytes > 0) return { input, output }
  } catch {}
  return null
}
export function changeInSwap(
  a: Awaited<ReturnType<typeof swapCounters>>,
  b: Awaited<ReturnType<typeof swapCounters>>,
) {
  if (!a || !b || a.input > b.input || a.output > b.output) return null
  return { swapInBytes: b.input - a.input, swapOutBytes: b.output - a.output }
}

type Reply = { logicalBytes: number; dominant?: number; scores?: number[] }
interface Measurement {
  role: WorkerRole
  openedMs: number
  closedMs: number | null
  peakBytes: number | null
  diskReadBytes: number | null
  pageIns: number | null
  logicalBytes: number | null
}
export function measureProcesses(root: string, memory: () => { free: number; total: number }) {
  const live = new Set<() => Promise<{ current: number; peak: number }>>()
  const processes: Measurement[] = []
  let simultaneousBytes = 0,
    peakBoundBytes = 0,
    measurementMs = 0
  async function sample() {
    const start = performance.now()
    const items = await Promise.all(Array.from(live, take => take()))
    measurementMs += performance.now() - start
    simultaneousBytes = Math.max(
      simultaneousBytes,
      items.reduce((sum, item) => sum + item.current, 0),
    )
    peakBoundBytes = Math.max(
      peakBoundBytes,
      items.reduce((sum, item) => sum + item.peak, 0),
    )
  }
  async function start(role: WorkerRole, permit: ResidencyPermit, signal: AbortSignal) {
    const startedAfter = Date.now()
    function launch() {
      try {
        return fork(executable, [role, root], {
          env: controlledEnv(root),
          cwd: root,
          execArgv: [],
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        })
      } catch (err) {
        permit.release()
        throw err
      }
    }
    const child = launch()
    const data: Measurement = {
      role,
      openedMs: performance.now(),
      closedMs: null,
      peakBytes: null,
      diskReadBytes: null,
      pageIns: null,
      logicalBytes: null,
    }
    processes.push(data)
    let pending: ((err: Error) => void) | undefined
    const closed = new Promise<number | null>(resolve =>
      child.once('close', code => {
        data.closedMs = performance.now()
        live.delete(take)
        permit.release()
        pending?.(Error('CONTROLLED_WORKER_EXIT'))
        resolve(code)
      }),
    )
    const fail = () => {
      pending?.(Error('CONTROLLED_WORKER_FAILED'))
    }
    child.on('error', fail)
    const abort = () => {
      if (data.closedMs === null) child.kill('SIGTERM')
    }
    signal.addEventListener('abort', abort, { once: true })
    const startedBefore = Date.now()
    async function take() {
      const current = permit.beginObservation()
      const read = await readOwnedMacProcessMemory({ pid: child.pid!, startedAfter, startedBefore }, directory)
      if (!current()) throw Error('EXPIRED_OBSERVATION')
      permit.observe(read.rssBytes, read.peakRamBytes)
      data.peakBytes = read.peakRamBytes
      data.diskReadBytes = read.diskReadBytes
      data.pageIns = read.pageIns
      return { current: read.rssBytes, peak: read.peakRamBytes }
    }
    function send(request: 'load' | Task): Promise<Reply> {
      signal.throwIfAborted()
      if (!child.connected) throw Error('CONTROLLED_WORKER_EXIT')
      return new Promise((resolve, reject) => {
        const finish = (response: Reply) => {
          pending = undefined
          if (!Number.isSafeInteger(response.logicalBytes) || response.logicalBytes < (data.logicalBytes ?? 0))
            reject(Error('INVALID_READING'))
          else {
            data.logicalBytes = response.logicalBytes
            resolve(response)
          }
        }
        pending = err => {
          pending = undefined
          child.off('message', finish)
          reject(err)
        }
        child.once('message', finish)
        child.send(request, err => {
          if (err) fail()
        })
      })
    }
    async function close() {
      signal.removeEventListener('abort', abort)
      if (data.closedMs === null && child.connected)
        child.send('stop', err => {
          if (err) abort()
        })
      const escalate = setTimeout(() => {
        if (data.closedMs === null) child.kill('SIGKILL')
      }, 3000)
      try {
        const code = await closed
        if (code !== 0) throw Error('CONTROLLED_EXIT_FAILED')
      } finally {
        clearTimeout(escalate)
      }
    }
    try {
      await send('load')
      live.add(take)
      await sample()
    } catch (e) {
      await close().catch(() => {})
      throw e
    }
    return {
      close,
      async run(task: Task) {
        const answer = await send(task)
        await sample()
        if (task.role === 'vision') {
          assert.equal(answer.dominant, Math.floor(task.index / 2))
          return [task.index]
        }
        assert.ok(answer.scores?.length === 6 && answer.scores.every(v => Number.isFinite(v) && v >= 0 && v <= 1))
        const ranked: { id: string; similarity: number }[] = []
        answer.scores.forEach((similarity, index) => insertCandidate(ranked, { id: String(index), similarity }))
        return ranked.slice(0, 2).map(r => Number(r.id))
      },
    }
  }
  return {
    memory,
    start,
    async preview(index: number) {
      const { info } = await sharp(path.join(root, String(index) + '.png'))
        .resize(128)
        .raw()
        .toBuffer({ resolveWithObject: true })
      assert.equal(info.width, 128)
      assert.equal(info.height, 80)
    },
    results() {
      if (live.size || processes.some(row => row.closedMs === null)) throw Error('EXIT_UNCONFIRMED')
      return { processes, simultaneousBytes, peakBoundBytes, measurementMs }
    },
  }
}
