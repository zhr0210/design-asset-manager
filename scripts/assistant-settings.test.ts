import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { assistantCatalog } from '../src/main/assistant/assistant-catalog'
import type { AssistantCheck } from '../src/shared/contracts/assistant-models.contract'

await test('settings separate catalog identity, local component checks, image qualification and activation', async t => {
  const bundle = await build({
    stdin: {
      contents: `
 import React from 'react'
 import {createRoot} from 'react-dom/client'
 import AssistantSettings from './src/renderer/components/assistant/AssistantSettings'
 createRoot(document.getElementById('app')).render(<AssistantSettings/>)
 `,
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  for (const platform of ['darwin', 'win32'] as const) {
    const page = await browser.newPage({ viewport: { width: 670, height: 660 } })
    page.setDefaultTimeout(3600)
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', () => errors.push('unexpected network'))
    const data = assistantCatalog({
      platform,
      version: '27.1',
      arch: platform === 'win32' ? 'x64' : 'arm64',
      memory: 64 * 1024 ** 3,
      processor: 'Apple M2 Max',
      devices: [],
    })
    const calls: AssistantCheck[] = []
    let reads = 0,
      complete: () => void
    await page.exposeFunction('catalog', async () => {
      if (++reads === 1) throw Error('private source')
      return data
    })
    await page.exposeFunction('check', async (input: AssistantCheck) => {
      calls.push(input)
      if (input.kind === 'cancel') {
        complete()
        return { state: 'cancelled' }
      }
      if (calls.length === 2) {
        await new Promise<void>(r => {
          complete = r
        })
        return { state: 'cancelled' }
      }
      const variant = data.bundles.find(b => b.quant === input.quant)!
      return {
        state: 'finished',
        fingerprint: variant.fingerprint,
        files: variant.files.map(f => ({ role: f.role, state: 'verified' })),
      }
    })
    await page.setContent('<div id="app"></div>')
    await page.evaluate(() => {
      const w = window as any
      w.damClient = { assistant: { models: w.catalog, check: w.check, status: async () => ({ engine: null, ready: false, reason: '' }) } }
    })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.getByRole('alert').waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /未安装|private source/)
    await button('重新读取助手状态').click()
    const panel = page.getByRole('region', { name: '助手模型' })
    const quant = panel.getByRole('combobox', { name: '核对量化版本' })
    await panel.getByText('在这台设备上运行的条件', { exact: true }).click()
    await quant.waitFor()
    assert.match(await panel.innerText(), platform === 'win32' ? /NVIDIA/ : /Apple M3/)
    assert.equal(await quant.locator('option').count(), 21)
    assert.doesNotMatch(await quant.innerText(), /GSQ|云端|MiniCPM/)
    assert.equal(calls.length, 0)
    await quant.selectOption('UD-IQ2_S')
    await panel.getByText('文件清单与版本', { exact: true }).click()
    assert.match(await panel.innerText(), /PLE/)
    assert.match(await panel.innerText(), /mmproj-BF16/)
    assert.match(await panel.innerText(), platform === 'win32' ? /自定义/ : /DFlash2/)
    assert.equal(calls.length, 0)
    await button('核对本地文件').click()
    await panel
      .getByText(/文件一致/)
      .first()
      .waitFor()
    assert.match(await panel.innerText(), /未通过读图验证|读图待验/)
    assert.equal(await button('启用').count(), 0)
    assert.equal(await panel.getByRole('textbox').count(), 0)
    assert.equal(calls[0].kind, 'verify')
    await quant.selectOption('UD-IQ3_XXS')
    assert.doesNotMatch(await panel.innerText(), /文件一致/)
    if (platform === 'win32') assert.match(await panel.innerText(), /标准清单/)
    await button('核对本地文件').click()
    await button('停止核对').click()
    await panel.getByText(/已取消/).waitFor()
    assert.equal(calls[1].requestId, calls[2].requestId)
    assert.deepEqual(
      calls.map(c => c.kind),
      ['verify', 'verify', 'cancel'],
    )
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.deepEqual(errors, [])
    await page.close()
  }
})
