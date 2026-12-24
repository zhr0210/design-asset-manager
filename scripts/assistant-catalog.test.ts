import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile, symlink, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { assistantQuants, assistantRepository } from '../src/shared/contracts/assistant.contract'
import {
  assistantBundle,
  assistantCatalog,
  deviceEligibility,
  pinnedBytes,
} from '../src/main/assistant/assistant-catalog'
import { verifyLocalSet } from '../src/main/assistant/assistant-files'
import { parseAssistantCheck } from '../src/shared/contracts/assistant-models.contract'

const GiB = 1024 ** 3
const mac = {
  platform: 'darwin' as const,
  arch: 'arm64',
  version: '26.4.0',
  processor: 'Apple M3 Pro',
  memory: 24 * GiB,
  devices: [],
}
const gpu = {
  id: 'cuda:0',
  name: 'NVIDIA synthetic',
  source: 'nvidia-smi' as const,
  driver: '599.0',
  topology: 'dedicated' as const,
  state: 'known' as const,
  totalBytes: 24 * GiB,
  freeBytes: 20 * GiB,
  sampledAt: 1,
  computeCapability: '8.9',
}
const windows = {
  platform: 'win32' as const,
  arch: 'x64',
  processor: 'test',
  memory: 48 * GiB,
  version: '10.0.26100',
  devices: [gpu],
}
await test('original UD variants share only byte-identical PLE shards and the fixed image projection', () => {
  assert.equal(assistantQuants.length, 21)
  for (const quant of assistantQuants) {
    const macBundle = assistantBundle('Splash', quant)
    assert.equal(macBundle.repository, assistantRepository)
    assert.equal(macBundle.revision, '3260a77d6f04ad2a5b227b1915b6a1d148140fad')
    assert.equal(macBundle.files.length, 5)
    const [main, ple, mm, config, draft] = macBundle.files
    assert.equal(main.name, 'Qwen4-35B-A3B-' + quant + '-00001-of-00002.gguf')
    assert.equal(ple.name, 'Qwen4-35B-A3B-' + quant + '-00002-of-00002.gguf')
    const high = /Q[68]/.test(quant),
      mid = /Q5/.test(quant)
    assert.equal(ple.bytes, high ? 21760487616 : mid ? 15360344256 : 11520258240)
    assert.equal(mm.name, 'mmproj-BF16.gguf')
    assert.equal(mm.sha256, 'db3ccef727493272bd338ca87a3e186caaf5fe442118de1c561f7e07ac15a70e')
    assert.equal(draft.bytes, 790326352)
    assert.equal(config.bytes, 2072)
    assert.ok(
      macBundle.files.every(p => p.bytes > 0 && Number.isSafeInteger(p.bytes) && /^[0-9a-f]{64}$/.test(p.sha256)),
    )
    const win = assistantBundle('Strata', quant)
    assert.equal(win.revision, '85a51187d937d87d799be9a10fa30732ee31432c')
    assert.deepEqual(win.files.slice(1), [ple, mm])
    assert.equal(win.files[0].bytes, main.bytes)
    assert.notEqual(win.files[0].sha256, main.sha256)
    if (quant === 'UD-IQ3_XXS')
      assert.equal(win.files[0].sha256, '5dd9d1b30830d9573649aa1d2d2e5a6533e2f6c8eba27bd6e042c6a2adb50ecb')
  }
  const low = assistantBundle('Splash', 'UD-IQ2_S'),
    high = assistantBundle('Splash', 'UD-IQ3_XXS')
  assert.equal(low.files[0].sha256, 'b3564a9210e118b22a3062d741ab28a8e1038f6a94ae9b8e0ae3217cb368f8c4')
  assert.equal(high.files[0].bytes, 17214963808)
  assert.equal(low.files[1].sha256, '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4')
  assert.equal(pinnedBytes([...low.files, ...high.files]), pinnedBytes(low.files) + high.files[0].bytes)
  assert.notEqual(low.fingerprint, high.fingerprint)
  assert.notEqual(low.fingerprint, assistantBundle('Strata', low.quant).fingerprint)
  assert.throws(() => assistantBundle('Strata', 'GSQ-RCO-IQ2_S' as any))
})
await test('published Strata list is distinct from custom trials and cannot certify even one system', () => {
  const list = assistantCatalog(windows)
  assert.deepEqual(
    list.bundles.filter(b => b.standard).map(b => b.quant),
    ['UD-IQ3_XXS', 'UD-IQ4_XS', 'UD-Q4_K_XL', 'UD-Q5_K_XL', 'UD-Q6_K_XL', 'UD-Q8_K_XL'],
  )
  assert.equal(list.bundles.find(b => b.quant === 'UD-IQ2_S')?.standard, false)
  assert.equal(list.engine, 'Strata')
  assert.equal(list.engineVersion, '0.2.29')
  assert.equal(list.eligible, true)
  assert.equal(list.devices[0].driver, '599.0')
  assert.equal(list.devices[0].freeBytes, 20 * GiB)
  assert.equal(list.recommendation, null)
  assert.equal(list.active, null)
  assert.ok(!JSON.stringify(list).includes('GSQ-RCO'))
  assert.ok(!JSON.stringify(list).includes('cuda:0'))
  assert.equal(assistantCatalog({ ...mac, processor: 'Apple M2 Max', memory: 64 * GiB }).eligible, false)
  assert.equal(assistantCatalog(mac).active, null)
})
await test('minimum hardware only permits measurement and never releases a configuration', () => {
  assert.equal(deviceEligibility(mac), '')
  assert.equal(deviceEligibility(windows), '')
  for (const device of [
    { ...mac, memory: 16 * GiB },
    { ...mac, version: '26.3.9' },
    { ...mac, arch: 'x64' },
    { ...mac, processor: 'Apple M2 Ultra' },
    { ...mac, processor: 'unknown' },
    { ...mac, version: 'not-known' },
    { ...windows, arch: 'arm64' },
    { ...windows, devices: [] },
    { ...windows, devices: [{ ...gpu, driver: undefined }] },
    { ...windows, devices: [{ ...gpu, state: 'stale' as const }] },
    { ...windows, devices: [{ ...gpu, topology: 'shared' as const }] },
    { ...windows, devices: [{ ...gpu, freeBytes: null }] },
    { ...windows, platform: 'linux' as const },
  ]) {
    assert.ok(deviceEligibility(device))
    assert.equal(assistantCatalog(device).active, null)
  }
})
await test('only identify a reviewed bundle and cancel its own pending check, no service or file names', () => {
  const valid = { kind: 'verify', quant: 'UD-IQ2_S', requestId: 'check:abcd1234' }
  assert.deepEqual(parseAssistantCheck(valid), valid)
  const cancel = { kind: 'cancel', requestId: valid.requestId }
  assert.deepEqual(parseAssistantCheck(cancel), cancel)
  for (const input of [
    null,
    { ...valid, path: '/x' },
    { ...valid, engine: 'Splash' },
    { ...valid, quant: 'GSQ-RCO-IQ2_S' },
    { ...valid, kind: 'install' },
    { ...valid, requestId: '' },
    { ...cancel, quant: valid.quant },
  ])
    assert.throws(() => parseAssistantCheck(input))
})
await test('explicitly selected fixed inputs require every exact byte, stay read-only and revalidate on every attempt', async t => {
  const root = await mkdtemp(join(tmpdir(), 'assistant-catalog-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { files } = assistantBundle('Splash', 'UD-IQ3_XXS')
  const tiny = files.map(p => ({ ...p, bytes: 8, sha256: createHash('sha256').update('verified').digest('hex') }))
  const verify = (signal = new AbortController().signal) => verifyLocalSet(root, tiny, signal)
  assert.equal(
    (await verify()).every(f => f.state === 'missing'),
    true,
  )
  for (const f of tiny) {
    const folder = join(root, f.folder)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, f.name), 'verified')
  }
  const observed: string[] = []
  const check = await verifyLocalSet(root, tiny, new AbortController().signal, async (_file, chunk) => {
    observed.push(Buffer.from(chunk).toString())
  })
  assert.ok(check.every(p => p.state === 'verified'))
  assert.deepEqual(observed, Array(5).fill('verified'))
  const halted = new AbortController()
  await assert.rejects(
    verifyLocalSet(root, tiny, halted.signal, async () => {
      halted.abort()
    }),
  )
  const before = await readdir(root, { recursive: true })
  assert.ok((await verify()).every(p => p.state === 'verified'))
  assert.deepEqual(await readdir(root, { recursive: true }), before)
  const table = tiny[1],
    path = join(root, table.folder, table.name)
  await writeFile(path, 'changed!')
  const mismatch = await verify()
  assert.equal(mismatch[1].state, 'mismatch')
  assert.doesNotMatch(JSON.stringify(mismatch), /assistant-catalog-|changed!|fixture/)
  await writeFile(path, 'small')
  assert.equal((await verify())[1].state, 'mismatch')
  await rm(path)
  assert.equal((await verify())[1].state, 'missing')
  await symlink(join(root, tiny[0].folder, tiny[0].name), path)
  assert.equal((await verify())[1].state, 'unsafe')
  await rm(join(root, table.folder), { recursive: true })
  await symlink(root, join(root, table.folder), 'dir')
  assert.equal((await verify())[0].state, 'unsafe')
  await assert.rejects(verify(AbortSignal.abort()), e => (e as Error).name === 'AbortError')
})

import { createAssistantModels } from '../src/main/assistant/assistant-models'
await test('only the requesting client can cancel a review, and closing the workspace invalidates the outstanding picker', async t => {
  const root = await mkdtemp(join(tmpdir(), 'assistant-artifact-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let select!: (path: string | null) => void,
    pickers = 0
  const host = createAssistantModels({
    runtime: () => undefined,
    device: () => mac,
    select: () =>
      new Promise(resolve => {
        select = resolve
        pickers++
      }),
  })
  const request = { kind: 'verify', requestId: 'check:ownerA1234', quant: 'UD-IQ2_S' }
  assert.equal(host.runtime(), undefined)
  assert.equal(host.catalog().recommendation, null)
  assert.equal(pickers, 0)
  await assert.rejects(host.check('owner1', { ...request, folder: '/private' }))
  assert.equal(pickers, 0)
  const check = host.check('owner1', request)
  await assert.rejects(host.check('owner2', request), /正在/)
  await assert.rejects(host.check('owner2', { kind: 'cancel', requestId: request.requestId }))
  await assert.rejects(host.check('owner1', { kind: 'cancel', requestId: 'check:somethingelse' }))
  select(root)
  const result = await check
  assert.equal(result.state, 'finished')
  if (result.state === 'finished') assert.ok(result.files.every(v => v.state === 'missing'))
  const pending = host.check('owner1', request)
  const cancelled = await host.check('owner1', { kind: 'cancel', requestId: request.requestId })
  assert.equal(cancelled.state, 'cancelled')
  select(root)
  assert.equal((await pending).state, 'cancelled')
  const last = host.check('owner1', request)
  host.release('owner1')
  select(root)
  assert.equal((await last).state, 'cancelled')
  const closing = host.check('owner1', request)
  const drain = host.suspendAndDrain()
  select(root)
  await drain
  assert.equal((await closing).state, 'cancelled')
  await assert.rejects(host.check('owner1', request))
  host.resume()
  assert.equal(host.runtime(), undefined)
  const cancel = host.check('owner2', request)
  select(null)
  assert.equal((await cancel).state, 'cancelled')
  assert.equal(host.catalog().active, null)
})

await test('release binaries are identified by a full SHA-256 and length, not a release name', () => {
  for (const system of [mac, windows]) {
    const catalog = assistantCatalog(system)
    assert.equal(catalog.archives.length, system.platform === 'darwin' ? 1 : 4)
    assert.ok(catalog.archives.every(f => /^[0-9a-f]{64}$/.test(f.sha256) && f.bytes > 0))
  }
})
