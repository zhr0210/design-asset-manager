import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import { _electron as electron } from 'playwright'
import { cleanElectronEnv, closeElectronApp } from './electron-e2e-close.mjs'

if (!process.env.DAM_SKIP_BUILD) execFileSync(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build'], { stdio: 'inherit' })
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-intake-electron-e2e-')))
const profileDirectory = path.join(root, 'profile'), libraryDirectory = path.join(root, 'library'), evidenceDirectory = path.join(root, 'evidence')
await fs.mkdir(evidenceDirectory)
const source = path.join(root, 'generated.png')
const bytes = await sharp(randomBytes(1024 * 1024 * 3), { raw: { width: 1024, height: 1024, channels: 3 } }).png().toBuffer()
await fs.writeFile(source, bytes)
let requests = 0
const server = http.createServer((_request, response) => { requests++; response.writeHead(200, { ETag: '"fixture"', 'Content-Length': bytes.length }); response.write(bytes.subarray(0, 1024 * 1024 + 64)) })
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
const launch = { args: ['.', '--dam-active-library-synthetic-e2e', `--user-data-dir=${profileDirectory}`], env: cleanElectronEnv({ NODE_ENV: 'test', DAM_ACTIVE_LIBRARY_SYNTHETIC_E2E: JSON.stringify({ rootDirectory: root, profileDirectory, libraryDirectory, evidenceDirectory, controlledResources: true, sourceSelections: [[source]] }) }) }
let app = await electron.launch(launch)
const sql = query => execFileSync('/usr/bin/sqlite3', [path.join(libraryDirectory, '.dam', 'library.sqlite'), query], { encoding: 'utf8' }).trim()
let failed = false
let currentPage
const openLibraryManager = async page => {
  const panel = page.getByRole('dialog', { name: '资料库管理', exact: true })
  if (!(await panel.isVisible())) await page.getByRole('link', { name: '资料库管理', exact: true }).click()
  await panel.waitFor()
}
const restart = async () => {
  await closeElectronApp(app); await fileExists(path.join(evidenceDirectory, 'shutdown-complete')); await fs.unlink(path.join(evidenceDirectory, 'shutdown-complete'))
  app = await electron.launch(launch); const page = await app.firstWindow(); currentPage = page
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByTestId('library-open').click(); await page.getByTestId('active-library-controls').getByText('已打开', { exact: true }).waitFor({ state: 'attached' })
  return page
}
try {
  let page = await app.firstWindow(); currentPage = page
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByTestId('library-create').click(); await page.getByTestId('library-create-confirm').click()
  await page.getByTestId('active-library-controls').getByText('已打开', { exact: true }).waitFor({ state: 'attached' })
  sql("CREATE TRIGGER fixture_failure BEFORE INSERT ON promotion_links BEGIN SELECT RAISE(ABORT,'fixture'); END")
  await openLibraryManager(page)
  await page.getByTestId('library-add-assets').click(); await page.getByTestId('library-copy-confirm').click()
  await page.getByTestId('library-action-error').waitFor()
  assert.equal(sql('SELECT COUNT(*) FROM assets'), '0')
  sql('DROP TRIGGER fixture_failure')
  page = await restart()
  await openLibraryManager(page)
  await page.getByTestId('library-intake-recovery').click()
  let panel = page.getByRole('dialog', { name: '入库恢复', exact: true })
  await panel.getByRole('button', { name: '核验保留文件', exact: true }).click()
  await panel.getByRole('button', { name: '取消确认', exact: true }).click()
  assert.equal(sql('SELECT COUNT(*) FROM assets'), '0')
  await panel.getByRole('button', { name: '核验保留文件', exact: true }).click()
  await page.screenshot({ path: path.join(evidenceDirectory, 'copy-recovery-review.png'), animations: 'disabled' })
  await panel.getByRole('button', { name: '确认恢复入库', exact: true }).click()
  await panel.getByText('没有待恢复的图片导入或副本。', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal(sql('SELECT COUNT(*) FROM assets'), '1')
  assert.equal(sql('PRAGMA user_version'), '1')
  // Normal image-tool prepare/save through the production bridge; metadata failure occurs after Promotion.
  const variantReview = await page.evaluate(async () => {
    const scope = await window.damClient.library.inspect(); const asset = (await window.damClient.listAssets())[0]
    return window.damClient.imageTools.prepare({ libraryIdentity: scope.identity, generation: scope.generation, assetId: asset.id, options: { rotation: 90, mirror: false, crop: 'original', maxEdge: 640 } })
  })
  assert.equal(variantReview.ok, true); assert.match(variantReview.value.storageNotice, /v4/)
  sql("CREATE TRIGGER fixture_failure BEFORE UPDATE OF image_metadata_json ON assets BEGIN SELECT RAISE(ABORT,'fixture'); END")
  const failed = await page.evaluate(receipt => window.damClient.imageTools.save(receipt), variantReview.value.receipt)
  assert.equal(failed.ok, false); sql('DROP TRIGGER fixture_failure')
  assert.equal(sql('PRAGMA user_version'), '4')
  page = await restart()
  await openLibraryManager(page)
  await page.getByTestId('library-intake-recovery').click(); panel = page.getByRole('dialog', { name: '入库恢复', exact: true })
  await panel.getByRole('button', { name: '核验保留文件', exact: true }).click()
  await page.screenshot({ path: path.join(evidenceDirectory, 'variant-recovery-review.png'), animations: 'disabled' })
  await panel.getByRole('button', { name: '确认恢复入库', exact: true }).click()
  await panel.getByText('没有待恢复的图片导入或副本。', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal(sql('SELECT COUNT(*) FROM assets'), '2')
  assert.equal(sql("SELECT COUNT(*) FROM assets WHERE source_site_id='image-tools'"), '1')
  assert.deepEqual(await fs.readFile(source), bytes)
} catch (error) { failed = true; await currentPage?.screenshot({ path: path.join(evidenceDirectory, 'failure.png'), animations: 'disabled' }).catch(() => {}); console.error(`Fixture evidence: ${evidenceDirectory}`); throw error }
finally {
  try { await closeElectronApp(app,{force:failed}) }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
}
await fileExists(path.join(evidenceDirectory, 'shutdown-complete'))
await fs.writeFile(path.join(evidenceDirectory, 'events.json'), JSON.stringify({ result: 'passed', actualRestarts: 2, assets: 2, schemaVersion: 4, networkRequests: requests, sourcePreserved: true, copyRecovery: true, variantRecovery: true, reviewedRelease: false, materialDownloadRetired: true }, null, 2))
console.log(`Intake recovery Electron E2E passed. Evidence: ${evidenceDirectory}`)
async function wait(check) { const end = Date.now() + 20000; while (!(await check())) { if (Date.now() > end) throw new Error('Fixture condition did not settle'); await new Promise(resolve => setTimeout(resolve, 40)) } }
async function fileExists(file) { await wait(async () => { try { await fs.stat(file); return true } catch { return false } }) }
