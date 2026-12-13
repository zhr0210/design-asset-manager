import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { createVisualAdmission } from '../src/main/visual-ai/visual-admission'

await test('settings expose Host release evidence, review a local installation and require an explicit archived removal', async () => {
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
      import ManagedModelSettings from './src/renderer/components/asset/ManagedModelSettings'
      const actions = []
      const entry = { id: 'fixture', model: '测试模型', active: true, fingerprint: 'a'.repeat(64), qualifiedAt: null,
        bytes: 12000, format: 'transformers', trust: 'accepted', ownership: 'reference', source: 'user-import' }
      const modelStatus = { enabled: false, state: 'inactive', configured: true, modelEntryId: entry.id, bindingFingerprint: entry.fingerprint,
        model: entry.model, library: { catalog: [], discovery: [], tasks: [], models: [entry] } }
      window.damClient = {
        onSettingsChanged: () => () => {},
        aiResources: { read: async () => window.fixture },
        managedVision: { status: async () => structuredClone(modelStatus) },
        managedModels: { action: async action => {
          actions.push(action.kind)
          if (action.kind === 'set-binding-lock') modelStatus.bindingLocked = action.locked
          if (action.kind === 'retire') { entry.retired = true; entry.trust = 'revoked' }
          if (action.kind === 'remove') modelStatus.library.models = []
          if (action.kind === 'review-import') return {
            review:'review', model:'导入样例', ownership:'reference', files:[{ role:'weights', bytes:512, name:'model.safetensors', sha256:'f'.repeat(64) }],
            requirements:{engine:'transformers',options:[]}, loadRamBytes:1024**3, source:'user-import', license:'示例', bytes:512,
            additionalBytes:0, reusedBytes:0, stagingBytes:0, requiredBytes:256*1024**2, freeDiskBytes:1024**3,
          }
        } },
      }
      window.actions = actions
      createRoot(document.getElementById('app')).render(<><AiResourcesPanel/><ManagedModelSettings/></>)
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
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const actions = () => page.evaluate(() => (window as any).actions)
    await button('锁定版本、量化和执行位置').waitFor()
    assert.deepEqual(await actions(), [], 'offline settings do not initiate refresh, acquisition or inference')
    const panel = page.getByRole('region', { name: 'AI 资源预算' })
    assert.match(await panel.innerText(), /图文检索.*已释放.*2.0 GiB/)
    assert.match(await panel.innerText(), /视觉分析.*退出未确认/)
    assert.match(await panel.innerText(), /前台.*图文检索.*等待进程退出/)
    await button('锁定版本、量化和执行位置').click()
    await button('解除锁定').waitFor()
    assert.equal(await button('切换到已验证的省资源组合').isDisabled(), true)
    await button('解除锁定').click()
    await page.getByText('导入已有模型（高级）', { exact: true }).click()
    await button('导入已有本地模型').click()
    assert.equal(await button('确认导入').isDisabled(), true)
    await page.getByText(/制品明细与完整摘要/).click()
    assert.match(await page.getByRole('region', { name: '确认模型制品' }).innerText(), /权重.*model.safetensors.*SHA-256/)
    await button('取消').click()
    await button('归档保留版本').click()
    await page.getByText(/保留的归档版本/).click()
    await button('移除归档版本').click()
    await button('取消移除').click()
    assert.equal((await actions()).includes('remove'), false)
    await button('移除归档版本').click()
    await button('确认移除该版本').click()
    await button('确认移除该版本').waitFor({ state: 'detached' })
    assert.deepEqual(await actions(), ['set-binding-lock','set-binding-lock','review-import','discard-review','retire','remove'])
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
