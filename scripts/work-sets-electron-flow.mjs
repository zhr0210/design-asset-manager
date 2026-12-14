import assert from 'node:assert/strict'
import path from 'node:path'

const windowFor = async (app, id) => {
  const end = Date.now() + 12000
  while (Date.now() < end) {
    for (const p of app.windows()) {
      if (p.url().includes('#/work-window') && (await p.locator(`[data-work-set-id="${id}"]`).count())) return p
    }
    await new Promise(r => setTimeout(r, 40))
  }
  throw Error('Work window did not appear')
}

const catalog = page => page.evaluate(async () => {
  const a = await window.damClient.library.inspect()
  return (await window.damClient.workSets.read({ libraryIdentity: a.identity, generation: a.generation })).value
})

const readOrganization = page => page.evaluate(async () => {
  const a = await window.damClient.library.inspect()
  const r = await window.damClient.library.organizationRead({ libraryIdentity: a.identity, generation: a.generation })
  if (!r.success) throw Error(r.error)
  return r.value
})

const openDesktopWindow = async (page, name) => {
  await page.getByRole('button', { name: `打开工作集 ${name}`, exact: true }).click()
  const refDialog = page.getByRole('dialog', { name: `工作集 ${name}`, exact: true })
  await refDialog.waitFor()
  await refDialog.getByRole('button', { name: '在桌面展开', exact: true }).click()
  await refDialog.getByRole('button', { name: '返回工作模式', exact: true }).click()
  await refDialog.waitFor({ state: 'detached' })
}

export async function exerciseWorkSets(page, app, evidence) {
  const nativeErrors = []
  const watch = p => { if (p !== page) p.on('pageerror', e => nativeErrors.push(e.message)) }
  app.on('window', watch)

  const all = page.getByRole('button', { name: '全部', exact: true })
  const work = page.getByRole('button', { name: '工作模式', exact: true })
  const folders = page.getByRole('button', { name: '文件夹', exact: true })
  await all.click()
  const assets = await page.evaluate(() => window.damClient.listAssets())
  assert.ok(assets.length >= 2)

  // Create Reference A with explicit v16 upgrade consent; verify ADR0494 retired note input does not resurrect.
  for (const a of assets.slice(0, 2)) await page.locator(`[id="asset-card-select-${a.id}"]`).check()
  await page.getByRole('button', { name: '加入工作集', exact: true }).click()
  let modal = page.getByRole('dialog', { name: '加入工作集', exact: true })
  await modal.getByRole('textbox', { name: '工作集名称' }).fill('Reference A')
  assert.equal(await modal.getByRole('textbox', { name: '工作集备注' }).count(), 0, 'ADR0494 retired work-set note input must not resurrect')
  assert.ok(await modal.getByRole('button', { name: '保存工作集', exact: true }).isDisabled())
  await modal.getByRole('checkbox').check()
  await modal.getByRole('button', { name: '保存工作集', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  assert.equal((await catalog(page)).requiresUpgrade, false)

  await work.click()
  await page.getByRole('button', { name: '新建工作集', exact: true }).click()
  modal = page.getByRole('dialog', { name: '加入工作集', exact: true })
  await modal.getByRole('textbox', { name: '工作集名称' }).fill('Reference B')
  await modal.getByRole('button', { name: `添加参考 ${assets[1].title}`, exact: true }).click()
  await modal.getByRole('button', { name: '保存工作集', exact: true }).click()
  await modal.waitFor({ state: 'detached' })

  const data = await catalog(page)
  const a = data.sets.find(s => s.name === 'Reference A')
  const b = data.sets.find(s => s.name === 'Reference B')
  assert.ok(a && b)
  assert.equal('note' in a, false, 'ADR0494 retired note field must not exist on saved work set')
  assert.equal('colors' in a, false, 'ADR0494 retired colors field must not exist on saved work set')

  // Open two default Electron work windows via the page reference view and verify repeat open reuses existing window.
  await openDesktopWindow(page, 'Reference A')
  const first = await windowFor(app, a.id)
  await openDesktopWindow(page, 'Reference B')
  const second = await windowFor(app, b.id)
  assert.equal(app.windows().filter(p => p.url().includes('#/work-window')).length, 2)
  await openDesktopWindow(page, 'Reference A')
  assert.equal(app.windows().filter(p => p.url().includes('#/work-window')).length, 2)

  for (const p of [first, second]) {
    assert.equal(await p.evaluate(() => typeof window.damClient), 'undefined')
    assert.equal(await p.evaluate(() => typeof window.assetCardAPI), 'undefined')
    assert.equal(await p.evaluate(async () => { try { await fetch('https://must-be-blocked.invalid/'); return false } catch { return true } }), true)
    await p.waitForFunction(() => [...document.querySelectorAll('.reference-picture img')].every(i => i.complete && i.naturalWidth > 0))
    assert.equal(await p.getByRole('textbox', { name: '工作备注' }).count(), 0, 'ADR0494 retired work-window note must not resurrect')
    assert.equal(await p.locator('[aria-label^="复制工作颜色"]').count(), 0, 'ADR0494 retired work-window palette must not resurrect')
  }
  for (const p of [first, second]) {
    const materials = await p.locator('.reference-window').evaluate(e => {
      const c = getComputedStyle(e), root = getComputedStyle(document.querySelector('.native-work-surface'))
      return { background: c.backgroundColor, filter: c.backdropFilter, shadow: c.boxShadow, radius: c.borderRadius, padding: root.padding, foreground: getComputedStyle(e.querySelector('img')).filter }
    })
    if (process.platform === 'darwin') assert.deepEqual(materials, { background: 'rgba(0, 0, 0, 0)', filter: 'none', shadow: 'none', radius: '0px', padding: '0px', foreground: 'none' })
    assert.match(await p.getByRole('button', { name: /隐藏 Reference/ }).getAttribute('title'), /保留草稿/)
  }
  if (process.platform === 'darwin') {
    await first.emulateMedia({ colorScheme: null })
    await second.emulateMedia({ colorScheme: null })
    const prior = await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
    await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
    await first.waitForFunction(() => document.querySelector('.native-work-surface').classList.contains('dark'))
    await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
    await first.waitForFunction(() => !document.querySelector('.native-work-surface').classList.contains('dark'))
    await app.evaluate(({ nativeTheme }, prior) => { nativeTheme.themeSource = prior }, prior)
  }

  // Per-window token isolation and member-scoped media/notebook enforcement.
  const stateA = await first.evaluate(() => window.workWindowAPI.inspect())
  const stateB = await second.evaluate(() => window.workWindowAPI.inspect())
  assert.equal(stateA.success, true)
  assert.equal((await first.evaluate(token => window.workWindowAPI.act({ token, kind: 'hide' }), stateB.value.token)).success, false)
  assert.equal(await page.evaluate(() => window.workWindowAPI), undefined)
  const noteOutside = await second.evaluate(({ token, assetId }) => window.workWindowAPI.notebookRead({ token, assetId }), { token: stateB.value.token, assetId: assets[0].id })
  assert.equal(noteOutside.success, false)
  const blockedPreview = await second.evaluate(async ({ scope, id }) => {
    try { return (await fetch(`dam-preview://preview/${scope.libraryIdentity}/${scope.generation}/${id}`)).status } catch { return 0 }
  }, { scope: stateB.value.scope, id: assets[0].id })
  assert.notEqual(blockedPreview, 200)

  // Independent work-set name edit, Meta/Ctrl+S save, transient unsaved draft close guard & transition review cancel.
  const savedName = 'Reference A Saved'
  await first.getByRole('textbox', { name: '工作集名称', exact: true }).fill(savedName)
  await first.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
  await first.waitForFunction(() => document.querySelector('.window-title small')?.textContent.includes('已保存'))
  assert.equal(await second.getByRole('textbox', { name: '工作集名称', exact: true }).inputValue(), 'Reference B')

  await first.getByRole('textbox', { name: '工作集名称', exact: true }).fill('Transient Reference A')
  await first.waitForFunction(async () => (await window.workWindowAPI.inspect()).value.draft?.name === 'Transient Reference A')
  first.once('dialog', d => d.dismiss())
  await first.getByRole('button', { name: '关闭工作窗口 Transient Reference A', exact: true }).click()
  assert.equal(first.isClosed(), false)

  await page.getByRole('link', { name: '资料库管理', exact: true }).click()
  await page.getByTestId('library-close').click()
  const transitionDialog = page.getByRole('dialog', { name: '切换或关闭素材库', exact: true })
  await transitionDialog.waitFor()
  await transitionDialog.getByRole('button', { name: '继续编辑', exact: true }).click()
  await transitionDialog.waitFor({ state: 'detached' })
  assert.equal((await page.evaluate(() => window.damClient.library.inspect())).state, 'ready')
  assert.equal(await first.getByRole('textbox', { name: '工作集名称', exact: true }).inputValue(), 'Transient Reference A')
  if (await page.getByRole('button', { name: '关闭资料库管理' }).isVisible()) await page.getByRole('button', { name: '关闭资料库管理' }).click()
  await work.click()

  await first.getByRole('textbox', { name: '工作集名称', exact: true }).fill(savedName)
  await first.getByRole('button', { name: `保存 ${savedName}`, exact: true }).click()
  await first.waitForFunction(() => document.querySelector('.window-title small')?.textContent.includes('已保存'))

  // Reorder, pin toggle, and real BrowserWindow bounds persistence.
  await first.getByRole('button', { name: `后移 ${assets[0].title}`, exact: true }).click()
  await first.getByRole('button', { name: `保存 ${savedName}`, exact: true }).click()
  await first.waitForFunction(() => document.querySelector('.window-title small')?.textContent.includes('已保存'))
  assert.deepEqual((await catalog(page)).sets.find(s => s.id === a.id).assetIds, [assets[1].id, assets[0].id])

  await first.getByRole('button', { name: `取消置顶 ${savedName}`, exact: true }).click()
  await first.getByRole('button', { name: `开启置顶 ${savedName}`, exact: true }).waitFor()

  const nativeA = await app.browserWindow(first)
  const nativeB = await app.browserWindow(second)
  await nativeA.evaluate(w => w.setBounds({ x: 80, y: 95, width: 430, height: 610 }))
  await first.getByRole('button', { name: `保存 ${savedName}`, exact: true }).click()
  await first.waitForFunction(() => document.querySelector('.window-title small')?.textContent.includes('已保存'))
  const actual = await nativeA.evaluate(w => w.getBounds())

  // ADR0494 retained destination for notes: per-asset Focus notebook inside the work window.
  await first.getByRole('button', { name: `查看参考 ${assets[1].title}`, exact: true }).focus()
  await first.keyboard.press('Space')
  await first.getByRole('dialog', { name: '专注模式', exact: true }).waitFor()
  await first.locator('.canvas-image-frame img').waitFor()
  assert.equal(await first.locator('.focus-filmstrip button').count(), 2)
  await first.getByRole('button', { name: '添加笔记', exact: true }).click()
  await first.getByRole('button', { name: '切换 笔记 2', exact: true }).waitFor()
  await first.getByRole('button', { name: '矩形', exact: true }).click()
  const r = await first.locator('.canvas-image-frame').boundingBox()
  await first.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.2)
  await first.mouse.down()
  await first.mouse.move(r.x + r.width * 0.6, r.y + r.height * 0.6, { steps: 5 })
  await first.mouse.up()
  await first.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
  await first.getByText('笔记已保存到当前素材库，原图未改变。', { exact: true }).waitFor()
  assert.equal(await first.locator('[data-note-element=rect]').count(), 1)
  await first.getByRole('button', { name: '切换 Saved reference', exact: true }).click()
  await first.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
  await first.getByText('笔记已保存到当前素材库，原图未改变。', { exact: true }).waitFor()
  await first.keyboard.press('Escape')
  await first.getByRole('dialog', { name: '专注模式', exact: true }).waitFor({ state: 'detached' })

  await first.getByRole('button', { name: `隐藏 ${savedName}`, exact: true }).click()
  assert.equal(await nativeA.evaluate(w => w.isVisible()), false)
  await page.getByRole('button', { name: '恢复工作窗口', exact: true }).click()
  assert.equal(await nativeA.evaluate(w => w.isVisible()), true)
  await page.screenshot({ path: path.join(evidence, 'work-sets.png') })
  await first.screenshot({ path: path.join(evidence, 'work-window-a.png') })
  await second.screenshot({ path: path.join(evidence, 'work-window-b.png') })

  // ADR0494 replacement destination for colors: independent Palette Folder (no '添加到工作窗口…', no system clipboard read).
  await all.click()
  await page.locator(`[id="asset-card-open-${assets[0].id}"]`).click()
  const color = page.locator('.lc-side-details .palette button').first()
  await color.waitFor()
  const hex = (await color.getAttribute('aria-label')).replace('复制颜色 ', '').toUpperCase()
  await color.click({ button: 'right' })
  assert.equal(await page.getByRole('menuitem', { name: '添加到工作窗口…', exact: true }).count(), 0, 'ADR0494 retired color-to-work-window menu item must not resurrect')
  await page.getByRole('menuitem', { name: '添加到色板…', exact: true }).click()
  modal = page.getByRole('dialog', { name: '收藏颜色', exact: true })
  await modal.getByRole('textbox', { name: '文件夹名称' }).fill('Work Set Swatches')
  await modal.getByRole('button', { name: '保存颜色', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  const paletteFolder = (await readOrganization(page)).folders.find(f => f.name === 'Work Set Swatches' && f.kind === 'palette')
  assert.ok(paletteFolder && paletteFolder.colors.some(c => c.hex.toUpperCase() === hex), 'Color must persist to independent palette folder')
  await folders.click()
  await page.getByRole('button', { name: '打开文件夹 Work Set Swatches', exact: true }).click()
  await page.getByRole('button', { name: `复制收藏颜色 ${hex}`, exact: true }).waitFor()

  // Remove member from work set without deleting library asset; single remaining reference fills 1 column.
  await first.getByRole('button', { name: `从 ${savedName} 移除 ${assets[0].title}`, exact: true }).click()
  await first.getByRole('button', { name: `保存 ${savedName}`, exact: true }).click()
  await first.waitForFunction(() => document.querySelector('.window-title small')?.textContent.includes('已保存'))
  assert.equal((await page.evaluate(() => window.damClient.listAssets())).length, assets.length)
  assert.equal(await first.locator('.reference-grid').evaluate(e => getComputedStyle(e).gridTemplateColumns.split(' ').length), 1, 'One reference fills the grid without a blank column')

  // Return/add entry reaches the main work-set editor even from Settings.
  await page.evaluate(() => { location.hash = '#/settings' })
  await page.waitForURL('**/settings')
  await first.getByRole('button', { name: '添加参考', exact: true }).click()
  modal = page.getByRole('dialog', { name: '加入工作集', exact: true })
  await modal.waitFor()
  assert.equal(await modal.getByRole('combobox', { name: '目标工作集' }).inputValue(), a.id)
  await modal.getByRole('button', { name: '取消', exact: true }).click()

  await work.click()
  await page.getByRole('button', { name: '收起资料库', exact: true }).click()
  const mainWindow = await app.browserWindow(page)
  assert.equal(await mainWindow.evaluate(w => w.isVisible()), false)
  assert.equal(await nativeB.evaluate(w => w.isVisible()), true)
  await mainWindow.evaluate(w => w.show())

  await Promise.all([second.waitForEvent('close'), second.getByRole('button', { name: '关闭工作窗口 Reference B', exact: true }).click()])
  assert.equal((await catalog(page)).sets.find(s => s.id === b.id).layout.open, false)
  await openDesktopWindow(page, 'Reference B')
  const secondReopened = await windowFor(app, b.id)

  await page.getByRole('link', { name: '资料库管理', exact: true }).click()
  await Promise.all([first.waitForEvent('close'), secondReopened.waitForEvent('close'), page.getByTestId('library-close').click()])
  assert.equal(first.isClosed(), true)
  assert.equal(app.windows().filter(p => p.url().includes('#/work-window')).length, 0)
  await page.getByTestId('library-reopen').click()
  await page.locator('.lc-card').first().waitFor()
  await work.click()
  await page.getByRole('button', { name: '恢复工作窗口', exact: true }).click()
  await windowFor(app, a.id)
  await windowFor(app, b.id)

  assert.deepEqual(nativeErrors, [])
  app.off('window', watch)
  await all.click()
  return { a: a.id, b: b.id, name: savedName, paletteId: paletteFolder.id, color: hex, geometry: actual, assetId: assets[1].id }
}

export async function verifyWorkSetsRestored(page, app, saved) {
  const c = await catalog(page)
  const a = c.sets.find(s => s.id === saved.a)
  assert.equal(a.name, saved.name)
  assert.equal('note' in a, false)
  assert.equal('colors' in a, false)
  assert.deepEqual(a.assetIds, [saved.assetId])
  assert.equal(a.layout.pinned, false)

  // Verify independent palette folder survived restart.
  const org = await readOrganization(page)
  const palette = org.folders.find(f => f.id === saved.paletteId && f.kind === 'palette')
  assert.ok(palette && palette.colors.some(item => item.hex.toUpperCase() === saved.color))

  await page.getByRole('button', { name: '工作模式', exact: true }).click()
  await page.getByRole('button', { name: '恢复工作窗口', exact: true }).click()
  const first = await windowFor(app, saved.a)
  await windowFor(app, saved.b)
  const w = await app.browserWindow(first)
  const bounds = await w.evaluate(w => w.getBounds())
  assert.equal(bounds.width, saved.geometry.width)
  assert.equal(bounds.height, saved.geometry.height)
  assert.equal(await w.evaluate(w => w.isAlwaysOnTop()), false)
  assert.equal(await first.getByRole('textbox', { name: '工作集名称', exact: true }).inputValue(), saved.name)
  assert.equal(await first.getByRole('textbox', { name: '工作备注' }).count(), 0)
  assert.equal(await first.locator('[aria-label^="复制工作颜色"]').count(), 0)
  await page.getByRole('button', { name: '全部', exact: true }).click()
}
