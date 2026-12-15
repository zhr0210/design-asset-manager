import assert from 'node:assert/strict'
import { assistantFixture, owner } from './assistant'
import type { AssistantApi, AssistantNavigation } from '../../src/shared/contracts/assistant.contract'
import type { Page } from 'playwright'

export async function connect(page: Page, ready: boolean) {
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
