import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import Database from 'better-sqlite3'
import { corpus, digest } from '../experiments/gallery/corpus'
import { createFormalTagStore } from '../experiments/gallery/formal-tags'
import { Host } from '../experiments/gallery/host'
import { openLab } from '../experiments/gallery/launch'
import type { Client, TagResult } from '../experiments/gallery/sdk'
import type { Tagger, TagStore } from '../experiments/gallery/tags'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'

const model = '合成标签替身'
const output = (...tags: string[]): TagResult => ({
  tags,
  model,
  elapsedMs: 5,
  rawLength: 20,
  formatValid: true,
})
const names = (client: Client, ref: string) => client.detail(ref).pendingTags.map((row) => row.tag)
/** The formal Host decides tag order, so only membership matters here. */
const tagsOf = (client: Client, ref: string) => [...client.detail(ref).tags].sort()
const sorted = (...tags: string[]) => tags.sort()
const first = async (client: Client, query = '') =>
  (await client.search({ query, mode: 'text' })).items[0].ref

async function temporary(t: TestContext) {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'dam-gallery-formal-test-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}
async function open(
  t: TestContext,
  dir: string,
  tagger: Tagger,
  options: { clock?: () => number; wrap?: (store: TagStore) => TagStore } = {},
) {
  const store = await createFormalTagStore({ dir, model })
  const host = await Host.open({
    dir,
    tagger,
    clock: options.clock,
    tagStore: options.wrap?.(store) ?? store,
  })
  const close = async () => {
    await host.close()
    await store.close()
  }
  t.after(close)
  return { host, store, close, web: host.workbench('web'), desktop: host.workbench('desktop') }
}
/** Reads with a formal Host that knows nothing about the gallery. */
async function formal<T>(
  dir: string,
  read: (host: ReturnType<typeof createActiveLibraryHost>) => Promise<T>,
) {
  const directory = join(dir, 'formal-library')
  const host = createActiveLibraryHost(
    createProductionActiveLibraryHostDependencies({
      selectLibraryDirectory: async () => ({ kind: 'selected', directory }),
      selectLocalFiles: async () => ({ kind: 'cancelled' }),
    }),
  )
  try {
    await host.open()
    return await read(host)
  } finally {
    await host.close()
  }
}
function rows<T>(dir: string, sql: string) {
  const database = new Database(join(dir, 'formal-library/.dam/library.sqlite'), { readonly: true })
  try {
    return database.prepare(sql).all() as T[]
  } finally {
    database.close()
  }
}

await test('adopted tags become manual relations that an independent formal Host reads back', async (t) => {
  const dir = await temporary(t)
  const originals = await corpus()
  const lab = await open(t, dir, async () => output('露珠', '精华液', '逆光'))
  const ref = await first(lab.web),
    peer = await first(lab.desktop)
  assert.deepEqual(tagsOf(lab.web, ref), sorted('护肤'))
  await lab.web.inferTags(ref, true)
  assert.deepEqual(names(lab.desktop, peer), ['露珠', '精华液', '逆光'])
  assert.equal((await lab.desktop.search({ query: '露珠', mode: 'text' })).total, 0)
  assert.throws(() => lab.web.applyTags(ref, { expectedVersion: 1, accept: ['露珠'] }), /INVALID/)

  const action = { expectedVersion: 1, accept: ['露珠'], reject: ['精华液'], requestId: randomUUID() }
  const [saved, repeated] = await Promise.all([lab.web.editTags(ref, action), lab.web.editTags(ref, action)])
  assert.deepEqual(repeated, saved)
  assert.equal(saved.version, 2)
  assert.deepEqual(names(lab.web, saved.ref), ['逆光'])
  assert.equal((await lab.desktop.search({ query: '露珠', mode: 'text' })).total, 1)
  await assert.rejects(lab.desktop.editTags(peer, { expectedVersion: 1, accept: ['逆光'] }), /CONFLICT/)
  await assert.rejects(lab.web.editTags(ref, { ...action, accept: ['逆光'] }), /INVALID/)

  const snapshot = JSON.parse(readFileSync(join(dir, 'gallery.json'), 'utf8'))
  assert.ok(snapshot.assets.every((a: object) => !('tags' in a) && !('pendingTags' in a)))
  assert.ok(!JSON.stringify(snapshot.assets.map((a: { tag: string }) => a.tag)).includes('护肤'))
  await lab.close()
  await formal(dir, async (host) => {
    const assets = await host.listAssets()
    assert.equal(assets.length, 6)
    const asset = assets.find((a) => a.fileName === 'gallery-0.png')!
    assert.deepEqual([...asset.tags].sort(), ['护肤', '露珠'])
    assert.deepEqual(asset.tagAnalysis?.pendingTags, ['逆光'])
    for (const a of assets) {
      const source = originals.find((o) => a.fileName === 'gallery-' + o.id + '.png')!
      const { bytes } = (await host.readManagedOriginal(a.id, a.revision, a.thumbnailRef)) as {
        bytes: Uint8Array
      }
      assert.equal(digest(Buffer.from(bytes)), source.sha)
    }
  })
  const [relation] = rows<{ source: string; status: string; raw_value: string }>(
    dir,
    "SELECT a.source,a.status,a.raw_value FROM asset_tags a JOIN tags t ON t.id=a.tag_id WHERE t.name='露珠'",
  )
  assert.deepEqual([relation.source, relation.status], ['manual', 'confirmed'])
  assert.ok(JSON.parse(relation.raw_value).tagEvidenceId)
})

await test('decisions survive reopening and an ignored tag does not come back', async (t) => {
  const dir = await temporary(t)
  let lab = await open(t, dir, async () => output('露珠', '精华液'))
  const ref = await first(lab.web)
  await lab.web.inferTags(ref, true)
  await lab.web.editTags(ref, { expectedVersion: 1, accept: ['露珠'], reject: ['精华液'] })
  await lab.close()
  await assert.rejects(Host.open({ dir }), /TAG_STORE_REQUIRED/)
  lab = await open(t, dir, async () => output('露珠', '精华液', '夜色'))
  const [item] = (await lab.desktop.search({ query: '露珠', mode: 'text' })).items
  assert.equal(item.version, 2)
  assert.deepEqual(names(lab.desktop, item.ref), [])
  await lab.desktop.inferTags(item.ref, true)
  assert.deepEqual(names(lab.desktop, item.ref), ['夜色'])
  const added = await lab.desktop.editTags(item.ref, {
    expectedVersion: 2,
    add: ['手工标签'],
    remove: ['护肤'],
  })
  assert.deepEqual(tagsOf(lab.desktop, added.ref), sorted('手工标签', '露珠'))
  await lab.close()
  lab = await open(t, dir, async () => output())
  const kept = await first(lab.web, '手工标签')
  assert.deepEqual(tagsOf(lab.web, kept), sorted('手工标签', '露珠'))
  // The suggestion was adopted, not ignored, so removing the tag offers it again.
  const removed = await lab.web.editTags(kept, { expectedVersion: 3, remove: ['露珠'] })
  assert.deepEqual(tagsOf(lab.web, removed.ref), ['手工标签'])
  assert.deepEqual(names(lab.web, removed.ref).sort(), sorted('露珠', '夜色'))
})

await test('accepting several tags keeps what was saved before a failure and reports the rest', async (t) => {
  const dir = await temporary(t)
  let mode: 'fail' | 'lost' | 'off' = 'fail'
  const lab = await open(t, dir, async () => output('甲', '乙', '丙'), {
    wrap: (store) => ({
      ...store,
      async decide(owner, a, tag, decision, check) {
        if (mode === 'fail' && tag === '丙') throw Error('disk')
        await store.decide(owner, a, tag, decision, check)
        if (mode === 'lost') throw Error('lost acknowledgement')
      },
    }),
  })
  const ref = await first(lab.web)
  await lab.web.inferTags(ref, true)
  const all = { expectedVersion: 1, accept: ['甲', '乙', '丙'], requestId: randomUUID() }
  await assert.rejects(lab.web.editTags(ref, all), /PARTIAL/)
  await assert.rejects(lab.web.editTags(ref, all), /PARTIAL/)
  const now = lab.web.latest(ref)
  assert.equal(now.version, 2)
  assert.deepEqual(tagsOf(lab.web, now.ref), sorted('护肤', '甲', '乙'))
  assert.deepEqual(names(lab.web, now.ref), ['丙'])
  await assert.rejects(lab.web.editTags(now.ref, { expectedVersion: 2, accept: ['丙'] }), /disk/)
  assert.equal(lab.web.latest(now.ref).version, 2)
  mode = 'lost'
  const done = await lab.web.editTags(now.ref, { expectedVersion: 2, accept: ['丙'] })
  assert.deepEqual(tagsOf(lab.web, done.ref), sorted('护肤', '甲', '乙', '丙'))
})

await test('late results after cancel, revoke, expiry, switch or a peer edit write no evidence', async (t) => {
  await Promise.all(
    ['cancel', 'revoke', 'expire', 'switch', 'edit'].map(async (kind) => {
      const dir = await temporary(t)
      const started = Promise.withResolvers<void>(),
        release = Promise.withResolvers<void>()
      let clock = 0
      const lab = await open(
        t,
        dir,
        async () => {
          started.resolve()
          await release.promise
          return output('迟到')
        },
        { clock: () => clock },
      )
      const ref = await first(lab.web),
        id = randomUUID(),
        peer = await first(lab.desktop)
      const pending = lab.web.inferTags(ref, true, id)
      await started.promise
      if (kind === 'cancel') lab.web.cancelTags(id)
      if (kind === 'revoke') lab.host.revoke('web')
      if (kind === 'expire') clock = 3600001
      if (kind === 'switch') lab.host.switchToEmptyLibrary()
      if (kind === 'edit') await lab.desktop.editTags(peer, { expectedVersion: 1, add: ['另一端'] })
      release.resolve()
      await assert.rejects(pending, undefined, kind)
      await lab.close()
      assert.deepEqual(rows(dir, 'SELECT id FROM independent_tag_evidence'), [], kind)
      const [{ state }] = rows<{ state: string }>(dir, 'SELECT state FROM independent_tag_executions')
      assert.equal(state, ['expire', 'edit'].includes(kind) ? 'failed' : 'cancelled', kind)
    }),
  )
})

await test('revoking during a batch stops the remaining decisions and the peer sees the saved ones', async (t) => {
  const dir = await temporary(t)
  let revoke = () => {}
  const lab = await open(t, dir, async () => output('甲', '乙', '丙'), {
    wrap: (store) => ({
      ...store,
      async decide(owner, a, tag, decision, check) {
        await store.decide(owner, a, tag, decision, check)
        if (tag === '甲') revoke()
      },
    }),
  })
  revoke = () => lab.host.revoke('web')
  const ref = await first(lab.web)
  await lab.web.inferTags(ref, true)
  await assert.rejects(lab.web.editTags(ref, { expectedVersion: 1, accept: ['甲', '乙', '丙'] }), /EXPIRED/)
  const peer = (await lab.desktop.search({ query: '甲', mode: 'text' })).items[0]
  assert.equal(peer.version, 2)
  assert.deepEqual(tagsOf(lab.desktop, peer.ref), sorted('护肤', '甲'))
  assert.deepEqual(names(lab.desktop, peer.ref), ['乙', '丙'])
})

await test('a prompt review during a tag write keeps both, and the first rejection leaves other inference running', async (t) => {
  const dir = await temporary(t)
  let during = () => {}
  const release = Promise.withResolvers<void>()
  let slow = false
  const lab = await open(
    t,
    dir,
    async () => {
      if (slow) await release.promise
      return output('甲', '乙')
    },
    {
      wrap: (store) => ({
        ...store,
        async decide(owner, a, tag, decision, check) {
          await store.decide(owner, a, tag, decision, check)
          during()
        },
      }),
    },
  )
  const ref = await first(lab.web),
    other = (await lab.web.search({ query: '', mode: 'text' })).items[1].ref
  await lab.web.inferTags(ref, true)
  slow = true
  const running = lab.web.inferTags(other, true)
  const proposal = lab.web.propose(ref, '同时保存的提示词')
  during = () => {
    during = () => {}
    assert.equal(lab.host.review(proposal, true).state, 'committed')
  }
  const saved = await lab.web.editTags(ref, { expectedVersion: 1, reject: ['甲'], accept: ['乙'] })
  assert.equal(saved.version, 3)
  const detail = lab.web.detail(saved.ref)
  assert.equal(detail.prompt, '同时保存的提示词')
  assert.deepEqual(tagsOf(lab.web, saved.ref), sorted('护肤', '乙'))
  release.resolve()
  await running
  assert.deepEqual(names(lab.web, other), ['甲', '乙'])
})

await test('older snapshots move their confirmed tags once, and later captures join on first use', async (t) => {
  const dir = await temporary(t)
  const old = await Host.open({ dir })
  const before = old.workbench('web')
  before.applyTags(await first(before), { expectedVersion: 1, add: ['旧库标签'] })
  await old.close()
  let lab = await open(t, dir, async () => output('派生图'))
  const ref = await first(lab.web, '旧库标签')
  assert.deepEqual(tagsOf(lab.web, ref), sorted('护肤', '旧库标签'))
  await lab.web.editTags(ref, { expectedVersion: 2, remove: ['护肤'] })
  const connector = lab.host.connect('extension', ['stage', 'search', 'propose', 'receipt'])
  const { png } = await lab.web.copy((await lab.web.search({ query: '', mode: 'text' })).items[1].ref)
  const temp = await connector.stage(png, { source: 'https://example.test/capture' })
  assert.equal(lab.host.review(connector.offer(temp), true).state, 'committed')
  const capture = (await lab.web.search({ query: '采集', mode: 'text' })).items[0]
  await lab.web.inferTags(capture.ref, true)
  await lab.web.editTags(capture.ref, { expectedVersion: 1, accept: ['派生图'] })
  await lab.close()
  lab = await open(t, dir, async () => output())
  assert.deepEqual(tagsOf(lab.web, await first(lab.web, '旧库标签')), sorted('旧库标签'))
  assert.deepEqual(tagsOf(lab.web, await first(lab.web, '派生图')), sorted('派生图'))
  await lab.close()
  assert.equal((await formal(dir, (host) => host.listAssets())).length, 7)
})

await test('a result from another model or with a bad format is refused', async (t) => {
  const dir = await temporary(t)
  let next: TagResult = { ...output('甲'), model: '其他模型' }
  const lab = await open(t, dir, async () => next)
  const ref = await first(lab.web)
  await assert.rejects(lab.web.inferTags(ref, true), /UNAVAILABLE/)
  next = output('超过八个字的标签名称')
  await assert.rejects(lab.web.inferTags(ref, true), /FORMAT/)
  assert.deepEqual(names(lab.web, ref), [])
  next = output('甲')
  await lab.web.inferTags(ref, true)
  assert.deepEqual(names(lab.web, ref), ['甲'])
})

await test('both windows show saved tags, partial results and formal state after a reload', async (t) => {
  const root = process.cwd(),
    evidence = join(root, '.scratch/gallery')
  mkdirSync(evidence, { recursive: true })
  const dir = await temporary(t)
  let fail = false
  const store = await createFormalTagStore({ dir, model })
  process.chdir(resolve('experiments/gallery'))
  t.after(() => process.chdir(root))
  const lab = await openLab({
    dir,
    tagger: async () => output('露珠', '玻璃', '逆光'),
    tagStore: {
      ...store,
      async decide(owner, a, tag, decision, check) {
        if (fail && tag === '逆光') throw Error('disk')
        await store.decide(owner, a, tag, decision, check)
      },
    },
  })
  t.after(() => lab.close())
  const [desktop, web] = lab.pages
  for (const page of lab.pages) page.setDefaultTimeout(6000)
  const button = (name: string) => web.getByRole('button', { name, exact: true })
  const tags = web.locator('#assetTags'),
    status = web.locator('#detailStatus')
  await web.setViewportSize({ width: 1440, height: 1100 })
  await web.locator('figure img').first().click()
  await button('AI 反推标签').click()
  await button('全部采纳').waitFor()
  assert.match(await web.locator('#tagSuggestions small').innerText(), new RegExp('^' + model + ' · \\d'))
  assert.ok(!(await web.locator('#tagSuggestions').innerText()).includes('undefined'))
  fail = true
  await button('全部采纳').click()
  await status.filter({ hasText: '只保存了一部分' }).waitFor()
  await tags.getByText('玻璃', { exact: true }).waitFor()
  assert.equal(await tags.getByText('逆光', { exact: true }).count(), 0)
  assert.equal(await web.locator('#assetVersion').textContent(), 'v2')
  await web.screenshot({ animations: 'disabled', path: join(evidence, 'formal-tags-partial.png') })
  fail = false
  await button('忽略').click()
  await web.locator('#assetVersion').filter({ hasText: 'v3' }).waitFor()
  await button('AI 反推标签').click()
  await status.filter({ hasText: '没有新建议' }).waitFor()
  await desktop.reload()
  await desktop.locator('figure img').first().click()
  await desktop.locator('#assetTags').getByText('露珠', { exact: true }).waitFor()
  assert.equal(await desktop.locator('#assetVersion').textContent(), 'v3')
  await web.screenshot({ animations: 'disabled', path: join(evidence, 'formal-tags.png') })
  await lab.close()
  assert.ok(existsSync(join(dir, 'gallery.json')))
  const saved = await formal(dir, (host) => host.listAssets())
  assert.deepEqual(
    [...saved.find((a) => a.fileName === 'gallery-0.png')!.tags].sort(),
    ['护肤', '玻璃', '露珠'].sort(),
  )
})
