import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'
import { convertPicture } from '../src/main/asset-export/convert'
import { createBoundedWorkZip, workZipEntryNames, WORK_ZIP_MAX_BYTES } from '../src/main/work-mode/bounded-work-zip'
import { createAssetExport, type AssetExportDesktop } from '../src/main/asset-export/asset-export'

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-export-')))
const sources = path.join(root, 'sources'), library = path.join(root, 'library'), out = path.join(root, 'out')
await fs.mkdir(sources); await fs.mkdir(out)
const photo = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#cc5533' } })
  .withExif({ IFD0: { Copyright: 'private owner' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer()
const badge = await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 0, g: 80, b: 200, alpha: 0 } } }).png().toBuffer()
const mark = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20" width="40" height="20"><path fill="#123456" d="M0 0H40V20H0Z"/></svg>')
const poster = await sharp({ create: { width: 400, height: 100, channels: 3, background: '#226644' } }).webp().toBuffer()
const files: Record<string, Buffer> = { '海边 日落.jpg': photo, 'badge.png': badge, 'poster.webp': poster }
for (const [name, bytes] of Object.entries(files)) await fs.writeFile(path.join(sources, name), bytes)

const host = createActiveLibraryHost(createProductionActiveLibraryHostDependencies({
  selectLibraryDirectory: async () => ({ kind: 'selected', directory: library }),
  selectLocalFiles: async () => ({ kind: 'selected', files: Object.keys(files).map(name => ({ filePath: path.join(sources, name) })) })
}))
const created = await host.prepareCreate(); assert.equal(created.kind, 'planned')
if (created.kind !== 'planned') throw Error('fixture')
await host.confirmCreate(created.plan.receipt)
const intake = await host.prepareAddAssets(); if (intake.kind !== 'planned') throw Error('fixture')
await host.dispatchAddAssets(intake.plan.receipt)
const state = host.inspect(), scope = { libraryIdentity: state.identity!, generation: state.generation! }
const assets = await host.listAssets()
const id = (part: string) => assets.find(asset => asset.title.includes(part))!.id
const ids = [id('海边'), id('badge'), id('poster')]

const picked: { file: string | null; folder: string | null } = { file: null, folder: null }
const seen = { dragged: [] as string[], copied: null as Uint8Array | null, revealed: '', suggested: '', progress: [] as string[] }
const desktop: AssetExportDesktop = {
  chooseFile: async name => { seen.suggested = name; return picked.file },
  chooseFolder: async () => picked.folder,
  reveal: file => { seen.revealed = file },
  startDrag: async list => { seen.dragged = list },
  copyPicture: png => { seen.copied = png }
}
const exports = createAssetExport({ host, desktop, dragDirectory: path.join(root, 'drag'), progress: (_owner, value) => seen.progress.push(`${value.done}/${value.total}`) })
const fresh = async (name: string) => { const folder = path.join(out, name); await fs.mkdir(folder); return folder }

await test('one original is saved byte for byte under its own name, and can be revealed only by its owner', async () => {
  picked.file = path.join(await fresh('one'), 'chosen.jpg')
  await fs.writeFile(picked.file, 'old')
  const result = await exports.save('native:1', { ...scope, assetIds: [ids[0]], format: 'original' })
  assert.equal(seen.suggested, '海边 日落.jpg')
  assert.deepEqual(await fs.readFile(picked.file), photo)
  assert.deepEqual([result.saved, result.place, result.failed.length], [1, 'chosen.jpg', 0])
  assert.deepEqual(await fs.readdir(path.dirname(picked.file)), ['chosen.jpg'], 'no partial file remains')
  assert.throws(() => exports.reveal('native:2', result.receipt))
  exports.reveal('native:1', result.receipt)
  assert.equal(seen.revealed, picked.file)
})

await test('several originals keep their names, never replace existing files, and report progress', async () => {
  picked.folder = await fresh('many')
  await fs.writeFile(path.join(picked.folder, 'badge.png'), 'mine')
  seen.progress = []
  const result = await exports.save('native:1', { ...scope, assetIds: ids, format: 'original' })
  assert.equal(result.saved, 3)
  assert.deepEqual((await fs.readdir(picked.folder)).sort(), ['badge 2.png', 'badge.png', 'poster.webp', '海边 日落.jpg'])
  assert.equal(await fs.readFile(path.join(picked.folder, 'badge.png'), 'utf8'), 'mine')
  assert.deepEqual(await fs.readFile(path.join(picked.folder, 'poster.webp')), poster)
  assert.deepEqual(seen.progress, ['1/3', '2/3', '3/3'])
})

await test('converted copies are upright, sized, free of private metadata, and never enlarged', async () => {
  picked.folder = await fresh('jpeg')
  await exports.save('native:1', { ...scope, assetIds: ids, format: 'jpeg', maxEdge: 150 })
  const read = async (name: string) => sharp(await fs.readFile(path.join(picked.folder!, name))).metadata()
  const upright = await read('海边 日落.jpg')
  assert.deepEqual([upright.width, upright.height, upright.exif, upright.orientation], [100, 150, undefined, undefined])
  const small = await read('badge.jpg'), wide = await read('poster.jpg')
  assert.deepEqual([small.width, small.height, small.format], [90, 60, 'jpeg'])
  assert.deepEqual([wide.width, wide.height], [150, 38])
  const vector = await convertPicture(mark, 'svg', 'png', 1000)
  assert.deepEqual([vector.width, vector.height], [1000, 500], 'vectors are drawn at the requested size')
  const { data } = await sharp(await fs.readFile(path.join(picked.folder, 'badge.jpg'))).raw().toBuffer({ resolveWithObject: true })
  assert.ok(data[0] > 250 && data[1] > 250 && data[2] > 250, 'transparency becomes white')
})

await test('an export can stop midway and keeps what is complete', async () => {
  picked.folder = await fresh('stopped')
  const stopping = createAssetExport({ host, desktop, dragDirectory: path.join(root, 'drag'), progress: () => stopping.cancel('native:1') })
  const result = await stopping.save('native:1', { ...scope, assetIds: ids, format: 'original' })
  assert.deepEqual([result.saved, result.cancelled], [1, true])
  assert.equal((await fs.readdir(picked.folder)).length, 1)
})

await test('missing assets are named without stopping the rest; the library itself and stale scopes are refused', async () => {
  picked.folder = await fresh('partial')
  const result = await exports.save('native:1', { ...scope, assetIds: ['asset:gone', ids[1]], format: 'original' })
  assert.deepEqual([result.saved, result.failed.length], [1, 1])
  assert.match(result.failed[0].reason, /不可用/)
  picked.folder = library
  await assert.rejects(exports.save('native:1', { ...scope, assetIds: ids, format: 'original' }), /资料库内部/)
  await assert.rejects(exports.save('native:1', { ...scope, generation: 'other', assetIds: ids, format: 'original' }), /已切换/)
  await assert.rejects(exports.save('native:1', { ...scope, assetIds: ids, format: 'gif' }), /格式/)
  picked.folder = null
  assert.equal((await exports.save('native:1', { ...scope, assetIds: ids, format: 'original' })).cancelled, true)
})

await test('dragging and copying hand over real files and pixels', async () => {
  assert.equal((await exports.drag('native:1', { ...scope, assetIds: ids.slice(0, 2), format: 'original' })).count, 2)
  assert.deepEqual(seen.dragged.map(file => path.basename(file)), ['海边 日落.jpg', 'badge.png'])
  assert.deepEqual(await fs.readFile(seen.dragged[0]), photo)
  await exports.clearDragged()
  await assert.rejects(fs.stat(seen.dragged[0]))
  assert.deepEqual(await exports.copy('native:1', { ...scope, assetIds: [ids[0]], format: 'png' }), { width: 200, height: 300 })
  assert.equal((await sharp(seen.copied!).metadata()).format, 'png')
})

await test('a drag names what it could not hand over, and waits until old copies are gone', async () => {
  const partial = createAssetExport({ desktop, dragDirectory: path.join(root, 'drag'), progress: () => {}, host: {
    inspect: () => host.inspect(), readAssetContext: list => host.readAssetContext(list),
    readOriginalFile: request => request.assetId === ids[1] ? Promise.reject(Error('原件不可用')) : host.readOriginalFile(request) } })
  const clearing = partial.clearDragged()
  const result = await partial.drag('native:1', { ...scope, assetIds: ids, format: 'original' })
  await clearing
  assert.deepEqual([result.count, result.failed.length], [2, 1])
  assert.equal(result.failed[0].title, assets.find(asset => asset.id === ids[1])!.title, 'an unreadable original is still named')
  assert.ok(result.failed[0].reason)
  for (const file of seen.dragged) await fs.stat(file)
  await assert.rejects(partial.drag('native:1', { ...scope, assetIds: [ids[1]], format: 'original' }))
})

await test('a browser receives one file or one archive, and a new download replaces the last', async () => {
  const one = await exports.download('client:a', { ...scope, assetIds: [ids[0]], format: 'original' })
  const held = exports.readDownload(one.reference.split('/').pop()!)
  assert.deepEqual([held.fileName, held.type], ['海边 日落.jpg', 'image/jpeg'])
  assert.deepEqual(Buffer.from(held.bytes), photo)
  const all = await exports.download('client:a', { ...scope, assetIds: ids, format: 'webp' })
  assert.throws(() => exports.readDownload(one.reference.split('/').pop()!))
  const zip = exports.readDownload(all.reference.split('/').pop()!)
  assert.equal(Buffer.from(zip.bytes).subarray(0, 2).toString(), 'PK')
  assert.equal(zip.type, 'application/zip')
  exports.release('client:a')
  assert.throws(() => exports.readDownload(all.reference.split('/').pop()!))
})

await test('archive entries get safe unique names, and oversized archives are refused', async () => {
  assert.deepEqual(workZipEntryNames(['../x.png', 'x.png', 'x.PNG', 'CON.png', 'e\u0301.png', '\u00e9.png']),
    ['x.png', 'x (2).png', 'x (3).PNG', '_CON.png', '\u00e9.png', '\u00e9 (2).png'])
  assert.ok(Buffer.byteLength(workZipEntryNames(['界'.repeat(100) + '.png'])[0]) <= 120)
  await assert.rejects(createBoundedWorkZip([{ name: 'large.png', bytes: randomBytes(4096) }], 100), /ZIP输出超过/)
  await assert.rejects(createBoundedWorkZip([{ name: 'too-large', bytes: Buffer.alloc(WORK_ZIP_MAX_BYTES + 1) }]), /总输入/)
})

await host.close()
await fs.rm(root, { recursive: true, force: true })
