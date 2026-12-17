import { openLab } from './launch.ts'
import assert from 'node:assert/strict'
const lab = await openLab({ local: true })
try {
  const [desktop, p] = lab.pages
  const shot = async (name: string) =>
    p.screenshot({ animations: 'disabled', path: '../../.scratch/gallery/' + name + '.png' })
  await desktop.setViewportSize({ width: 1280, height: 1040 })
  await desktop.locator('figure img').nth(5).waitFor()
  await desktop
    .locator('figure img')
    .evaluateAll((imgs) => Promise.all(imgs.map((img) => (img as HTMLImageElement).decode())))
  await desktop.locator('#query').click()
  await desktop.screenshot({ animations: 'disabled', path: '../../.scratch/gallery/gallery.png' })
  await p.setViewportSize({ width: 1440, height: 1320 })
  await p.locator('figure img').first().click()
  await p.locator('#runTags').click()
  await p.getByText('全部采纳').waitFor({ timeout: 120000 })
  assert.equal(await lab.ready, true)
  await p.mouse.move(1, 1)
  assert.ok((await p.locator('#tagSuggestions span').count()) >= 6)
  await shot('details-panel')
  await p.locator('#assetDetailsPreview').click()
  await p.locator('#zoomLevel').filter({ hasText: '%' }).waitFor()
  await shot('lightbox')
  await p.keyboard.press('Escape')
  await p.emulateMedia({ colorScheme: 'dark' })
  await p.setViewportSize({ width: 420, height: 720 })
  await p.locator('#detailBody').evaluate((el) => (el.scrollTop = 0))
  await shot('dark-narrow-details')
  const first = await p.locator('#tagSuggestions span').first().innerText()
  await p.getByText('全部采纳').click()
  await p.locator('#assetTags').getByText(first).waitFor()
  await desktop.reload()
  await desktop.locator('figure img').first().click()
  await desktop.locator('#assetTags').getByText(first).waitFor()
  assert.equal(await desktop.locator('#assetVersion').textContent(), 'v2')
  const hit = await lab.measure.search({ query: '暗色背景，中间是绿色透明瓶子的护肤广告', mode: 'guided' })
  assert.equal(hit.coverage, 6)
  assert.ok(hit.items.some((item) => item.version === 2))
  console.log('Gemma → MiniCPM web → desktop v2 → Gemma OK')
} finally {
  await lab.close()
}
