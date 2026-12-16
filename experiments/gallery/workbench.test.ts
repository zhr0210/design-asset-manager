import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openLab } from './launch.ts'
import { brief } from './corpus.ts'
import { mkdirSync } from 'node:fs'
const evidence = '../../.scratch/gallery'
mkdirSync(evidence, { recursive: true })
test('desktop and browser retain query, order, focus, scroll and drafts. Reviewed work reopens on the peer', async (t) => {
  const lab = await openLab({ infer: async () => '冷绿玻璃，逆光拍摄' })
  t.after(() => lab.close())
  const [desktop, web] = lab.pages
  for (const [i, page] of lab.pages.entries()) {
    page.setDefaultTimeout(4000)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const input = page.getByRole('textbox', { name: '搜索素材' })
    const folder = page.getByLabel('文件夹')
    await input.fill(brief)
    await input.press('Enter')
    await folder.selectOption('夜色')
    await page.getByRole('checkbox', { name: '勾选 dew.png' }).check()
    await folder.selectOption('微光')
    const mist = page.getByRole('checkbox', { name: '勾选 mist.png' })
    await mist.check()
    await button('助手').press('Enter')
    const question = page.getByRole('textbox', { name: '提问' })
    await question.fill('反推提示词')
    await mist.uncheck()
    assert.match(await page.getByRole('list', { name: '本次附件' }).innerText(), /dew.png.*mist.png/s)
    await button('返回搜索').press('Enter')
    assert.equal(await input.inputValue(), brief)
    assert.equal(await folder.inputValue(), '微光')
    await button('助手').click()
    assert.equal(await question.inputValue(), '反推提示词')
    await button('返回搜索').click()
    await button('设置').press('Enter')
    await button('返回画廊').press('Enter')
    assert.ok(await button('设置').evaluate((el) => el === document.activeElement))
    await page.screenshot({ path: evidence + '/' + i + '-gallery.png' })
  }
  await desktop.getByText('助手', { exact: true }).click()
  await desktop.getByText('确认发送', { exact: true }).click()
  await desktop.getByText('送到检查器').click()
  await desktop.getByText('确认保存').click()
  await desktop.getByText('已保存', { exact: true }).waitFor()
  await web.reload()
  await web.getByText('冷绿玻璃，逆光拍摄', { exact: true }).waitFor()
})

test('a selected view contributes a contextual preview and falls back after crash or disable', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const page = lab.pages[1]
  page.setDefaultTimeout(2500)
  const click = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true }).click()
  await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  await click('设置')
  await click('插件与固定操作')
  await click('启用参考插件')
  await click('使用清单视图')
  await click('返回画廊')
  await page.getByRole('list', { name: '清单视图' }).waitFor()
  await click('预览所选')
  await page.getByRole('dialog').getByRole('img', { name: 'mist.png' }).waitFor()
  await page.keyboard.press('Escape')
  await click('设置')
  await click('模拟崩溃')
  await page.getByText('已恢复内置画廊').waitFor()
  await click('返回画廊')
  await page.getByRole('region', { name: '素材' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '预览所选' }).count(), 0)
})

test('keyboard pins can be reordered, narrow dark layout keeps controls in reach, composition never sends', async (t) => {
  const lab = await openLab({ infer: async () => '不应发送' })
  t.after(() => lab.close())
  const web = lab.pages[1]
  web.setDefaultTimeout(2400)
  await web.setViewportSize({ width: 420, height: 720 })
  await web.emulateMedia({ colorScheme: 'dark' })
  const press = (name: string) => web.getByRole('button', { name, exact: true }).press('Enter')
  await press('设置')
  await web.getByText('插件与固定操作').click()
  await press('固定 全部')
  await press('固定 刷新')
  await press('上移 刷新')
  await press('返回画廊')
  const rail = web.getByRole('navigation')
  assert.deepEqual(await rail.getByRole('button').allTextContents(), ['导航', '刷新', '全部', '设置'])
  const q = web.getByLabel('搜索素材')
  await q.fill('mist')
  await q.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await web.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  await press('助手')
  const question = web.getByLabel('提问')
  await question.fill('测试')
  await question.press('Enter')
  await web.screenshot({ path: evidence + '/dark-narrow.png' })
  assert.equal(await web.getByRole('button', { name: '送到检查器' }).count(), 0)
  assert.ok(await web.getByRole('button', { name: '确认发送' }).isEnabled())
  assert.equal(await web.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
})

test('a dropped commit response recovers the same receipt after reload, without overwriting the peer draft', async (t) => {
  const lab = await openLab({ infer: async () => '双端草稿' })
  t.after(() => lab.close())
  for (const page of lab.pages) {
    page.setDefaultTimeout(5000)
    await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
    await page.getByRole('button', { name: '助手' }).click()
    await page.getByLabel('提问').fill('反推')
    await page.getByText('确认发送').click()
    await page.getByText('送到检查器').click()
  }
  const [desktop, web] = lab.pages
  await desktop.getByLabel('推演提示词').fill('桌面新稿')
  await desktop.route('**/rpc', async (route) => {
    if (route.request().postDataJSON().method !== 'review') return route.continue()
    await route.fetch()
    await route.abort()
  })
  await desktop.getByText('确认保存').click()
  await desktop.getByText(/结果未知/).waitFor()
  await desktop.reload()
  await desktop.getByText('查回执').click()
  await desktop.getByText('已保存', { exact: true }).waitFor()
  await web.getByText('确认保存').click()
  await web.getByText(/内容冲突.*桌面新稿/).waitFor()
  assert.equal(await web.getByLabel('推演提示词').inputValue(), '双端草稿')
})

test('offline fallback, pinning, viewport and Escape preserve the visible scroll anchor', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const page = lab.pages[1]
  page.setDefaultTimeout(3000)
  await page.setViewportSize({ width: 640, height: 500 })
  await page.getByLabel('搜索素材').fill('dew.png')
  await page.getByLabel('搜索素材').press('Enter')
  await page.getByText(/图文未就绪.*文字 6 张/).waitFor()
  await page.getByLabel('搜索素材').fill('')
  await page.getByLabel('搜索素材').press('Enter')
  await page.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  const grid = page.getByRole('region', { name: '素材' })
  const anchor = await grid.evaluate((el) => el.scrollTop)
  assert.ok(anchor > 0)
  await page.getByRole('button', { name: '助手' }).click()
  await page.keyboard.press('Escape')
  await page.getByLabel('搜索素材').waitFor()
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: '返回画廊' }).click()
  assert.equal(await grid.evaluate((el) => el.scrollTop), anchor)
})

test('unsupported plugin versions and requests for more rights fail closed, with built-in controls preserved', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const page = lab.pages[1]
  page.setDefaultTimeout(3000)
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByText('插件与固定操作').click()
  for (const [api, permissions] of [
    ['1.0', ['selection', 'preview']],
    ['0.1-experimental', ['selection', 'preview', 'write']],
  ]) {
    await page.route(
      '**/plugin.js',
      (route) =>
        route.fulfill({
          contentType: 'text/javascript',
          body:
            'postMessage(' +
            JSON.stringify({
              type: 'register',
              api,
              permissions,
              view: 'list',
              command: 'preview',
              when: 'selected',
            }) +
            ')',
        }),
      { times: 1 },
    )
    await page.getByRole('button', { name: '启用参考插件' }).click()
    await page.getByText('已恢复内置画廊').waitFor()
    assert.equal(await page.getByRole('button', { name: '使用清单视图' }).count(), 0)
  }
})

test('ordered selection reopens in its own preview window and closes when the provider is disabled', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const page = lab.pages[1]
  page.setDefaultTimeout(3000)
  const click = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true }).click()
  for (const name of ['moon', 'mist'])
    await page.getByRole('checkbox', { name: '勾选 ' + name + '.png' }).check()
  await click('设置')
  await click('插件与固定操作')
  await click('启用参考插件')
  await click('返回画廊')
  for (let i = 0; i < 2; i++) {
    const opened = page.waitForEvent('popup')
    await click('独立预览')
    const preview = await opened
    await preview.getByRole('img', { name: 'mist.png' }).waitFor()
    assert.deepEqual(
      await preview.getByRole('img').evaluateAll((images) => images.map((img) => img.getAttribute('alt'))),
      ['moon.png', 'mist.png'],
    )
    if (!i) await preview.close()
    else {
      await click('设置')
      await Promise.all([preview.waitForEvent('close'), click('停用')])
    }
  }
})

test('both windows cancel a running request, keep the draft and remove access from the address bar', async (t) => {
  const lab = await openLab({
    infer: async (_, __, signal) =>
      new Promise((resolve) => signal.addEventListener('abort', () => resolve('迟到回答'))),
  })
  t.after(() => lab.close())
  for (const page of lab.pages) {
    page.setDefaultTimeout(4000)
    await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
    await page.getByText('助手', { exact: true }).click()
    await page.getByLabel('提问').fill('草稿')
    await page.getByText('确认发送').click()
    await page.getByText('取消任务').click()
    await page.getByText('已取消', { exact: true }).waitFor()
    await page.getByText('返回搜索').click()
    await page.getByText('助手', { exact: true }).click()
    assert.equal(await page.getByLabel('提问').inputValue(), '草稿')
    assert.equal(await page.getByText('送到检查器').isVisible(), false)
    assert.equal(new URL(page.url()).hash, '')
  }
})
