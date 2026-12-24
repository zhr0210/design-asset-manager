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
    await page.getByText(/2\/2 张.*文字 6 张/).waitFor()
    await folder.selectOption('夜色')
    await page.getByText(/1\/1 张.*文字 3 张/).waitFor()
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
    await page.screenshot({
      animations: 'disabled',
      path: evidence + '/' + i + '-gallery.png',
    })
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
  await web.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  await q.fill('mist')
  await q.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await web.getByRole('checkbox').count(), 0)
  await web.getByText('回车搜索', { exact: true }).waitFor()
  await q.press('Enter')
  await web.getByText(/1\/1 张/).waitFor()
  await press('助手')
  const question = web.getByLabel('提问')
  await question.fill('测试')
  await question.press('Enter')
  await web.screenshot({
    animations: 'disabled',
    path: evidence + '/dark-narrow.png',
  })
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
  await web.getByRole('button', { name: '确认保存' }).click()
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
  assert.ok(await button(page, '助手').evaluate((el) => el === document.activeElement))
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
    ['0.2-experimental', ['selection', 'preview', 'write']],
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
              panel: 'selection-preview',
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

test('an edit to the second attachment blocks saving the derived draft to the first', async (t) => {
  const lab = await openLab({ infer: async () => '双图描述' })
  t.after(() => lab.close())
  const [desktop, web] = lab.pages
  for (const page of lab.pages) {
    page.setDefaultTimeout(3000)
    if (page === desktop) await page.getByRole('checkbox', { name: '勾选 dew.png' }).first().check()
    await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
    await page.getByText('助手', { exact: true }).click()
    await page.getByLabel('提问').fill('描述')
    await page.getByText('确认发送').click()
    await page.getByText('送到检查器').click()
  }
  await web.getByRole('button', { name: '确认保存' }).click()
  await web.getByText('已保存', { exact: true }).waitFor()
  await desktop.getByText('确认保存').click()
  const feedback = desktop.getByRole('dialog').getByRole('status')
  await feedback.getByText(/.+/).waitFor()
  assert.match(await feedback.innerText(), /附件已换版/)
  assert.equal(await desktop.getByLabel('推演提示词').inputValue(), '双图描述')
  await web.reload()
  await web.getByText(/dew.png.*夜色.*v1/).waitFor()
})

test('a pending review after a lost request resumes only with explicit confirmation', async (t) => {
  const lab = await openLab({ infer: async () => '可恢复建议' })
  t.after(() => lab.close())
  const web = lab.pages[1]
  web.setDefaultTimeout(3500)
  await web.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  await web.getByText('助手', { exact: true }).click()
  await web.getByLabel('提问').fill('描述')
  await web.getByText('确认发送').click()
  await web.getByText('送到检查器').click()
  await web.route('**/rpc', (route) =>
    route.request().postDataJSON().method === 'review' ? route.abort() : route.continue(),
  )
  await web.getByRole('button', { name: '确认保存' }).click()
  await web.getByText(/结果未知/).waitFor()
  await web.unroute('**/rpc')
  await web.reload()
  await web.getByText('查回执').click()
  await web
    .getByRole('dialog')
    .getByRole('status')
    .getByText(/pending|等待确认/)
    .waitFor()
  assert.ok(await web.getByRole('button', { name: '确认保存' }).isEnabled())
  await web.getByRole('button', { name: '确认保存' }).click()
  await web.getByText('已保存', { exact: true }).waitFor()
  await web.reload()
  await web.getByText(/mist.png.*v2/).waitFor()
})

test('search reports failure and a refreshed version no longer counts as an old selection', async (t) => {
  const lab = await openLab({ infer: async () => '核对' })
  t.after(() => lab.close())
  const [a, b] = lab.pages
  for (const page of lab.pages) {
    page.setDefaultTimeout(3000)
    await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  }
  await a.getByText('助手', { exact: true }).click()
  await a.getByLabel('提问').fill('描述')
  await a.getByText('确认发送').click()
  await a.getByText('送到检查器').click()
  await a.getByText('确认保存').click()
  await a.getByText('已保存', { exact: true }).waitFor()
  await b.route('**/rpc', (r) => r.abort(), { times: 1 })
  await b.getByRole('button', { name: '重新查询' }).click()
  await b.getByText(/查询失败/).waitFor()
  await b.getByRole('button', { name: '重新查询' }).click()
  await b.getByText(/mist.png.*v2/).waitFor()
  await b.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  assert.equal(await b.getByText(/已选 \d/).innerText(), '已选 1')
})
test('an interrupted analysis status check resumes without submitting a new job', async (t) => {
  const lab = await openLab({ infer: async () => '恢复成功' })
  t.after(() => lab.close())
  const page = lab.pages[1]
  page.setDefaultTimeout(3000)
  await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  await page.getByText('助手', { exact: true }).click()
  await page.getByLabel('提问').fill('描述')
  let starts = 0,
    drop = true
  await page.route('**/rpc', (r) => {
    const method = r.request().postDataJSON().method
    if (method === 'start') starts++
    if (method === 'status' && drop) {
      drop = false
      return r.abort()
    }
    return r.continue()
  })
  await page.getByText('确认发送').click()
  await page.getByText('核对任务').click()
  await page.getByText(/恢复成功/).waitFor()
  assert.equal(starts, 1)
})

test('an enlarged list uses plugin-supplied row labels and uninstall preserves saved edits', async (t) => {
  const lab = await openLab({ infer: async () => '换成自然光' })
  t.after(() => lab.close())
  const page = lab.pages[1]
  page.setDefaultTimeout(4000)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.setViewportSize({ width: 640, height: 720 })
  await page.evaluate(() => {
    document.documentElement.style.zoom = '125%'
  })
  await page.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  await click('设置')
  await page.getByText('插件与固定操作').click()
  await click('启用参考插件')
  await click('使用清单视图')
  await click('返回画廊')
  await page.getByRole('list', { name: '清单视图' }).getByText('第 2 张', { exact: true }).waitFor()
  await page.screenshot({
    animations: 'disabled',
    path: evidence + '/zoom-list.png',
  })
  for (const name of ['导航', '设置', '助手'])
    assert.ok(
      await page
        .getByRole('button', { name, exact: true })
        .evaluate(
          (el) => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight,
        ),
      name,
    )
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('助手')
  await page.getByLabel('提问').fill('修改建议')
  await click('确认发送')
  await click('送到检查器')
  await page.getByLabel('保存字段').selectOption('revision')
  await click('确认保存')
  await page.getByText('已保存', { exact: true }).waitFor()
  await click('关闭')
  await click('返回搜索')
  await click('设置')
  await click('卸载')
  await page.getByText('已卸载参考插件').waitFor()
  await click('返回画廊')
  await click('重新查询')
  await page.getByRole('region', { name: '素材' }).getByText('修改建议 · 换成自然光').waitFor()
  assert.equal(await page.getByRole('button', { name: '预览所选' }).count(), 0)
})

test('a late search cannot replace the item under a held pointer', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const page = lab.pages[1]
  page.setDefaultTimeout(4000)
  const moon = page.getByRole('checkbox', { name: '勾选 moon.png' })
  await moon.waitFor()
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  await page.route(
    '**/rpc',
    async (route) => {
      started.resolve()
      await gate.promise
      await route.continue()
    },
    { times: 1 },
  )
  const input = page.getByLabel('搜索素材')
  await button(page, '重新查询').click()
  await started.promise
  await moon.hover()
  await page.mouse.down()
  await page.keyboard.press('Shift')
  gate.resolve()
  await page.getByText(/保留当前顺序/).waitFor()
  await page.mouse.up()
  assert.ok(await moon.isChecked())
  await input.fill('mist.png')
  assert.equal(await moon.count(), 0)
  await input.press('Enter')
  await page.getByText(/1\/1 张/).waitFor()
  assert.ok(await page.getByText('已选 1').isVisible())
})

import type { Page } from 'playwright'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
async function ask(p: Page, name = 'mist', question = '反推') {
  p.setDefaultTimeout(3500)
  await p.getByRole('checkbox', { name: '勾选 ' + name + '.png' }).check()
  await button(p, '助手').click()
  await p.getByLabel('提问').fill(question)
  await button(p, '确认发送').click()
}
async function loseResponse(p: Page, method: string) {
  await p.route('**/rpc', async (r) => {
    if (r.request().postDataJSON().method !== method) return r.continue()
    await r.fetch()
    await r.abort()
  })
}
test('lost start response recovers the accepted analysis even after refresh', async (t) => {
  let starts = 0
  const lab = await openLab({ infer: async () => '原任务 ' + ++starts })
  t.after(() => lab.close())
  const p = lab.pages[1]
  await loseResponse(p, 'start')
  await ask(p)
  await p.getByText(/任务未确认/).waitFor()
  assert.ok(await button(p, '确认发送').isDisabled())
  await p.reload()
  await button(p, '核对任务').click()
  await p.getByText(/原任务 1/).waitFor()
  assert.equal(starts, 1)
})

test('edited drafts belong to one asset and field across closing and reopening', async (t) => {
  const lab = await openLab({ infer: async () => '原建议' })
  t.after(() => lab.close())
  const p = lab.pages[1]
  await ask(p)
  await button(p, '送到检查器').click()
  await p.getByLabel('推演提示词').fill('手改')
  await p.getByLabel('保存字段').selectOption('revision')
  assert.equal(await p.getByLabel('修改建议').inputValue(), '原建议')
  await p.getByLabel('修改建议').fill('另一个草稿')
  await button(p, '关闭').click()
  await button(p, '送到检查器').click()
  await p.getByLabel('保存字段').selectOption('prompt')
  assert.equal(await p.getByLabel('推演提示词').inputValue(), '手改')
  await p.getByLabel('保存字段').selectOption('revision')
  assert.equal(await p.getByLabel('修改建议').inputValue(), '另一个草稿')
})

test('conflict reopens the edited draft and requires explicit adoption of the reviewed version', async (t) => {
  const lab = await openLab({ infer: async () => '初稿' })
  t.after(() => lab.close())
  const [a, b] = lab.pages
  for (const p of lab.pages) {
    await ask(p)
    await button(p, '送到检查器').click()
    await p.getByLabel('推演提示词').fill(p === a ? '他端稿' : '手改稿')
  }
  await b.route('**/rpc', (r) => (r.request().postDataJSON().method === 'latest' ? r.abort() : r.continue()))
  for (const p of lab.pages) {
    await button(p, '确认保存').click()
    await p.getByText(p === a ? /^已保存$/ : /内容冲突.*他端稿/).waitFor()
  }
  await b.unroute('**/rpc')
  await button(b, '关闭').click()
  await button(b, '送到检查器').click()
  assert.equal(await b.getByLabel('推演提示词').inputValue(), '手改稿')
  assert.ok(await button(b, '确认保存').isDisabled())
  await button(b, '核对后采用当前版本为基准').click()
  await button(b, '确认保存').click()
  await b.getByText('已保存', { exact: true }).waitFor()
  await a.reload()
  await a.getByText(/mist.png.*v3/).waitFor()
  await a.getByText('手改稿', { exact: true }).waitFor()
})

test('an older receipt cannot dismiss a more recent answer', async (t) => {
  const lab = await openLab({ infer: async (_, q) => q })
  t.after(() => lab.close())
  const p = lab.pages[1]
  await ask(p)
  await button(p, '送到检查器').click()
  await loseResponse(p, 'review')
  await button(p, '确认保存').click()
  await p.getByText(/结果未知/).waitFor()
  await p.unroute('**/rpc')
  await button(p, '关闭').click()
  await button(p, '返回搜索').click()
  await button(p, '取消勾选').click()
  await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  await button(p, '助手').click()
  await button(p, '按当前勾选更新').click()
  await p.getByLabel('提问').fill('月光')
  await button(p, '确认发送').click()
  await button(p, '送到检查器').click()
  await button(p, '查回执').click()
  await p.getByText('已保存', { exact: true }).waitFor()
  await button(p, '关闭').click()
  await button(p, '送到检查器').click()
  assert.equal(await p.getByLabel('推演提示词').inputValue(), '月光')
  await p.getByText(/推演建议 → moon.png/).waitFor()
})
test('model information failure leaves unrelated controls and search usable', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(2000)
  await p.route('**/rpc', (r) => (r.request().postDataJSON().method === 'model' ? r.abort() : r.continue()))
  await p.reload()
  await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  await button(p, '设置').click()
  await button(p, '返回画廊').click()
  await button(p, '助手').click()
  assert.ok(await button(p, '确认发送').isDisabled())
})

test('expired workbench can obtain a fresh grant and check the old commit without reviving selections', async (t) => {
  let now = 0
  const lab = await openLab({
    clock: () => now,
    infer: async () => '过期前的建议',
  })
  t.after(() => lab.close())
  const p = lab.pages[1]
  await ask(p)
  await button(p, '送到检查器').click()
  await loseResponse(p, 'review')
  await button(p, '确认保存').click()
  await p.getByText(/结果未知/).waitFor()
  now = 3600001
  await p.reload()
  await button(p, '查回执').click()
  await button(p, '重新申请会话').click()
  await button(p, '查回执').click()
  await p.getByText('已保存', { exact: true }).waitFor()
  await button(p, '关闭').click()
  await p.getByText(/mist.png.*v2/).waitFor()
  assert.equal(await p.getByRole('checkbox', { checked: true }).count(), 0)
})

test('external proposals require a trusted review and cannot survive revoked access', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const [p, peer] = lab.pages
  p.setDefaultTimeout(2500)
  const c = lab.host.connect('agent', ['search', 'propose', 'receipt'])
  const ref = (await c.search({ query: 'mist' })).items[0].ref
  const id = c.propose(ref, '不可信文本')
  await button(p, '核对外部提案').click()
  const dialog = p.getByRole('dialog')
  await dialog.getByText('不可信文本', { exact: true }).waitFor()
  await dialog.getByText(/agent.*mist.png/).waitFor()
  assert.equal(c.receipt(id).state, 'pending')
  await button(p, '拒绝提案').click()
  await dialog.getByText('已拒绝', { exact: true }).waitFor()
  assert.equal(c.receipt(id).state, 'rejected')
  await button(p, '关闭').click()
  c.propose(ref, '已撤权')
  await button(p, '核对外部提案').click()
  await dialog.getByText('已撤权', { exact: true }).waitFor()
  lab.host.revoke('agent')
  await button(p, '批准提案').click()
  await dialog.getByText(/失效/).waitFor()
  await peer.reload()
  await peer.getByText(/mist.png.*v1/).waitFor()
})

test('plugin panel rereads a missed selection and loses its window and references on library switch', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(2500)
  const click = (name: string) => button(p, name).click()
  await p.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  await click('设置')
  await p.getByText('插件与固定操作').click()
  await click('启用参考插件')
  await click('返回画廊')
  await click('预览所选')
  await button(p, '重新读取选区').click()
  await p.getByRole('dialog').getByRole('img', { name: 'mist.png' }).waitFor()
  await click('关闭预览')
  const opened = p.waitForEvent('popup')
  await click('独立预览')
  const popup = await opened
  const closed = popup.waitForEvent('close', { timeout: 3500 })
  lab.host.switchToEmptyLibrary()
  await closed
  await p.getByText(/0\/0 张/).waitFor()
  assert.equal(await p.getByRole('checkbox').count(), 0)
  assert.equal(await button(p, '独立预览').count(), 0)
})

test('pending review retired at expiry frees the inbox without dropping its draft', async (t) => {
  let now = 0
  const lab = await openLab({ clock: () => now, infer: async () => '模型稿' })
  t.after(() => lab.close())
  const p = lab.pages[1]
  await ask(p)
  await button(p, '送到检查器').click()
  await p.getByLabel('推演提示词').fill('过期手稿')
  await p.route('**/rpc', (r) => (r.request().postDataJSON().method === 'review' ? r.abort() : r.continue()))
  await button(p, '确认保存').click()
  await p.getByText(/结果未知/).waitFor()
  await p.unroute('**/rpc')
  now = 3601000
  await button(p, '查回执').click()
  await button(p, '重新申请会话').click()
  await button(p, '查回执').click()
  await p.getByText(/过期未保存/).waitFor()
  await button(p, '关闭').click()
  await ask(p)
  await button(p, '送到检查器').click()
  assert.equal(await p.getByLabel('推演提示词').inputValue(), '过期手稿')
  await button(p, '沿用本端草稿核对新建议').click()
  await button(p, '确认保存').click()
  await p.getByText('已保存', { exact: true }).waitFor()
})

test('a lost external approval response is verifiable after a refresh', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(2500)
  const c = lab.host.connect('external-agent', ['search', 'propose', 'receipt'])
  const id = c.propose((await c.search({ query: 'mist' })).items[0].ref, '被核对的结果')
  await loseResponse(p, 'decide')
  await button(p, '核对外部提案').click()
  await button(p, '批准提案').click()
  await p.getByText(/结果未知/).waitFor()
  await p.reload()
  await button(p, '核对外部提案').click()
  await p
    .getByRole('dialog')
    .getByText(new RegExp('external-agent.*已保存.*' + id))
    .waitFor()
  assert.equal(c.receipt(id).state, 'committed')
  await p.getByText(/mist.png.*v2/).waitFor()
})

test('a delayed request from the expired transport cannot use the replacement grant', async (t) => {
  let now = 0
  const lab = await openLab({ clock: () => now })
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(4000)
  await p.getByText(/6\/6 张/).waitFor()
  const headers = Promise.withResolvers<Record<string, string>>()
  await p.route(
    '**/rpc',
    (r) => {
      headers.resolve(r.request().headers())
      return r.continue()
    },
    { times: 1 },
  )
  now = 3600001
  await button(p, '重新查询').click()
  await button(p, '重新申请会话').click()
  await p.getByText(/6\/6 张/).waitFor()
  const replay = await p.request.post(new URL('/rpc', p.url()).toString(), {
    headers: await headers.promise,
    data: { method: 'search', args: [{ query: '', folder: '', mode: 'text' }, []] },
  })
  assert.equal((await replay.json()).value === undefined, true)
})

test('a click completed during a refresh keeps the original result until an explicit retry', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(2300)
  const box = p.getByRole('checkbox', { name: '勾选 mist.png' })
  await box.waitFor()
  const delayed = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  await p.route('**/rpc', async (route) => {
    if (route.request().postDataJSON().method !== 'search') return route.continue()
    delayed.resolve()
    await resume.promise
    await route.continue()
  })
  await button(p, '重新查询').click()
  await delayed.promise
  await box.check()
  resume.resolve()
  await p.getByText(/保留当前顺序/).waitFor()
  assert.ok(await box.isChecked())
  await button(p, '重新查询').click()
  await p.getByText(/6\/6 张/).waitFor()
  assert.ok(await box.isChecked())
})

test('an interrupted proposal recovers its own number before approval', async (t) => {
  const lab = await openLab({ infer: async () => '草稿' })
  t.after(() => lab.close())
  const p = lab.pages[1]
  await ask(p)
  await button(p, '送到检查器').click()
  await loseResponse(p, 'propose')
  await button(p, '确认保存').click()
  await p.getByText(/结果未知/).waitFor()
  await p.reload()
  await button(p, '查回执').click()
  await p.getByText(/等待确认/).waitFor()
  await button(p, '确认保存').click()
  await p.getByText('已保存', { exact: true }).waitFor()
  await p.reload()
  await p.getByText(/mist.png.*v2/).waitFor()
  await p.getByText('提示词来源', { exact: true }).click()
  await p.getByText(/测试替身.*mist.png.*v1.*人工确认/).waitFor()
})

test('plugin command is shared with shortcuts and rereading a changed selection expires its preview', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(2300)
  await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  await p.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  await button(p, '设置').click()
  await p.getByText('插件与固定操作').click()
  await button(p, '启用参考插件').click()
  await button(p, '返回画廊').click()
  await button(p, '预览所选').waitFor()
  await p.route('**/rpc', (r) => (r.request().postDataJSON().method === 'preview' ? r.abort() : r.continue()))
  await p.keyboard.press('Alt+p')
  await p.getByText(/连接或任务不可用/).waitFor()
  assert.equal(await p.getByRole('checkbox', { checked: true }).count(), 2)
  await p.unroute('**/rpc')
  await p.keyboard.press('Alt+p')
  await button(p, '重新读取选区').waitFor()
  const peer = lab.host.connect('other', ['search', 'propose'])
  lab.host.review(peer.propose((await peer.search({ query: 'mist' })).items[0].ref, '改稿'), true)
  await button(p, '重新读取选区').click()
  await p.getByText('已选 1', { exact: true }).waitFor()
  await p.getByRole('dialog').getByRole('img', { name: 'moon.png' }).waitFor()
  assert.equal(await p.getByRole('checkbox', { checked: true }).count(), 1)
  const start = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  await p.route('**/rpc', async (r) => {
    if (r.request().postDataJSON().method !== 'preview') return r.continue()
    start.resolve()
    await release.promise
    await r.continue()
  })
  await button(p, '重新读取选区').click()
  await start.promise
  await button(p, '关闭预览').click()
  const arrived = p.waitForResponse((r) => r.url().endsWith('/rpc'))
  release.resolve()
  await (await arrived).finished()
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  assert.equal(await p.getByRole('dialog').count(), 0)
})

test('a closed inbox cannot replace a newer review when its read completes late', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(3000)
  const c = lab.host.connect('reviewer', ['search', 'propose'])
  const ref = (await c.search({ query: 'mist' })).items[0].ref
  c.propose(ref, '第一份')
  const sent = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>()
  await p.getByText(/6\/6 张/).waitFor()
  await p.route(
    '**/rpc',
    async (route) => {
      const response = await route.fetch()
      sent.resolve()
      await resume.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await button(p, '核对外部提案').click()
  await sent.promise
  await button(p, '关闭').click()
  c.propose(ref, '第二份')
  await button(p, '核对外部提案').click()
  await p.getByText('第二份').waitFor()
  const delivery = p.waitForResponse((r) => r.url().endsWith('/rpc'))
  resume.resolve()
  await (await delivery).finished()
  await p
    .getByRole('dialog')
    .evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  assert.equal(await button(p, '批准提案').count(), 2)
})

test('closing twice shares cleanup until an aborted inference has released its resources', async () => {
  const stopped = Promise.withResolvers<void>()
  const release = Promise.withResolvers<string>()
  const lab = await openLab({
    infer: async (_, __, signal) => {
      signal.addEventListener('abort', () => stopped.resolve())
      return release.promise
    },
  })
  try {
    await ask(lab.pages[1])
    await button(lab.pages[1], '取消任务').waitFor()
    const first = lab.close()
    await stopped.promise
    const second = lab.close()
    assert.equal(first, second)
    release.resolve('late')
    await Promise.all([first, second])
  } finally {
    release.resolve('late')
    await lab.close()
  }
})

test('a changed card selected during refresh cannot survive as a second version', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(3200)
  const mist = p.getByRole('checkbox', { name: '勾选 mist.png' })
  await mist.waitFor()
  const c = lab.host.connect('editor', ['search', 'propose'])
  lab.host.review(c.propose((await c.search({ query: 'mist' })).items[0].ref, '另端修改'), true)
  const start = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>()
  await p.route('**/rpc', async (r) => {
    if (r.request().postDataJSON().method !== 'search') return r.continue()
    start.resolve()
    await resume.promise
    await r.continue()
  })
  await button(p, '重新查询').click()
  await start.promise
  await mist.check()
  resume.resolve()
  await p.getByText(/已取消换版素材勾选/).waitFor()
  assert.ok(await mist.isDisabled())
  assert.equal(await button(p, '取消勾选').count(), 0)
  await button(p, '重新查询').click()
  await p.getByText(/mist.png.*v2/).waitFor()
  await mist.check()
  await p.getByText('已选 1', { exact: true }).waitFor()
})

test('an undelivered proposal unlocks its draft after checking even after reload', async (t) => {
  const lab = await openLab({ infer: async () => '初稿' })
  t.after(() => lab.close())
  const p = lab.pages[1]
  await ask(p)
  await button(p, '送到检查器').click()
  await p.route('**/rpc', (r) => (r.request().postDataJSON().method === 'propose' ? r.abort() : r.continue()))
  await button(p, '确认保存').click()
  await p.getByText(/结果未知/).waitFor()
  await p.unroute('**/rpc')
  await p.reload()
  await button(p, '查回执').click()
  await p.getByText(/未查到提案/).waitFor()
  assert.ok(await p.getByLabel('推演提示词').isEditable())
  await p.getByLabel('推演提示词').fill('   ')
  await button(p, '确认保存').click()
  await p.getByText(/正文不能全为空白/).waitFor()
  await p.getByLabel('推演提示词').fill('重新核对')
  await button(p, '确认保存').click()
  await p.getByText('已保存', { exact: true }).waitFor()
  await p.reload()
  await p.getByText('提示词来源', { exact: true }).click()
  await p.getByText(/内容有修改.*人工确认/).waitFor()
})

test('renewal after undelivered creation preserves text but requires a fresh analysis', async (t) => {
  let now = 0
  const lab = await openLab({ clock: () => now, infer: async () => '建议' })
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(3500)
  await ask(p)
  await button(p, '送到检查器').click()
  await p.getByLabel('推演提示词').fill('保留文本')
  await p.route('**/rpc', (r) => (r.request().postDataJSON().method === 'propose' ? r.abort() : r.continue()))
  await button(p, '确认保存').click()
  await p.getByText(/结果未知/).waitFor()
  await p.unroute('**/rpc')
  now = 3601000
  await button(p, '查回执').click()
  await button(p, '重新申请会话').click()
  await button(p, '查回执').click()
  await p.getByText(/未查到提案/).waitFor()
  assert.ok(await button(p, '确认保存').isDisabled())
  assert.ok(await p.getByLabel('推演提示词').isEditable())
  await p.getByLabel('推演提示词').fill('续期后改稿')
  await button(p, '关闭').click()
  await ask(p)
  await button(p, '送到检查器').click()
  assert.equal(await p.getByLabel('推演提示词').inputValue(), '续期后改稿')
  await button(p, '沿用本端草稿核对新建议').click()
  await button(p, '确认保存').click()
  await p.getByText('已保存', { exact: true }).waitFor()
})

test('search invalidating a selection during plugin reread cannot leave a busy dialog', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(3500)
  const click = (name: string) => button(p, name).click()
  await p.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  await click('设置')
  await p.getByText('插件与固定操作').click()
  await click('启用参考插件')
  await click('返回画廊')
  await button(p, '预览所选').waitFor()
  const search = Promise.withResolvers<void>(),
    preview = Promise.withResolvers<void>(),
    releaseSearch = Promise.withResolvers<void>(),
    releasePreview = Promise.withResolvers<void>()
  let delay = false
  await p.route('**/rpc', async (r) => {
    const method = r.request().postDataJSON().method
    if (method === 'search') {
      search.resolve()
      await releaseSearch.promise
    }
    if (method === 'preview' && delay) {
      preview.resolve()
      await releasePreview.promise
    }
    await r.continue()
  })
  try {
    await click('重新查询')
    await search.promise
    await click('预览所选')
    await button(p, '重新读取选区').waitFor()
    const other = lab.host.connect('peer', ['search', 'propose'])
    lab.host.review(other.propose((await other.search({ query: 'mist' })).items[0].ref, '换版'), true)
    delay = true
    await click('重新读取选区')
    await preview.promise
    releaseSearch.resolve()
    await p.getByText('已选 1', { exact: true }).waitFor()
    releasePreview.resolve()
    await p.getByRole('dialog').getByRole('img', { name: 'moon.png' }).waitFor()
    await click('关闭预览')
  } finally {
    releaseSearch.resolve()
    releasePreview.resolve()
  }
})

test('floating controls leave the last row reachable, streamed text remains provisional', async (t) => {
  const lab = await openLab({
    infer: async (_images, _question, signal, notify) => {
      notify?.({ stage: 'generating', partialText: '正在比对两张海报' })
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
      return 'late'
    },
  })
  t.after(() => lab.close())
  const [, p] = lab.pages
  p.setDefaultTimeout(5000)
  await p.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  await p.getByRole('checkbox', { name: '勾选 moon.png' }).check()
  await button(p, '助手').click()
  await p.getByLabel('提问').fill('比较')
  await button(p, '确认发送').click()
  await p.getByText('正在比对两张海报').waitFor()
  await p.getByText(/本机流式生成中.*s/).waitFor()
  assert.equal(await button(p, '送到检查器').count(), 0)
  await button(p, '取消任务').click()
  await p.getByText('已取消', { exact: true }).waitFor()
  await button(p, '返回搜索').click()
  await p.setViewportSize({ width: 420, height: 720 })
  const grid = p.getByRole('region', { name: '素材' })
  await grid.hover()
  await p.mouse.wheel(0, 5000)
  await p.waitForFunction(() => {
    const last = document.querySelector('#grid figure:last-child')
    return (
      last &&
      last.getBoundingClientRect().bottom <= document.getElementById('dock')!.getBoundingClientRect().top
    )
  })
  await button(p, '设置').click()
  await p.getByText('插件与固定操作').click()
  await p.screenshot({
    path: evidence + '/settings.png',
    animations: 'disabled',
  })
  await button(p, '返回画廊').click()
  await button(p, '核对外部提案').click()
  await p.getByText('暂无待审提案').waitFor()
  await p.screenshot({ path: evidence + '/inbox.png', animations: 'disabled' })
})

test('binary previews require the issuing session, live version and library scope', async (t) => {
  let clock = 0
  const lab = await openLab({ clock: () => clock })
  t.after(() => lab.close())
  const [desktop, web] = lab.pages
  const ref = await web.getByRole('checkbox', { name: '勾选 mist.png' }).inputValue()
  const read = (page: typeof web, id: string, authorized = true) =>
    page.evaluate(
      async ({ id, authorized }) => {
        const response = await fetch('/preview/' + id, {
          headers: authorized
            ? {
                'x-gallery': sessionStorage.getItem('gallery-session')!,
                'x-scope': document.documentElement.dataset.scope!,
              }
            : {},
        })
        return [
          response.status,
          response.headers.get('cache-control'),
          response.headers.get('content-type'),
          ...new Uint8Array(await response.arrayBuffer()).slice(0, 4),
        ]
      },
      { id, authorized },
    )
  assert.deepEqual(await read(web, ref), [200, 'no-store', 'image/png', 137, 80, 78, 71])
  assert.equal((await read(web, ref, false))[0], 403)
  assert.equal((await read(desktop, ref))[0], 403)
  const peer = lab.host.connect('other', ['search', 'propose'])
  lab.host.review(peer.propose((await peer.search({ query: 'mist' })).items[0].ref, '另端修改'), true)
  assert.equal((await read(web, ref))[0], 403)
  const other = await web.getByRole('checkbox').first().inputValue()
  assert.equal((await read(web, other))[0], 200)
  lab.host.revoke('web')
  assert.equal((await read(web, other))[0], 403)
  const old = await desktop.getByRole('checkbox').first().inputValue()
  clock = 3600001
  assert.equal((await read(desktop, old))[0], 403)
  const reloaded = desktop.waitForEvent('domcontentloaded', { timeout: 5000 })
  lab.host.switchToEmptyLibrary()
  await reloaded
  await desktop.getByText(/0\/0 张/).waitFor({ timeout: 5000 })
  assert.match(await desktop.locator('#coverage').innerText(), /资料库为空/)
  assert.equal((await read(desktop, old))[0], 403)
})

test('long folders share space with evidence and drawer dismisses independently at 125%', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const page = lab.pages[1]
  page.setDefaultTimeout(5000)
  await page.setViewportSize({ width: 420, height: 720 })
  await page.route('**/rpc', async (route) => {
    if (route.request().postDataJSON().method !== 'search') return route.continue()
    const response = await route.fetch()
    const json = await response.json()
    for (const item of json.value.items) item.folder = '特别长的文件夹名称'.repeat(6)
    await route.fulfill({ response, json })
  })
  await page.getByLabel('搜索素材').fill('mist')
  await page.getByLabel('搜索素材').press('Enter')
  await page.getByText(/1\/1 张/).waitFor()
  for (const width of [420, 640]) {
    await page.setViewportSize({ width, height: 720 })
    await page.evaluate(() => {
      document.documentElement.style.zoom = '125%'
    })
    assert.ok(
      await page
        .locator('.meta')
        .first()
        .evaluate((el) => {
          const [folder, reason] = Array.from(el.children, (c) => c.getBoundingClientRect())
          return (
            folder.right <= reason.left &&
            reason.width > 0 &&
            document.documentElement.scrollWidth <= innerWidth
          )
        }),
    )
  }
  const toggle = page.getByRole('button', { name: '导航' })
  await page.getByRole('button', { name: '助手' }).click()
  await toggle.click()
  await page.keyboard.press('Escape')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.ok(await page.getByLabel('提问').isVisible())
  await toggle.click()
  await page.getByLabel('提问').click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await toggle.click()
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
})

test('preview transfer and decode failures offer a visible retry', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(3000)
  await p.getByText(/6\/6 张/).waitFor()
  const mist = p.getByRole('checkbox', { name: '勾选 mist.png' })
  const ref = await mist.inputValue()
  await p
    .locator('#grid img[data-ref="' + ref + '"][src]')
    .evaluate((img) => (img as HTMLImageElement).decode())
  let calls = 0
  await p.route('**/preview/' + ref, (route) => {
    if (++calls === 1) return route.abort()
    if (calls === 2) return route.fulfill({ contentType: 'image/png', body: 'bad' })
    return route.continue()
  })
  await p.getByLabel('搜索素材').fill('mist')
  await p.getByLabel('搜索素材').press('Enter')
  const retry = button(p, '预览失败，重试')
  await retry.click()
  await retry.click()
  await p.waitForFunction(() => document.querySelector<HTMLImageElement>('#grid img')?.naturalWidth)
  assert.equal(await retry.count(), 0)
})

test('closing the desktop during Chrome startup drains the late browser', async (t) => {
  const { _electron, chromium } = await import('playwright')
  const desktop = _electron.launch.bind(_electron)
  const launch = chromium.launch.bind(chromium)
  let app: import('playwright').ElectronApplication
  let late: import('playwright').Browser | undefined
  t.mock.method(
    _electron,
    'launch',
    async (...args: Parameters<typeof desktop>) => (app = await desktop(...args)),
  )
  t.mock.method(chromium, 'launch', async () => {
    await app.close()
    return (late = await launch({ channel: 'chrome' }))
  })
  await assert.rejects(
    openLab({ visible: true }).then(async (lab) => {
      await lab.close()
    }),
    /CLOSED/,
  )
  assert.equal(late?.isConnected(), false)
})
test('original images require the issuing session, live version and library scope', async (t) => {
  let clock = 0
  const lab = await openLab({ clock: () => clock })
  t.after(() => lab.close())
  const [desktop, web] = lab.pages
  const ref = await web.getByRole('checkbox', { name: '勾选 mist.png' }).inputValue()
  const read = (page: typeof web, id: string, authorized = true) =>
    page.evaluate(
      async ({ id, authorized }) => {
        const response = await fetch('/asset/' + id, {
          headers: authorized
            ? {
                'x-gallery': sessionStorage.getItem('gallery-session')!,
                'x-scope': document.documentElement.dataset.scope!,
              }
            : {},
        })
        return [
          response.status,
          response.headers.get('cache-control'),
          response.headers.get('content-type'),
          ...new Uint8Array(await response.arrayBuffer()).slice(0, 4),
        ]
      },
      { id, authorized },
    )
  assert.deepEqual(await read(web, ref), [200, 'no-store', 'image/png', 137, 80, 78, 71])
  assert.equal((await read(web, ref, false))[0], 403)
  assert.equal((await read(desktop, ref))[0], 403)
  const peer = lab.host.connect('other', ['search', 'propose'])
  lab.host.review(peer.propose((await peer.search({ query: 'mist' })).items[0].ref, '另端修改'), true)
  assert.equal((await read(web, ref))[0], 403)
  const other = await web.getByRole('checkbox').first().inputValue()
  assert.equal((await read(web, other))[0], 200)
  lab.host.revoke('web')
  assert.equal((await read(web, other))[0], 403)
  const old = await desktop.getByRole('checkbox').first().inputValue()
  clock = 3600001
  assert.equal((await read(desktop, old))[0], 403)
  const reloaded = desktop.waitForEvent('domcontentloaded', { timeout: 5000 })
  lab.host.switchToEmptyLibrary()
  await reloaded
  await desktop.getByText(/0\/0 张/).waitFor({ timeout: 5000 })
  assert.match(await desktop.locator('#coverage').innerText(), /资料库为空/)
  assert.equal((await read(desktop, old))[0], 403)
})

test('details preserve scroll, frozen attachments and selection, and fit dark narrow and zoom', async (t) => {
  const lab = await openLab({ infer: async () => 'test' })
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(3500)
  await p.setViewportSize({ width: 1100, height: 640 })
  await p.locator('figure input').first().check()
  assert.equal(await p.locator('#assetDetails').isVisible(), false)
  await p.locator('#ask').click()
  const frozen = await p.locator('#attachments').innerText()
  await p.locator('#grid').evaluate((el) => (el.scrollTop = 60))
  const top = await p.locator('#grid').evaluate((el) => el.scrollTop)
  const rect = await p.locator('figure img').first().boundingBox()
  assert.ok(rect)
  await p.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await p.locator('#assetMetadata').getByText('400 × 500').waitFor()
  assert.equal(await p.locator('#grid').evaluate((el) => el.scrollTop), top)
  assert.equal(await p.locator('#attachments').innerText(), frozen)
  assert.equal(await p.getByRole('checkbox').count(), 6)
  assert.equal(await p.locator('input:checked').count(), 1)
  assert.match(await p.locator('#assetPalette').innerText(), /#[0-9A-F]{6}/)
  assert.match(await p.locator('#assetTags').innerText(), /护肤/)
  assert.equal(await p.locator('#assetOcr').innerText(), 'DEW')
  assert.equal(await p.locator('#assetDescription').innerText(), brief)
  await p.locator('#back').click()
  await p.emulateMedia({ colorScheme: 'dark' })
  for (const width of [420, 640]) {
    await p.setViewportSize({ width, height: 720 })
    await p.evaluate((w) => (document.body.style.zoom = w === 420 ? '1' : '1.25'), width)
    await p.waitForFunction(
      () =>
        document.querySelector('#assetDetails')!.getBoundingClientRect().bottom <=
        document.querySelector('#dock')!.getBoundingClientRect().top,
    )
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    for (const id of ['toggle', 'settings', 'ask']) await p.locator('#' + id).click({ trial: true })
  }
})
test('single image double click, keyboard zoom and layered escape restore the initiating control', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(3500)
  await p.locator('figure img').first().dblclick()
  const percent = p.locator('#zoomLevel')
  await percent.filter({ hasText: '%' }).waitFor()
  assert.equal(await p.getByRole('dialog').count(), 1)
  assert.equal(await p.locator('#lightboxImage').evaluate((el) => (el as HTMLImageElement).naturalWidth), 400)
  await p.keyboard.press('0')
  await p.keyboard.press('=')
  assert.equal(await percent.innerText(), '110%')
  await p.keyboard.press('-')
  assert.equal(await percent.innerText(), '100%')
  await p.keyboard.press('f')
  await p.keyboard.press('Escape')
  await p.locator('#assetDetailsPreview').click()
  await percent.filter({ hasText: '%' }).waitFor()
  await p.keyboard.press('Escape')
  await p.locator('#assetDetailsPreview:focus').waitFor()
  await p.keyboard.press('Escape')
  await p.locator('figure:focus').waitFor()
  assert.equal(await p.locator('#assetDetails').isVisible(), false)
})
test('tag review writes only accepted suggestions and stale peer cannot overwrite', async (t) => {
  const lab = await openLab({
    tagger: async () => ({
      model: 'stub',
      formatValid: true,
      rawLength: 10,
      elapsedMs: 42,
      tags: ['露珠', '精华液'],
    }),
  })
  t.after(() => lab.close())
  const [d, w] = lab.pages
  for (const p of lab.pages) p.setDefaultTimeout(4000)
  await w.locator('figure b').first().click()
  await w.locator('#runTags').click()
  await w.locator('#tagSuggestions').getByText('露珠').waitFor()
  assert.equal((await lab.measure.search({ query: '露珠' })).total, 0)
  await d.locator('figure img').first().click()
  await d.getByText('全部采纳').waitFor()
  await w.getByText('采纳', { exact: true }).first().click()
  await w.locator('#assetTags').getByText('露珠').waitFor()
  assert.equal(await w.locator('#assetVersion').innerText(), 'v2')
  await d.getByText('全部采纳').click()
  await d.getByText(/另一端已换版/).waitFor()
  await d.reload()
  await d.locator('#query').fill('露珠')
  await d.locator('#search').click()
  await d.getByText(/1\/1 张/).waitFor()
  await d.locator('figure img').click()
  await d.locator('#assetTags').getByText('露珠').waitFor()
  await d.getByText('忽略', { exact: true }).click()
  await d.locator('#assetVersion').getByText('v3').waitFor()
  assert.equal((await lab.measure.search({ query: '精华液' })).total, 0)
})
test('rightmost image double click survives sidebar reflow and narrow overlay', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(2000)
  for (const width of [420, 1280]) {
    await p.setViewportSize({ width, height: 740 })
    const img = p.locator('figure img').nth(width === 420 ? 1 : 3)
    await img.dblclick()
    await p
      .locator('#lightboxTitle')
      .filter({ hasText: (await img.getAttribute('alt'))! })
      .waitFor()
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
  }
})
test('unconfigured tagger and failed panel preview recover independently of original viewer', async (t) => {
  const lab = await openLab()
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(3000)
  const img = p.locator('figure img').first()
  await p.waitForFunction(() => document.querySelector('figure img')?.getAttribute('src'))
  await p.route('**/preview/*', (r) => r.abort(), { times: 1 })
  await img.click()
  await p.locator('#previewRetry').click()
  await p.waitForFunction(() => document.querySelector('#assetDetailsPreview img')?.getAttribute('src'))
  assert.equal(await p.locator('dialog[open]').count(), 0)
  assert.ok(await p.locator('#runTags').isDisabled())
  assert.match(await p.locator('#tagInference').innerText(), /未启用/)
})
test('cancelled inference does not leak a global error to next asset, manual tag deletion refreshes matches', async (t) => {
  const lab = await openLab({
    tagger: (_, signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('CANCELLED')))),
  })
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(4000)
  await p.locator('figure b').first().click()
  await p.locator('#runTags').click()
  const cancelled = p.waitForResponse((r) => r.request().postData()?.includes('cancelTags') ?? false)
  await p.locator('figure b').nth(1).click()
  await cancelled
  await p.getByLabel('新标签').fill('晴蓝')
  await p.locator('#addTag button').click()
  await p.locator('#assetTags').getByText('晴蓝').click()
  await p.getByText(/1\/1 张/).waitFor()
  await p.locator('figure b').click()
  await p.getByLabel('删除标签 晴蓝').click()
  await p.getByText(/无匹配/).waitFor()
  assert.equal(await p.locator('#error').innerText(), '')
})
for (const scenario of ['empty', 'filtered', 'moved']) {
  test('late tag acknowledgement after Escape respects focus and selection · ' + scenario, async (t) => {
    const lab = await openLab()
    t.after(() => lab.close())
    const p = lab.pages[1]
    p.setDefaultTimeout(4000)
    if (scenario !== 'empty') {
      await p.locator('#query').fill('mist')
      await p.locator('#search').click()
      await p.getByText(/1\/1 张/).waitFor()
    }
    const received = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>()
    await p.route('**/rpc', async (r) => {
      if (r.request().postDataJSON().method !== 'applyTags') return r.continue()
      const response = await r.fetch()
      received.resolve()
      await release.promise
      await r.fulfill({ response })
    })
    await p.locator('figure input').first().check()
    await p.locator('figure b').first().click()
    await p.getByLabel('新标签').fill('薄荷')
    await p.locator('#addTag button').click()
    await received.promise
    await p.keyboard.press('Escape')
    if (scenario === 'moved') await p.locator('#settings').focus()
    release.resolve()
    await p.locator('figure').first().getByText('v2').waitFor()
    assert.equal(await p.locator('input:checked').count(), 0)
    assert.ok(await p.locator('#assetDetails').isHidden())
    const focused = scenario === 'moved' ? p.locator('#settings') : p.locator('figure').first()
    assert.ok(await focused.evaluate((el) => el === document.activeElement))
  })
}

test('empty focus, blur, unchanged input and clearing a submitted search preserve the gallery', async (t) => {
  const lab = await openLab({})
  t.after(() => lab.close())
  for (const p of lab.pages) {
    p.setDefaultTimeout(4000)
    await p.setViewportSize({ width: 1280, height: 1040 })
    const q = p.locator('#query')
    const images = p.locator('#grid img:visible')
    await images.nth(5).waitFor()
    await images.evaluateAll((imgs) => Promise.all(imgs.map((i) => (i as HTMLImageElement).decode())))
    await q.click()
    assert.equal(await images.count(), 6)
    assert.ok(
      await images.evaluateAll((imgs) =>
        imgs.every((i) => {
          const rect = i.getBoundingClientRect()
          return rect.top >= 0 && rect.bottom <= document.querySelector('#dock')!.getBoundingClientRect().top
        }),
      ),
    )
    await p.locator('#coverage').click()
    assert.equal(await images.count(), 6)
    await q.click()
    await q.dispatchEvent('input')
    assert.equal(await images.count(), 6)
    await q.fill('mist')
    assert.equal(await images.count(), 6)
    assert.equal(await p.getByRole('checkbox').count(), 0)
    await q.press('Enter')
    await p.getByText(/1\/1 张/).waitFor()
    await q.fill('')
    await images.nth(5).waitFor()
    await q.press('Enter')
    await p.getByText(/6\/6 张/).waitFor()
    assert.equal(await p.getByRole('checkbox').count(), 6)
  }
})

test('palette segments copy, chips filter by secondary color and clear on narrow screens', async (t) => {
  const lab = await openLab({})
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(4000)
  await p.setViewportSize({ width: 420, height: 720 })
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value: string) {
          document.title = value
        },
      },
    }),
  )
  await p.locator('figure b').first().click()
  const strip = p.locator('#assetPalette button[title^="复制颜色"]')
  const chips = p.locator('#assetPalette button[title^="按颜色"]')
  await chips.nth(5).waitFor()
  assert.equal(await strip.count(), 6)
  assert.match(await chips.nth(2).innerText(), /#[A-F0-9]{6}\s*\d+%/)
  await strip.first().click()
  assert.match(await p.title(), /^#[A-F0-9]{6}$/)
  await p.getByText(/已复制 #/).waitFor()
  await chips.nth(2).click()
  await p.getByText(/1\/1 张/).waitFor()
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await p.locator('figure b').first().click()
  await chips.nth(2).click()
  await p.getByText(/6\/6 张/).waitFor()
  await p.locator('figure b').first().click()
  await chips.nth(4).click()
  await p.locator('#colorFilter').click()
  await p.getByText(/6\/6 张/).waitFor()
})

test('unchanged submit preserves the current page and clearing a failed query recovers without losing images', async (t) => {
  const lab = await openLab({ size: 10000 })
  t.after(() => lab.close())
  const p = lab.pages[1]
  p.setDefaultTimeout(6500)
  const q = p.locator('#query')
  await p.getByText('1 / 100', { exact: true }).waitFor()
  const first = p.locator('#grid input').first()
  const ref = await first.inputValue()
  await p.locator('#nextPage').click()
  await p.getByText('2 / 100', { exact: true }).waitFor()
  assert.notEqual(await first.inputValue(), ref)
  const original = await first.elementHandle()
  assert.ok(original)
  let requests = 0
  p.on('request', (r) => {
    if (r.url().endsWith('/rpc') && r.postDataJSON().method === 'search') requests++
  })
  await q.press('Enter')
  await p.locator('#search').click()
  assert.equal(requests, 0)
  assert.ok(await original.evaluate((el) => el.isConnected))
  await p.locator('#prevPage').click()
  await p.getByText('1 / 100', { exact: true }).waitFor()
  assert.equal(await first.inputValue(), ref)
  assert.ok(!(await original.evaluate((el) => el.isConnected)))
  await q.fill('mist.png')
  await q.press('Enter')
  await p.getByText(/100\/1667 张/).waitFor()
  await p.route(
    '**/rpc',
    (route) => (route.request().postDataJSON().method === 'search' ? route.abort() : route.continue()),
    { times: 1 },
  )
  await q.fill('')
  await p.getByText(/查询失败/).waitFor()
  assert.equal(await p.locator('#grid img').count(), 100)
  assert.equal(await p.getByRole('checkbox').count(), 0)
  await q.press('Enter')
  await p.getByText(/100\/10000 张/).waitFor()
  assert.equal(await p.getByRole('checkbox').count(), 100)
})

for (const action of ['typing', 'paging']) {
  test('delayed tag update cannot submit drafts or cancel navigation · ' + action, async (t) => {
    const lab = await openLab({ size: 101 })
    t.after(() => lab.close())
    const p = lab.pages[1]
    p.setDefaultTimeout(5000)
    await p.getByText('1 / 2', { exact: true }).waitFor()
    const saved = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>()
    const searched = Promise.withResolvers<void>(),
      deliver = Promise.withResolvers<void>()
    let searches = 0
    await p.route('**/rpc', async (r) => {
      const { method } = r.request().postDataJSON()
      if (method === 'applyTags') {
        const response = await r.fetch()
        saved.resolve()
        await release.promise
        return r.fulfill({ response })
      }
      if (method === 'search') {
        searches++
        searched.resolve()
        await deliver.promise
      }
      return r.continue()
    })
    try {
      await p.locator('figure input').first().check()
      await p.locator('figure b').first().click()
      await p.getByLabel('新标签').fill('苔绿')
      await p.locator('#addTag button').click()
      await saved.promise
      await p.keyboard.press('Escape')
      if (action === 'paging') {
        await p.locator('#nextPage').click()
        await searched.promise
      } else await p.locator('#query').fill('mist')
      release.resolve()
      await p.locator('#count').waitFor({ state: 'hidden' })
      deliver.resolve()
      if (action === 'paging') await p.getByText('2 / 2', { exact: true }).waitFor()
      else {
        await p.getByText('回车搜索', { exact: true }).waitFor()
        assert.equal(searches, 0)
        await p.locator('#query').fill('')
        await p.locator('figure').first().getByText('v2').waitFor()
      }
    } finally {
      release.resolve()
      deliver.resolve()
    }
  })
}
