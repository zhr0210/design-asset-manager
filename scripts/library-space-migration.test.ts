import {test} from 'node:test'
import assert from 'node:assert/strict'
import type {Page} from 'playwright'
import {withLibraryRoute} from './test-support/library-route'

async function setup(page:Page){
  page.setDefaultTimeout(2500)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('查找方式与检索筛选').click()
  await page.getByText(/图文覆盖与恢复/).click()
  await page.evaluate(()=>{
    const api=(window as any).damClient.retrieval
    const space=(key:string,indexed:number)=>({
      spaceId:key.repeat(64),fingerprint:(key==='a'?'c':'d').repeat(64),indexed,stored:indexed,missing:2-indexed,
      dimension:768,imageRecipe:'siglip2-rgb-224-v1',textRecipe:'siglip2-original-text-64-v1',
      estimatedPeakBytes:12*1024*1024,runnerAvailable:true,qualityReady:true,reviewId:'f'.repeat(64),readyToSwitch:false
    })
    const old=space('a',2), next=space('b',1)
    const status={state:'ready',spaceId:old.spaceId,selectedSpaceId:next.spaceId,total:2,indexed:2,indexGeneration:'db',
      spaces:[old,next],jobs:[{id:'trial',spaceId:next.spaceId,state:'complete',completed:1,failed:0,total:1},
        {id:'earlier',spaceId:next.spaceId,state:'failed',completed:1,failed:1,total:2,error:'RETRIEVAL_ITEMS_FAILED',
         failures:[{id:'fixture-blue',code:'RETRIEVAL_IMAGE_UNSUPPORTED'}]}]}
    const writes:any[]=[]
    Object.assign((window as any),{migration:{old,next,status,writes}})
    api.coverage=async()=>structuredClone(status)
    api.start=async(input:unknown)=>{writes.push(input);return api.coverage()}
    api.switchSpace=async(scope:unknown,id:string,reviewId:string)=>{
      writes.push({scope,id,reviewId})
      if((window as any).migration.fail)throw Error('RETRIEVAL_SPACE_CHANGED')
      status.spaceId=id
      old.readyToSwitch=true
      return api.coverage()
    }
  })
  const refresh=()=>button('刷新图文覆盖').click()
  const reads=()=>page.evaluate(()=>(window as any).migration.writes)
  const prepare=async()=>{
    await page.evaluate(()=>{
      Object.assign((window as any).migration.next,{indexed:2,stored:2,missing:0,readyToSwitch:true})
    })
    await refresh()
  }
  await refresh()
  return {button,refresh,reads,prepare}
}

await test('the migration review shows a trial, two-space storage and failed identities without enabling a premature switch',async()=>{
  await withLibraryRoute(async page=>{
    const {button,reads}=await setup(page)
    const controls=page.getByRole('region',{name:'图文检索与覆盖'})
    assert.equal(await button('切换到此已准备空间').count(),0)
    const panel=controls.getByRole('group',{name:'候选空间 bbbbbbbbbbbb'})
    await panel.waitFor()
    const text=await panel.innerText()
    assert.match(text,/1\/2/)
    assert.match(text,/缺.*1/)
    assert.match(text,/峰值.*12.*MiB/)
    assert.match(text,/768/)
    assert.equal(await panel.getByRole('button',{name:'核对切换'}).isDisabled(),true)
    assert.match(await controls.innerText(),/Blue poster.*(单帧|格式)/)
    assert.deepEqual(await reads(),[])
    await page.getByRole('combobox',{name:'图文向量准备范围'}).selectOption('whole-library')
    await page.getByRole('combobox',{name:'准备目标空间'}).selectOption('a'.repeat(64))
    await button('准备图文检索覆盖').click()
    const confirm=page.getByRole('group',{name:'图文范围确认'})
    assert.match(await confirm.innerText(),/aaaaaaaaaaaa/)
    assert.deepEqual(await reads(),[])
    await button('确认范围并准备向量').click()
    const [write]=await reads()
    assert.equal(write.targetSpaceId,'a'.repeat(64))
    assert.equal(write.selection,'whole-library')
  },{withSmartFilters:true})
})

await test('a confirmation is bound to the reviewed roster, retains the current space on conflict and never retries automatically',async()=>{
  await withLibraryRoute(async page=>{
    await page.setViewportSize({width:900,height:720})
    const {button,prepare,reads,refresh}=await setup(page)
    await prepare()
    const confirm=button('确认切换空间')
    await button('核对切换').click()
    const check=page.getByRole('group',{name:'图文空间切换确认'})
    assert.match(await check.innerText(),/aaaaaaaaaaaa.*bbbbbbbbbbbb/s)
    assert.match(await check.innerText(),/回切|回退/)
    await button('取消切换').click()
    assert.deepEqual(await reads(),[])
    await button('核对切换').click()
    await page.evaluate(()=>{(window as any).migration.next.reviewId='e'.repeat(64)})
    await refresh()
    await confirm.waitFor({state:'hidden'})
    assert.deepEqual(await reads(),[])
    await page.evaluate(()=>{(window as any).migration.fail=true})
    await button('核对切换').click()
    await confirm.click()
    assert.equal((await reads()).length,1)
    await page.getByRole('region',{name:'图文检索与覆盖'}).getByRole('alert').waitFor()
    assert.equal(await page.getByRole('group',{name:'当前空间 aaaaaaaaaaaa'}).count(),1)
    await page.evaluate(()=>{(window as any).migration.fail=false})
    await refresh()
    assert.equal((await reads()).length,1)
    await button('核对切换').click()
    await confirm.click()
    await page.getByRole('group',{name:'当前空间 bbbbbbbbbbbb'}).waitFor()
    assert.equal((await reads()).length,2)
    assert.equal((await reads())[1].reviewId,'e'.repeat(64))
    assert.equal((await reads())[1].id,'b'.repeat(64))
    assert.equal(await page.locator('.retrieval-popover:not([hidden])').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true)
  },{withSmartFilters:true})
})

await test('space changes on another client clear obsolete cards and pagination, retaining the selection until explicit refresh',async()=>{
  await withLibraryRoute(async page=>{
    const {button,refresh}=await setup(page)
    await page.evaluate(()=>{
      const win=window as any
      const api=win.damClient.retrieval,query=api.query
      win.migration.status.servingGeneration=0
      api.query=async(input:any)=>{
        const result=await query(input)
        return {...result,coverage:await api.coverage(),matches:result.matches.slice(0,1),nextCursor:'old-page'}
      }
    })
    await page.getByRole('combobox',{name:'素材查找方式'}).selectOption('semantic')
    await button('收起检索设置').click()
    const search=page.getByRole('textbox',{name:'搜索素材'})
    await search.fill('red')
    await search.press('Enter')
    const more=button('加载更多搜索结果')
    await more.waitFor()
    await page.locator('#asset-card-select-fixture-blue').press('Space')
    const count=()=>page.evaluate(()=>(window as any).__libraryQA.qa.searches.filter((item:any)=>item.mode==='semantic').length)
    const before=await count()
    await button('查找方式与检索筛选').click()
    await page.evaluate(()=>{
      const {status,next}=(window as any).migration
      status.spaceId=next.spaceId
      status.servingGeneration++
    })
    await refresh()
    await button('收起检索设置').click()
    await page.getByRole('region',{name:'检索状态'}).getByText(/空间已切换/).waitFor()
    assert.equal(await more.count(),0)
    assert.equal(await page.getByRole('article').count(),0)
    assert.deepEqual(await page.evaluate(()=>(window as any).__libraryQA.store.getState().bulkSelectedAssetIds),['fixture-blue'])
    assert.equal(await count(),before)
    await button('重新查询').click()
    await more.waitFor()
    assert.equal(await count(),before+1)
    assert.equal(await search.inputValue(),'red')
  },{withSmartFilters:true})
})

await test('an expired semantic cursor before the next coverage poll must not re-rank an active selection',async()=>{
  await withLibraryRoute(async page=>{
    const {button}=await setup(page)
    await page.evaluate(()=>{
      const win=window as any
      const api=win.damClient.retrieval,query=api.query
      api.query=async(input:any)=>{
        if(input.cursor)throw Error('ASSET_SEARCH_CURSOR_EXPIRED')
        const page=await query(input)
        return {...page,coverage:await api.coverage(),matches:page.matches.slice(0,1),nextCursor:'old-page'}
      }
    })
    await page.getByRole('combobox',{name:'素材查找方式'}).selectOption('semantic')
    await button('收起检索设置').click()
    const search=page.getByRole('textbox',{name:'搜索素材'})
    await search.fill('red')
    await search.press('Enter')
    const more=button('加载更多搜索结果')
    await more.waitFor()
    await page.locator('#asset-card-select-fixture-blue').press('Space')
    const count=()=>page.evaluate(()=>(window as any).__libraryQA.qa.searches.filter((item:any)=>item.mode==='semantic').length)
    const before=await count()
    await more.click()
    const status=page.getByRole('region',{name:'检索状态'})
    await status.getByText(/结果已到期|空间已切换/).waitFor()
    await button('重新查询').waitFor()
    await page.waitForFunction(()=>!(document.querySelector('[aria-label="检索状态"] button') as HTMLButtonElement)?.disabled)
    assert.doesNotMatch(await status.innerText(),/已重新查询/)
    assert.equal(await count(),before)
    assert.equal(await more.count(),0)
    assert.deepEqual(await page.evaluate(()=>(window as any).__libraryQA.store.getState().bulkSelectedAssetIds),['fixture-blue'])
    await button('重新查询').click()
    await more.waitFor()
    assert.equal(await count(),before+1)
  },{withSmartFilters:true})
})

await test('shuffling one result snapshot never overrides the next image ranking or an explicit reload',async()=>{
  await withLibraryRoute(async page=>{
    const {button}=await setup(page)
    await button('收起检索设置').click()
    await button('查看 Blue poster').waitFor()
    await page.evaluate(()=>{Math.random=()=>0})
    const cards=()=>page.locator('article [id^=asset-card-select-]').evaluateAll(list=>list.map(node=>node.id))
    const expected=['asset-card-select-fixture-blue','asset-card-select-fixture-red']
    assert.deepEqual(await cards(),expected)
    await button('更多功能菜单').click()
    await page.getByRole('menuitem',{name:'随机打乱',exact:true}).click()
    assert.deepEqual(await cards(),[...expected].reverse())
    await button('查找方式与检索筛选').click()
    await button('选择一张图找相似').click()
    await button('收起检索设置').click()
    await page.getByRole('region',{name:'检索状态'}).getByText('已显示 2/2').waitFor()
    assert.deepEqual(await cards(),expected)
    await button('更多功能菜单').click()
    await page.getByRole('menuitem',{name:'随机打乱',exact:true}).click()
    assert.deepEqual(await cards(),[...expected].reverse())
    await button('重新查询').click()
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.filter((item:any)=>item.mode==='image').length>=2)
    await page.getByRole('region',{name:'检索状态'}).getByText('已显示 2/2').waitFor()
    assert.deepEqual(await cards(),expected)
  },{withSmartFilters:true})
})

await test('withdrawing the active runner drops vector results and releases pagination even without switching generations',async()=>{
  await withLibraryRoute(async page=>{
    const {button,refresh}=await setup(page)
    await page.evaluate(()=>{
      const win=window as any
      const api=win.damClient.retrieval,query=api.query
      api.query=async(input:any)=>({...await query(input),coverage:await api.coverage(),nextCursor:'old-page'})
      win.migration.status.selectedSpaceId=null
      win.migration.next.runnerAvailable=false
    })
    await refresh()
    await page.getByRole('group',{name:/候选空间/}).getByText(/没有可用/).waitFor()
    assert.ok(await button('选择一张图找相似').isEnabled())
    await button('选择一张图找相似').click()
    await button('收起检索设置').click()
    await button('加载更多搜索结果').waitFor()
    await button('查找方式与检索筛选').click()
    await page.evaluate(()=>{(window as any).migration.old.runnerAvailable=false})
    await refresh()
    await button('收起检索设置').click()
    await page.getByRole('region',{name:'检索状态'}).getByRole('alert').filter({hasText:/运行器|模型/}).waitFor()
    assert.equal(await button('加载更多搜索结果').count(),0)
    assert.equal(await page.getByRole('article').count(),0)
  },{withSmartFilters:true})
})

await test('when the coverage read fails, an old confirmation is retired without submitting and refresh recovers',async()=>{
  await withLibraryRoute(async page=>{
    const {button,refresh,prepare,reads}=await setup(page)
    await prepare()
    const confirm=button('确认切换空间')
    await button('核对切换').click()
    await confirm.waitFor()
    await page.evaluate(()=>{
      const api=(window as any).damClient.retrieval
      api.coverage=async()=>{throw Error('offline')}
    })
    await refresh()
    await confirm.waitFor({state:'hidden'})
    const warning=page.getByRole('region',{name:'图文检索与覆盖'}).getByRole('alert')
    await warning.filter({hasText:/读取.*覆盖|覆盖.*读取/}).waitFor()
    assert.ok(await button('准备图文检索覆盖').isDisabled())
    assert.ok(await button('仅重建向量索引').isDisabled())
    assert.deepEqual(await reads(),[])
    await page.evaluate(()=>{
      ;(window as any).damClient.retrieval.coverage=async()=>structuredClone((window as any).migration.status)
    })
    await refresh()
    await warning.waitFor({state:'hidden'})
    await button('核对切换').waitFor()
    assert.equal(await confirm.count(),0)
    assert.deepEqual(await reads(),[])
  },{withSmartFilters:true})
})
