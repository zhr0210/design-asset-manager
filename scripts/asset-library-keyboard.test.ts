import assert from 'node:assert/strict'
import { withLibraryRoute } from './test-support/library-route'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { WorkspaceEntrance } from '../src/renderer/components/ui/WorkspaceMotion'
import AssetWaterfallGrid from '../src/renderer/components/library/AssetWaterfallGrid'
import type { Asset } from '../src/renderer/stores/asset.store'
import type { AssetDiscoveryMatch } from '../src/shared/workflows/asset-discovery.workflow'

const home=renderToStaticMarkup(React.createElement(WorkspaceEntrance,{route:'/library',children:React.createElement('button',null,'打开已有素材库')}))
assert.doesNotMatch(home,/opacity:\s*0|translate[XY]\(/,'the first open button must start visible at its final position')

function createSyntheticAsset(id: string, overrides: Partial<Asset> = {}): Asset {
  return {
    id,
    title: `Asset Title ${id}`,
    fileName: `${id}.png`,
    filePath: `/data/${id}.png`,
    thumbnailPath: `local-file:///data/thumb_${id}.png`,
    fileUrl: `local-file:///data/${id}.png`,
    sourceSiteId: 'dribbble',
    sourceSiteName: 'Dribbble',
    sourcePageUrl: 'https://dribbble.com/shots/1234',
    originalUrl: 'https://dribbble.com/original.png',
    width: 1920,
    height: 1080,
    fileSize: 204800,
    fileType: 'PNG',
    dominantColor: '#336699',
    aiTagStatus: 'not_started',
    aiTaggedAt: '',
    aiPromptStatus: 'not_started',
    aiPrompt: '',
    aiCaption: 'Detailed descriptive caption of the asset artwork.',
    aiAnalysisStatus: 'not_started',
    aiAnalysisJson: '',
    lastTagUpdatedAt: '',
    tags: ['design', 'ui'],
    createdAt: '2026-09-09T00:00:00.000Z',
    ...overrides
  }
}

function createMockMatch(id: string, title?: string): AssetDiscoveryMatch<Asset> {
  const asset = createSyntheticAsset(id, title ? { title } : {})
  return {
    asset,
    explanation: {
      lane: 'lexical',
      evidence: [{ kind: 'title', match: 'exact', label: `标题：${asset.title}` }]
    }
  }
}

async function runRenderContractTests() {
  console.log('[Contract Layer] Running render-only contract assertions...')

  const html = renderToStaticMarkup(
    React.createElement(AssetWaterfallGrid, {
      matches: [createMockMatch('ast-c1', 'Card Alpha')],
      selectedAsset: null,
      bulkSelectedAssetIds: [],
      setSelectedAsset: () => {},
      toggleBulkSelectedAssetId: () => {},
      assetLoadStatus: 'ready',
      hasLoadedAssets: true,
      isFiltered: false
    })
  )
  assert.ok(html.includes('id="asset-card-open-ast-c1"'))
  assert.ok(html.includes('aria-label="查看素材详情：Card Alpha"'))
  assert.ok(html.includes('id="asset-card-select-ast-c1"'))
  assert.ok(html.includes('role="checkbox"'))
  assert.ok(html.includes('aria-checked="false"'))
  assert.ok(html.includes('aria-label="选择素材：Card Alpha"'))
  assert.ok(!/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?<button\b/i.test(html))

  const loading = renderToStaticMarkup(
    React.createElement(AssetWaterfallGrid, {
      matches: [], selectedAsset: null, bulkSelectedAssetIds: [],
      setSelectedAsset: () => {}, toggleBulkSelectedAssetId: () => {},
      assetLoadStatus: 'loading', hasLoadedAssets: false
    })
  )
  assert.ok(loading.includes('正在读取素材列表...'))
  assert.ok(loading.includes('role="status"'))

  const error = renderToStaticMarkup(
    React.createElement(AssetWaterfallGrid, {
      matches: [], selectedAsset: null, bulkSelectedAssetIds: [],
      setSelectedAsset: () => {}, toggleBulkSelectedAssetId: () => {},
      assetLoadStatus: 'error', assetLoadError: '服务异常，请检查并重试',
      hasLoadedAssets: false, onRetry: () => {}
    })
  )
  assert.ok(error.includes('素材库加载失败'))
  assert.ok(error.includes('重试加载'))

  const noMatch = renderToStaticMarkup(
    React.createElement(AssetWaterfallGrid, {
      matches: [], selectedAsset: null, bulkSelectedAssetIds: [],
      setSelectedAsset: () => {}, toggleBulkSelectedAssetId: () => {},
      assetLoadStatus: 'ready', hasLoadedAssets: true, isFiltered: true,
      onClearFilters: () => {}
    })
  )
  assert.ok(noMatch.includes('没有找到符合筛选条件的素材资产'))
  assert.ok(noMatch.includes('清除所有筛选'))
  console.log('[Contract Layer] All contract assertions PASSED.')
}

type LibraryQaWindow = Window & {
  __libraryQA?: {
    store?: { getState: () => any }
  }
}

async function runRealLibraryBrowserTests() {
  await withLibraryRoute(async page => {
    const cardOpen = page.locator('#asset-card-open-fixture-blue')
    await cardOpen.waitFor({ state: 'visible', timeout: 15000 })
    const search = page.getByRole('textbox', { name: '搜索素材' })
    await search.waitFor({ state: 'visible' })
    const inspector = page.locator('.lc-side-details div[role="region"][aria-label="素材详细分析"]')
    const dismiss = page.locator('button[aria-label="关闭素材详情"]')

    // Tab through the actual Library route until the card trigger is reached.
    await search.focus()
    let reachedOpen = false
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press('Tab')
      if (await page.evaluate(() => document.activeElement?.id === 'asset-card-open-fixture-blue')) {
        reachedOpen = true
        break
      }
    }
    assert.equal(reachedOpen, true, 'Tab must reach the real Library card open control')
    await page.keyboard.press('Enter')
    await inspector.waitFor({ state: 'visible' })
    assert.equal(await cardOpen.evaluate((el) => el === document.activeElement), true)
    await dismiss.focus()
    await page.keyboard.press('Escape')
    await inspector.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'asset-card-open-fixture-blue')

    // Space opens Quick Look and restores focus; the sibling checkbox only selects.
    await page.keyboard.press('Space')
    const quickLook = page.getByRole('dialog', { name: '专注模式' })
    await quickLook.waitFor({ state: 'visible' })
    assert.equal(await inspector.count(), 0)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    assert.equal(await quickLook.evaluate(el => el.contains(document.activeElement)), true)
    await page.keyboard.press('Escape')
    await quickLook.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'asset-card-open-fixture-blue')
    await page.keyboard.press('Control+f')
    assert.equal(await search.evaluate(el => el === document.activeElement), true)
    await cardOpen.dblclick()
    await quickLook.waitFor({ state: 'visible' })
    await page.keyboard.press('Escape')
    await quickLook.waitFor({ state: 'detached' })
    await inspector.waitFor({ state: 'visible' })
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await cardOpen.click()
    await dismiss.click()
    await inspector.waitFor({ state: 'detached' })
    await page.clock.runFor(500)
    assert.equal(await inspector.count(), 0, 'Closing the inspector supersedes a pending click on the same card')
    await page.clock.resume()
    await cardOpen.focus()
    await page.keyboard.press('Tab')
    const cardSelect = page.locator('#asset-card-select-fixture-blue')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'asset-card-select-fixture-blue')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('#asset-card-select-fixture-blue')?.getAttribute('aria-checked') === 'true')
    assert.equal(await inspector.count(), 0, 'Enter on selection must not open Inspector')
    await page.keyboard.press('Space')
    await page.waitForFunction(() => document.querySelector('#asset-card-select-fixture-blue')?.getAttribute('aria-checked') === 'false')
    assert.equal(await inspector.count(), 0, 'Space on selection must not open Inspector')

    // Outside focus and an already-claimed Escape cannot close the real Inspector.
    await cardOpen.click()
    await inspector.waitFor({ state: 'visible' })
    await search.focus()
    await inspector.dispatchEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    assert.equal(await inspector.isVisible(), true, 'Outside focus must not close Inspector')
    await page.keyboard.press('Escape')
    assert.equal(await inspector.isVisible(), true, 'Real outside Escape must not close Inspector')
    await dismiss.focus()
    await page.evaluate(() => {
      const button = document.querySelector('button[aria-label="关闭素材详情"]')
      if (!button) throw new Error('Dismiss button not found')
      const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') event.preventDefault() }
      ;(window as any).__preventEscape = handler
      button.addEventListener('keydown', handler)
    })
    await page.keyboard.press('Escape')
    assert.equal(await inspector.isVisible(), true, 'defaultPrevented Escape must not close Inspector')
    await page.evaluate(() => {
      const button = document.querySelector('button[aria-label="关闭素材详情"]')
      const handler = (window as any).__preventEscape
      if (button && handler) button.removeEventListener('keydown', handler)
      delete (window as any).__preventEscape
    })
    await dismiss.click()
    await inspector.waitFor({ state: 'detached' })

    // The real caption edit branch and textarea must exist and remain open on Escape.
    await cardOpen.click()
    await inspector.waitFor({ state: 'visible' })
    const editButton = page.locator('button[title="编辑描述"]')
    await editButton.waitFor({state:'visible'})
    assert.equal(await editButton.count(), 1, 'Caption edit entry must exist in real Inspector')
    await editButton.click({ force: true })
    const textarea = inspector.locator('textarea[placeholder="请输入画面描述..."]')
    assert.equal(await textarea.count(), 1, 'Caption textarea must exist after entering edit branch')
    await textarea.focus()
    await textarea.type(' edited')
    await page.keyboard.press('Escape')
    assert.equal(await inspector.isVisible(), true, 'Escape in real caption textarea must not close Inspector')
    await dismiss.click()
    await inspector.waitFor({ state: 'detached' })

    // The real viewer button and its global Escape priority must be exercised.
    await cardOpen.click()
    await inspector.waitFor({ state: 'visible' })
    const viewLarge = page.getByRole('button', { name: '专注查看', exact: true })
    assert.equal(await viewLarge.count(), 1, 'Large-view entry must exist in real Inspector')
    await viewLarge.click({ force: true })
    const modal = page.getByRole('dialog', { name: '专注模式' })
    await modal.waitFor({ state: 'visible' })
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'detached' })
    assert.equal(await inspector.isVisible(), true, 'Child viewer Escape must leave Inspector open')
    await dismiss.click()
    await inspector.waitFor({ state: 'detached' })

    const searches=()=>page.evaluate(()=> (window as any).__libraryQA.qa.searches)
    assert.equal((await searches()).at(-1).tagScope,'confirmed-only')
    await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now())+1000))
    await page.getByRole('button',{name:'未标签',exact:true}).click()
    await page.getByRole('button',{name:'未标签',exact:true,pressed:true}).waitFor()
    for(let frame=0;frame<5 && !(await searches()).at(-1).untagged;frame++) await page.clock.runFor(16)
    assert.ok((await searches()).at(-1).untagged,'explicit filters must not wait for the typing debounce')
    await page.clock.resume()
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.at(-1).untagged)
    await page.getByRole('button',{name:'未标签',exact:true}).click()
    await page.waitForFunction(()=>!(window as any).__libraryQA.qa.searches.at(-1).untagged)
    await search.focus()
    const beforeComposition=(await searches()).length
    await search.dispatchEvent('compositionstart')
    await page.keyboard.insertText('chao')
    await search.press('Enter')
    await page.waitForTimeout(230)
    assert.equal((await searches()).length,beforeComposition,'IME selection must not submit uncommitted text')
    await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now())+1000))
    await search.fill('潮汐')
    await search.dispatchEvent('compositionend',{data:'潮汐'})
    await page.clock.runFor(32)
    assert.equal((await searches()).at(-1).query,'潮汐','a complete phrase should not wait for the typing delay')
    await search.fill('潮汐图')
    await page.clock.runFor(32)
    assert.equal((await searches()).length,beforeComposition+1,'one typed character must still wait')
    await search.fill('old')
    await page.clock.runFor(32)
    assert.equal((await searches()).at(-1).query,'old','replacing a phrase should dispatch promptly')
    await page.clock.resume()
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.at(-1).query==='old')
    await search.fill('b')
    await search.fill('bl')
    await search.fill('blue')
    const submittedAt=await page.evaluate(()=>performance.now())
    await search.press('Enter')
    await cardOpen.waitFor({state:'visible'})
    await page.waitForTimeout(470)
    const requests=(await searches()).slice(beforeComposition)
    assert.deepEqual(requests.map((r:any)=>r.query),['潮汐','old','blue'])
    assert.ok(requests.at(-1).time-submittedAt<180,'Explicit submit should flush only the pending search')
    assert.equal(await cardOpen.isVisible(),true,'Late completion must not replace the submitted result')
    await search.clear()
    await page.getByRole('button',{name:'查找方式与检索筛选'}).click()
    const include=page.getByRole('checkbox',{name:'包含待确认的 AI 建议标签'})
    await include.check()
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.at(-1).tagScope==='includes-pending')
    await include.uncheck()
    await page.getByRole('button',{name:'收起检索设置'}).click()
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.at(-1).tagScope==='confirmed-only')
    page.setDefaultTimeout(4000)
    const byButton=(name:string)=>page.getByRole('button',{name,exact:true})
    const byCheckbox=(name:string)=>page.getByRole('checkbox',{name,exact:true})
    await byCheckbox('选择 Red cover').press('Space')
    await byCheckbox('选择 Blue poster').press('Space')
    await search.fill('Blue')
    await search.press('Enter')
    await byCheckbox('选择 Red cover').waitFor({state:'detached'})
    await page.getByText('当前未显示 1 份',{exact:true}).waitFor({timeout:2500})
    await byButton('核对已选素材').click()
    const review=page.getByRole('dialog',{name:'核对已选素材'})
    assert.deepEqual(await review.getByRole('listitem').locator('strong').allTextContents(),['Red cover','Blue poster'])
    await review.getByRole('button',{name:'移除 Red cover'}).click()
    assert.equal(await review.getByRole('listitem').count(),1)
    await page.keyboard.press('Escape')
    await review.waitFor({state:'detached'})
    await byButton('查找方式与检索筛选').click()
    const sort=page.getByRole('combobox',{name:'结果排序'})
    await sort.selectOption('oldest')
    await byButton('收起检索设置').click()
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.at(-1).sort==='oldest')
    await cardOpen.press('Enter')
    await inspector.waitFor()
    await byButton('工作模式').click()
    await byButton('后退').click()
    await cardOpen.waitFor()
    await page.waitForFunction(()=>document.activeElement?.id==='asset-card-open-fixture-blue',{},{timeout:2500})
    assert.equal(await search.inputValue(),'Blue')
    assert.equal((await searches()).at(-1).sort,'oldest')
    assert.equal(await byCheckbox('选择 Blue poster').isChecked(),true)
    await inspector.waitFor()
    await dismiss.click()
    await byButton('取消选择').click()
    await search.clear()
    await byCheckbox('选择 Red cover').waitFor()
    await search.fill('expire')
    await search.press('Enter')
    await byButton('加载更多搜索结果').click()
    await page.getByText('上次结果已到期，已重新查询并从第一页显示。').waitFor()
    await byButton('查看 Red cover').waitFor()
    assert.equal(await cardOpen.count(),0,'Expired snapshot may not extend a new page')
    assert.equal((await searches()).filter((r:any)=>r.query==='expire').length,3)
    const delays:{submit:boolean;ms:number;calls:number}[]=[]
    for(let trial=0;trial<3;trial++)for(const submit of [false,true]){
      const word=submit?'Blue poster':'Red cover'
      const before=(await searches()).length
      const start=performance.now()
      await search.fill(word)
      if(submit)await search.press('Enter')
      await byButton('查看 '+word).waitFor()
      delays.push({submit,ms:Math.round(performance.now()-start),calls:(await searches()).length-before})
    }
    console.log('T05 input to actionable result',JSON.stringify(delays))
    assert.ok(delays.every(attempt=>attempt.calls===1))
    await search.clear()
    await byButton('查看 Red cover').waitFor()
    await cardOpen.press('Enter')
    await inspector.waitFor()
    await byButton('工作模式').click()
    await page.clock.setFixedTime(new Date(Date.now()+20*60*1000))
    await page.evaluate(()=>{(window as any).__libraryQA.qa.rows.splice(0,1)})
    await byButton('后退').click()
    await page.getByText('原素材已不在当前结果中，已定位到相邻素材。').waitFor()
    await page.waitForFunction(()=>document.activeElement?.id==='asset-card-open-fixture-red',{},{timeout:2500})
    await dismiss.click()
    page.setDefaultTimeout(30000)
    // Remove the origin card through the real store projection, then close and fall back to search.
    await byButton('查看 Red cover').click()
    await inspector.waitFor({ state: 'visible' })
    await page.evaluate(() => (window as LibraryQaWindow).__libraryQA?.store?.getState().setSearchQuery('unmatched-query'))
    await page.getByRole('region', { name: '筛选无匹配素材', exact: true }).waitFor({ state: 'visible' })
    assert.equal(await page.locator('#asset-card-open-fixture-red').count(), 0, 'Origin card must leave the real route DOM')
    await dismiss.focus()
    await page.keyboard.press('Escape')
    await inspector.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '搜索素材')
    // The formal Shell and Library share the real production Adapter. This is
    // synthetic bridge integration, not native Computer Use or Main persistence.
    await page.evaluate(async () => {
      const fixture = (window as any).__libraryQA
      const scope = {libraryIdentity:'qa-library',generation:'qa-generation'}
      const before = fixture.qa.calls.length
      await fixture.qa.listeners.tools({...scope,generation:'old'})
      if (fixture.qa.calls.length !== before) throw Error('Old Shell event refreshed assets')
      await fixture.qa.listeners.tools(scope)
      await new Promise(resolve => setTimeout(resolve, 0))
      if (fixture.qa.calls.length !== before + 1) throw Error('Current Shell event did not refresh assets')
      let first = true
      fixture.qa.inspect = () => first ? (first=false,new Promise(resolve => { fixture.resolveReturn=resolve })) : Promise.resolve(fixture.qa.projection)
      fixture.pendingReturn = fixture.qa.listeners.return({...scope,assetId:'fixture-blue',configureAi:false,promptDraft:'stale',descriptionDraft:{value:'stale',baseCaption:''}})
    })
    await page.getByRole('link', { name: '资料库管理', exact: true }).click()
    await page.getByTestId('library-close').click()
    await page.getByTestId('library-reopen').waitFor({state:'visible'})
    await page.evaluate(async () => {
      const fixture = (window as any).__libraryQA
      fixture.resolveReturn({state:'ready',identity:'qa-library',generation:'qa-generation'})
      await fixture.pendingReturn
      if (fixture.view.getState().scope !== null || Object.keys(fixture.view.getState().prompts).length || fixture.store.getState().selectedAsset) throw Error('Old native return restored revoked presentation')
    })
    assert.equal(await page.locator('.lc-card-open').count(), 0)
  })
}

async function main() {
  console.log('=================================================================')
  console.log('=== Task B: Asset Library Keyboard & Focus Restoration Tests ===')
  console.log('=================================================================')
  await runRenderContractTests()
  await runRealLibraryBrowserTests()
  console.log('TEST SUMMARY: Contract Layer AND real Library route Browser Behavior PASSED.')
  console.log('=================================================================')
}

main().catch((error) => {
  console.error('Test failed with error:', error)
  process.exit(1)
})
