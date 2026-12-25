import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { createVisualAdmission } from '../src/main/visual-ai/visual-admission'

await test('resource settings expose release evidence without acquiring models', async () => {
  const GiB = 1024 ** 3
  const admission = createVisualAdmission({ memory: () => ({ free: 24 * GiB, total: 32 * GiB }) })
  const signal = new AbortController().signal
  const prior = admission.reserveResident('retrieval-runtime', 4 * GiB, signal)
  prior.observe(GiB, 2 * GiB)
  prior.release()
  const vision = admission.reserveResident('managed-vision:fixture', 4 * GiB, signal)
  vision.observe(GiB)
  vision.setPhase('releasing')
  vision.markUnconfirmed()
  const cancel = new AbortController()
  const waiting = admission.reserveLocalWork('retrieval', GiB, cancel.signal).catch(error => error)
  const status = admission.resourceStatus()
  cancel.abort()
  assert.match((await waiting).message, /CANCELLED/)
  vision.release()

  const bundle = await build({ write: false, bundle: true, platform: 'browser', jsx: 'automatic',
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client'
      import AiResourcesPanel from './src/renderer/components/asset/AiResourcesPanel'
      const actions = []
      window.damClient = {
        onSettingsChanged: () => () => {},
        aiResources: { read: async () => window.fixture },
        managedModels: {action: async action => actions.push(action.kind)}
      }
      window.actions = actions
      createRoot(document.getElementById('app')).render(<AiResourcesPanel/>)
    ` } })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(3500)
    const messages: string[] = []
    page.on('pageerror', error => messages.push(error.message))
    await page.setContent('<html lang="zh-CN"><body><div id="app"></div></body></html>')
    await page.evaluate(value => { (window as any).fixture = value }, status)
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const actions = () => page.evaluate(() => (window as any).actions)
    await page.getByText(/图文检索.*已释放.*2.0 GiB/).first().waitFor()
    assert.deepEqual(await actions(), [], 'offline settings do not initiate refresh, acquisition or inference')
    const panel = page.getByRole('region', { name: 'AI 资源预算' })
    assert.match(await panel.innerText(), /图文检索.*已释放.*2.0 GiB/)
    assert.match(await panel.innerText(), /视觉分析.*退出未确认/)
    assert.match(await panel.innerText(), /前台.*图文检索.*等待进程退出/)
    assert.deepEqual(messages, [])
  } finally { await browser.close() }
})

await test('resource policy changes compare the observed value and persist before making a new budget effective',()=>{
  const admission=createVisualAdmission({memory:()=>({free:8*1024**3,total:16*1024**3})})
  const base=admission.resourceStatus().policy
  const first={mode:'quiet' as const,reserveFraction:0.4}
  const second={mode:'accelerated' as const,reserveFraction:0.25}
  const writes:typeof base[]=[]
  const store=(next:typeof base)=>writes.push({...next})
  admission.configureResources(first,{expected:base,persist:store})
  assert.deepEqual(writes,[first])
  assert.deepEqual(admission.resourceStatus().policy,first)
  assert.throws(()=>admission.configureResources(second,{expected:base,persist:store}),/POLICY_CHANGED/)
  assert.throws(()=>admission.configureResources(second,{expected:undefined as any,persist:store}),/POLICY_INVALID/)
  assert.throws(()=>admission.configureResources({...second,reserveFraction:1},{expected:first,persist:store}),/POLICY_INVALID/)
  assert.throws(()=>admission.configureResources(second,{expected:first,persist(){throw Error('STORAGE_FULL')}}),/STORAGE_FULL/)
  assert.deepEqual(admission.resourceStatus().policy,first)
  assert.deepEqual(writes,[first])
})
