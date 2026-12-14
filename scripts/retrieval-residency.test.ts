import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { createVisualAdmission } from '../src/main/visual-ai/visual-admission'
import {
  createRetrievalModelLibrary,
  type RetrievalArtifact,
  RETRIEVAL_RESIDENT_BYTES,
} from '../src/main/retrieval-workspace/retrieval-model-library'
import { createRetrievalRuntime } from '../src/main/retrieval-workspace/retrieval-runtime'

const GiB = 1024 ** 3
const python = '/usr/bin/python3'
const fixtureWorker = `import json,sys,os
with open(os.path.join(sys.argv[1],"events"),"a") as log:
    log.write("launch\\n")
    log.flush()
    print(json.dumps({"kind":"loaded","loadMs":1,"dimension":768,"metrics":{"rssBytes":2097152,"peakRamBytes":3145728}}),flush=True)
    for line in sys.stdin:
        msg=json.loads(line)
        if msg["kind"]=="stop":
            log.write("stop\\n")
            break
        rows=msg[msg["kind"]]
        vectors=[]
        for i in range(len(rows)):
            v=[0]*768
            v[i]=1
            vectors.append(v)
        print(json.dumps({"kind":"result","vectors":vectors,"id":msg["id"]}),flush=True)
`
const tick = () => new Promise<void>(resolve => setImmediate(resolve))
async function fixture() {
  let free = 24,
    now = Date.now()
  const database = new Database(':memory:')
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dam-controlled-lifetime-'))
  const runner = path.join(root, 'synthetic.py')
  const local = path.join(root, 'bin', 'python3')
  await fs.mkdir(path.dirname(local))
  const interpreter = execFileSync(python, ['-I', '-B', '-c', 'import sys;print(sys.executable)'], {
    encoding: 'utf8',
  }).trim()
  await fs.symlink(interpreter, local)
  await fs.writeFile(runner, fixtureWorker)
  await fs.mkdir(path.join(root, 'retrieval_probe'))
  for (const name of ['flag.jpg', 'astronaut.jpg'])
    await fs.copyFile(path.join('ai-service/tools/retrieval_probe', name), path.join(root, 'retrieval_probe', name))
  for (const pkg of ['torch', 'transformers', 'numpy', 'pillow', 'tokenizers', 'psutil']) {
    const dir = path.join(root, 'lib/python3.11/site-packages', pkg + '-fixture.dist-info')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'RECORD'), 'synthetic')
  }
  const admission = createVisualAdmission({
    memory: () => ({ free: free * GiB, total: 32 * GiB }),
    clock: { now: () => now, scheduleTimeout: () => () => {} },
  })
  const models = createRetrievalModelLibrary({
    root,
    database,
    admission,
    fetch: async () => {
      throw Error('NO_NETWORK')
    },
    changed() {},
  })
  const artifact: RetrievalArtifact = {
    id: 'controlled',
    directory: root,
    qualification: null,
    artifactFingerprint: 'a'.repeat(64),
    release: { files: [], license: 'apache-2.0', bytes: 0, repository: 'synthetic', revision: '1'.repeat(40) },
  }
  database
    .prepare('INSERT INTO retrieval_models VALUES(?,?)')
    .run(artifact.id, JSON.stringify({ ...artifact, trusted: true, lastSourceCheck: 0 }))
  models.resolve = async () => ({ ...artifact })
  const runtime = createRetrievalRuntime({
    database,
    runner,
    models,
    admission,
    selectPython: async () => local,
    changed() {},
  })
  await runtime.selectRuntime()
  return {
    runtime,
    models,
    admission,
    events: async () =>
      fs.readFile(path.join(root, 'events'), 'utf8').catch(e => {
        if (e.code === 'ENOENT') return ''
        throw e
      }),
    setFree: (gib: number) => {
      free = gib
      admission.resourceStatus()
    },
    advance: (ms: number) => {
      now += ms
      admission.resourceSampled()
    },
    close: async () => {
      await runtime.suspendAndDrain()
      database.close()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}
const options = { skip: !existsSync(python) && 'requires the local stdlib test process', timeout: 12000 }

await test(
  'pressure may release idle retrieval weights while the next batch waits and may not replay a cancelled batch',
  options,
  async () => {
    const f = await fixture()
    const stop = new AbortController()
    try {
      await f.runtime.verifyUse('controlled')
      assert.equal(f.runtime.status().state, 'ready')
      assert.equal(f.admission.resourceStatus().residentBytes, RETRIEVAL_RESIDENT_BYTES)
      f.setFree(2)
      const query = f.runtime.embedTexts(['蓝色海报'], stop.signal, 'background').then(
        () => 'unexpected',
        e => e.message,
      )
      assert.equal(f.admission.resourceStatus().waiting, 1)
      await f.runtime.rebalance()
      assert.equal(f.admission.resourceStatus().residentBytes, 0, 'a queued request does not own the idle process')
      assert.equal(f.admission.resourceStatus().waiting, 1)
      assert.equal(await f.events(), 'launch\nstop\n')
      stop.abort()
      assert.match(await query, /CANCELLED/)
      f.setFree(24)
      f.advance(10000)
      assert.equal(f.admission.resourceStatus().requests, 0)
      assert.equal(await f.events(), 'launch\nstop\n')
      const match = await f.runtime.embedTexts(['poster'], new AbortController().signal)
      assert.equal(match.vectors[0][0], 1)
      assert.equal(await f.events(), 'launch\nstop\nlaunch\n')
    } finally {
      stop.abort()
      await f.close()
    }
  },
)

await test(
  'validation waits for the shared slot before starting a process and drains on library switch',
  options,
  async () => {
    const f = await fixture()
    const permit = await f.admission.reserveManagedProbe(new AbortController().signal)
    const task = f.runtime.verifyUse('controlled').then(
      () => 'unexpected',
      e => e.message,
    )
    try {
      const deadline = Date.now() + 3000
      while (!f.admission.resourceStatus().waiting && Date.now() < deadline) await tick()
      assert.equal(f.admission.resourceStatus().waiting, 1)
      assert.equal(await f.events(), '', 'loading must not precede execution admission')
      assert.equal(f.admission.resourceStatus().residentBytes, 0)
      await f.runtime.suspendAndDrain()
      assert.match(await task, /abort|cancel/i)
      assert.equal(f.admission.resourceStatus().waiting, 0)
    } finally {
      f.runtime.cancelValidation()
      permit.release()
      await task
      await f.close()
    }
  },
)

await test(
  'library drain waits for an outstanding validation owner even before any child has launched',
  options,
  async () => {
    const f = await fixture()
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>(r => {
        release = r
      }),
      begin = new Promise<void>(r => {
        entered = r
      })
    f.models.resolve = async (_id, signal) => {
      entered()
      await gate
      signal.throwIfAborted()
      throw Error('unexpected')
    }
    const task = f.runtime.verifyUse('controlled').then(
      () => 'unexpected',
      e => e.message,
    )
    await begin
    let drained = false
    const drain = f.runtime.suspendAndDrain().then(() => {
      drained = true
    })
    try {
      await tick()
      assert.equal(drained, false)
      release()
      await drain
      assert.match(await task, /abort|cancel/i)
      assert.equal(await f.events(), '')
      assert.equal(f.admission.resourceStatus().requests, 0)
    } finally {
      release()
      await Promise.all([drain, task])
      await f.close()
    }
  },
)

await test(
  'an admitted query owns its encoder while it checks the bound files even before inference',
  options,
  async () => {
    const f = await fixture()
    try {
      await f.runtime.verifyUse('controlled')
      const query = f.runtime.embedTexts(['poster'], new AbortController().signal)
      await Promise.resolve()
      assert.equal(f.admission.resourceStatus().work.active, 'retrieval')
      f.setFree(2)
      await f.runtime.rebalance()
      assert.equal(await f.runtime.releaseIdle(), false)
      assert.equal((await query).vectors[0][0], 1)
      await f.runtime.rebalance()
      assert.equal(await f.events(), 'launch\nstop\n')
      assert.equal(f.admission.resourceStatus().residentBytes, 0)
    } finally {
      await f.close()
    }
  },
)

await test(
  'revoking the candidate before it has a binding drains validation and cannot launch the staged encoder',
  options,
  async () => {
    const f = await fixture()
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>(resolve => {
        release = resolve
      }),
      start = new Promise<void>(resolve => {
        entered = resolve
      })
    const resolve = f.models.resolve
    f.models.resolve = async (id, signal) => {
      entered()
      await gate
      return resolve(id, signal)
    }
    const task = f.runtime.verifyUse('controlled').then(
      () => 'unexpected',
      e => e.message,
    )
    await start
    const revocation = f.runtime.revoke('controlled')
    try {
      assert.equal(f.models.summary().models[0].trusted, false)
      release()
      await revocation
      assert.match(await task, /abort|cancel/i)
      assert.equal(await f.events(), '')
      assert.equal(f.runtime.currentSpace(), null)
      assert.equal(f.admission.resourceStatus().requests, 0)
    } finally {
      release()
      await task
      await f.close()
    }
  },
)
