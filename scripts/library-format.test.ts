import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'
import { CURRENT_MANAGED_SCHEMA_VERSION } from '../src/main/library-lifecycle/library-schema-version'
import type { NewLibraryFormat } from '../src/main/library-lifecycle/library-materialization.internal'
import type { TagIntentTestHooks } from '../src/main/independent-tags/tag-intent-backup'

async function library(newLibraryFormat: NewLibraryFormat, hooks: TagIntentTestHooks = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-format-')))
  const directory = path.join(root, 'library'), source = path.join(root, 'one.png')
  await sharp({ create: { width: 24, height: 16, channels: 3, background: '#7799bb' } }).png().toFile(source)
  const host = createActiveLibraryHost({ ...createProductionActiveLibraryHostDependencies({
    selectLibraryDirectory: async () => ({ kind: 'selected', directory }),
    selectLocalFiles: async () => ({ kind: 'selected', files: [{ filePath: source }] })
  }), newLibraryFormat, tagIntentTestHooks: hooks })
  const create = await host.prepareCreate()
  if (create.kind !== 'planned') throw Error('create failed')
  await host.confirmCreate(create.plan.receipt)
  const add = await host.prepareAddAssets()
  if (add.kind !== 'planned') throw Error('add failed')
  await host.dispatchAddAssets(add.plan.receipt)
  const file = path.join(directory, '.dam', 'library.sqlite')
  return { host, file, version: () => { const db = new Database(file, { readonly: true }); try { return db.pragma('user_version', { simple: true }) } finally { db.close() } },
    close: async () => { await host.close(); await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } }
}

test('a new library is current, takes pictures and reopens', async () => {
  const f = await library('current')
  try {
    assert.equal((await f.host.readLibraryFormat()).outdated, false)
    assert.equal((await f.host.listAssets()).length, 1)
    await f.host.close()
    assert.equal(f.version(), CURRENT_MANAGED_SCHEMA_VERSION)
    await f.host.reopen()
    assert.equal((await f.host.listAssets()).length, 1)
  } finally { await f.close() }
})

test('one upgrade brings an old library up to date, keeps its pictures and leaves a backup', async () => {
  let backups = 0
  const f = await library('initial', { afterDdl: () => { backups++ } })
  try {
    const format = await f.host.readLibraryFormat(), before = await f.host.listAssets()
    assert.equal(format.outdated, true)
    const control = path.dirname(f.file), files = new Set(await fs.readdir(control, { recursive: true }))
    const { libraryIdentity, generation } = format
    assert.equal((await f.host.upgradeLibrary({ libraryIdentity, generation })).outdated, false)
    assert.equal((await f.host.upgradeLibrary({ libraryIdentity, generation })).outdated, false)
    assert.equal(backups, 1, 'an up-to-date library is left alone')
    const kept = (rows: typeof before) => rows.map(({ id, revision, title, fileName, tags, thumbnailRef }) => ({ id, revision, title, fileName, tags, thumbnailRef }))
    assert.deepEqual(kept(await f.host.listAssets()), kept(before))
    const added = (await fs.readdir(control, { recursive: true })).filter(name => !files.has(name) && /\.sqlite$|backup/i.test(name))
    assert.ok(added.length, 'backup file: ' + added)
    await f.host.close(); await f.host.reopen()
    assert.equal((await f.host.listAssets()).length, 1)
  } finally { await f.close() }
})

test('a failed upgrade or another library changes nothing', async () => {
  const f = await library('initial', { beforeCommit: () => { throw Error('disk') } })
  try {
    const { libraryIdentity, generation } = await f.host.readLibraryFormat()
    await assert.rejects(f.host.upgradeLibrary({ libraryIdentity, generation: 'generation:other' }))
    await assert.rejects(f.host.upgradeLibrary({ libraryIdentity, generation }))
    assert.equal((await f.host.readLibraryFormat()).outdated, true)
    assert.equal(f.version(), 1)
    assert.equal((await f.host.listAssets()).length, 1)
  } finally { await f.close() }
})
