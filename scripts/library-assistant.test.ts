import assert from 'node:assert/strict'
import { withLibraryRoute } from './test-support/library-route'
import { assistantFixture, latch, owner, waitFor } from './test-support/assistant'
import type { AssistantApi, AssistantNavigation } from '../src/shared/contracts/assistant.contract'
import type { Page } from 'playwright'

async function connect(page: Page, ready: boolean) {
  const f = await assistantFixture()
  f.authority.enabled = ready
  let nav = 0
  const update = async () => {
    await page.evaluate(payloads => {
      window.dispatchEvent(new Event('qa:changed'))
      for (const payload of payloads)
        window.dispatchEvent(new CustomEvent('qa:navigate', { detail: payload.value }))
    }, f.navigations.slice(nav))
    nav = f.navigations.length
  }
  await page.exposeFunction('qaOpen', async (input: unknown) => ({
    surface: 'inline',
    snapshot: await f.sessions.open(owner, input),
  }))
  await page.exposeFunction('qaRead', () => f.sessions.read(owner))
  await page.exposeFunction('qaAct', async (input: unknown) => f.sessions.act(owner, input))
  await page.locator('#asset-card-select-fixture-blue').waitFor({ state: 'attached' })
  await page.evaluate(() => {
    const w = window as any
    w.damClient.assistant = {
      open: w.qaOpen,
      read: () => {
        w.reads = (w.reads ?? 0) + 1
        return w.qaRead()
      },
      act: w.qaAct,
      onChanged(fn: () => void) {
        window.addEventListener('qa:changed', fn)
        return () => window.removeEventListener('qa:changed', fn)
      },
      onNavigate(fn: (intent: AssistantNavigation) => void) {
        const listener = (ev: Event) => fn((ev as CustomEvent).detail)
        window.addEventListener('qa:navigate', listener)
        return () => window.removeEventListener('qa:navigate', listener)
      },
    } satisfies Pick<AssistantApi,'read'|'act'|'open'|'onChanged'|'onNavigate'>
  })
  page.setDefaultTimeout(4200)
  await page.setViewportSize({ width: 900, height: 720 })
  await page.locator('#asset-card-select-fixture-red').press('Space')
  await page.locator('#asset-card-select-fixture-blue').press('Space')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const attach = button('附到本机助手')
  await attach.waitFor()
  const layout = await page.locator('.selectionbar').evaluate(zone => {
    const bar = zone.getBoundingClientRect()
    const tools = document.querySelector('.floating-actions')!.getBoundingClientRect()
    const rail = document.querySelector('.floating-history')!.getBoundingClientRect()
    const overlap = (r: DOMRect) =>
      Math.min(r.right, bar.right) > Math.max(r.left, bar.left) &&
      Math.min(r.bottom, bar.bottom) > Math.max(r.top, bar.top)
    return { overlaps: overlap(rail) || overlap(tools), overflow: zone.scrollWidth - zone.clientWidth }
  })
  assert.deepEqual(layout, { overlaps: false, overflow: 0 })
  await attach.click()
  const panel = page.getByRole('dialog', { name: '本机助手' })
  const question = panel.getByRole('textbox', { name: '提问' })
  await question.waitFor()
  assert.match(await panel.innerText(), /Qwen4-35B-A3B/)
  assert.deepEqual(
    f.read().attachments.map(a => a.assetId),
    ['fixture-red', 'fixture-blue'],
  )
  const list = panel.getByRole('list', { name: '本次图片' })
  assert.match((await list.getByRole('listitem').allTextContents()).join(' '), /Red cover.*Blue poster/)
  assert.equal(await list.getByText('版本 rev:1', { exact: true }).count(), 2)
  return { f, update, attach, panel, question, button, list }
}

await withLibraryRoute(async page => {
  const { f, attach, panel, question, button, list } = await connect(page, false)
  assert.match(await panel.innerText(), /未就绪|未通过/)
  const burst = await page.evaluate(() => {
    const w = window as any,
      start = w.reads
    for (let i = 0; i < 60; i++) window.dispatchEvent(new Event('qa:changed'))
    return w.reads - start
  })
  assert.ok(burst <= 1, 'Bursts of model tokens should not start parallel reads of the whole conversation')
  await question.fill('这两张图有什么区别？')
  assert.ok(await button('发送问题').isDisabled())
  assert.equal(await panel.getByRole('combobox').count(), 0)
  await button('前移图 2').click()
  await list.getByRole('listitem').first().getByText('Blue poster').waitFor()
  await button('移除图 2').click()
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="本次图片"] li').length === 1)
  await question.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert.ok(await attach.evaluate(e => e === document.activeElement))
  await page.locator('#asset-card-select-fixture-blue').press('Space')
  const entry = button('打开本机助手')
  await entry.click()
  assert.equal(await question.inputValue(), '这两张图有什么区别？')
  assert.deepEqual(
    f.read().attachments.map(a => a.assetId),
    ['fixture-blue'],
  )
  await button('清空会话').click()
  await button('取消清空').click()
  assert.equal(f.read().attachments.length, 1)
  await button('清空会话').click()
  await button('确认清空会话').click()
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="本次图片"] li').length === 0)
  assert.equal(await question.inputValue(), '')
  await button('收起助手').click()
  await panel.waitFor({ state: 'hidden' })
  assert.ok(await entry.evaluate(e => e === document.activeElement))
  await page.locator('#asset-card-select-fixture-red').focus()
  await page.keyboard.press('Control+Shift+Period')
  await panel.waitFor()
  assert.equal(f.read().attachments.length, 0)
  assert.equal(f.sent.length, 0)
  assert.equal(await panel.getByRole('button', { name: /置顶/ }).count(), 0)
})
await withLibraryRoute(async page => {
  const { f, question, button, panel, update } = await connect(page, true)
  const loading = latch(),
    stream = latch(),
    normal = f.authority.generate
  f.authority.generate = async exec => {
    await loading.wait
    exec.loaded()
    await exec.delta('已确认第一张')
    await stream.wait
    await exec.delta('迟到回答')
    return []
  }
  await question.fill('对照两张图')
  await button('发送问题').click()
  await waitFor(() => f.read().phase === 'loading')
  await update()
  await panel.getByText(/正在加载/).waitFor()
  loading.resolve()
  await waitFor(() => f.read().phase === 'streaming')
  await update()
  await panel.getByText('已确认第一张').waitFor()
  await button('停止分析').click()
  await waitFor(() => f.read().phase === 'stopping')
  stream.resolve()
  await waitFor(() => f.read().phase === 'stopped')
  await update()
  await panel.getByText(/已停止/).waitFor()
  assert.doesNotMatch(await panel.innerText(), /迟到回答/)
  assert.equal(await question.inputValue(), '对照两张图')
  f.authority.generate = normal
  await button('发送问题').click()
  await waitFor(() => f.read().phase === 'complete')
  await update()
  await panel.getByText(/第二张是蓝色/).waitFor()
  await button('前移图 2').click()
  await waitFor(() => f.read().attachments[0].assetId === 'fixture-blue')
  await button('定位图 1 · Red cover').click()
  await waitFor(() => f.navigations.length === 1)
  await update()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => (window as any).__libraryQA.store.getState().selectedAsset?.id === 'fixture-red')
  assert.equal(f.navigations[0].value.target?.assetId, 'fixture-red')
  await button('打开本机助手').click()
  f.rows.pop()
  await f.sessions.recheck()
  await update()
  await panel.getByRole('alert').waitFor()
  assert.ok(await button('发送问题').isDisabled())
  assert.doesNotMatch(await panel.innerText(), /第二张是蓝色/)
  assert.equal(f.sent.length, 2)
})

await withLibraryRoute(
  async page => {
    const { question, panel, button, f } = await connect(page, false)
    const text = '设置回来后继续写的本地问题'
    await question.fill(text)
    await button('收起助手').click()
    await panel.waitFor({ state: 'hidden' })
    await page.getByRole('link', { name: '打开设置', exact: true }).click()
    await page.getByRole('link', { name: '返回素材工作区', exact: true }).click()
    await button('打开本机助手').click()
    await panel.waitFor()
    assert.equal(await question.inputValue(), text)
    assert.equal(f.read().attachments.length, 2)
    assert.equal(f.sent.length, 0)
    await button('收起助手').click()
    await panel.waitFor({ state: 'hidden' })
    const input = page.getByRole('textbox', { name: '搜索素材' })
    await input.press('Control+Shift+Period')
    assert.equal(await panel.isVisible(), false)
  },
  { withSettings: true, withSmartFilters: true, withWorkSets: true },
)

await withLibraryRoute(async page => {
  const { f, panel, question, button, update, list } = await connect(page, true)
  await question.fill('保留这段问题')
  await button('清空会话').click()
  await button('确认清空会话').waitFor()
  await f.act(f.read(), { kind: 'remove', assetId: 'fixture-blue' })
  await update()
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="本次图片"] li').length === 1)
  assert.equal(await button('确认清空会话').count(), 0)
  assert.equal(await question.inputValue(), '保留这段问题')
  assert.equal(await list.getByRole('listitem').count(), 1)
  await button('清空会话').click()
  await question.fill('后改的问题')
  assert.equal(await button('确认清空会话').count(), 0)
  assert.equal(await question.inputValue(), '后改的问题')
  await button('收起助手').click()
  await panel.waitFor({ state: 'hidden' })
})
