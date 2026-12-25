import assert from 'node:assert/strict'
import {searchByTextOnly,withLibraryRoute} from './test-support/library-route'

await withLibraryRoute(async page=>{
  page.setDefaultTimeout(3900)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const input=(name:string)=>page.getByRole('textbox',{name,exact:true})
  const dialog=page.getByRole('dialog',{name:'智能筛选'})
  const reads=()=>page.evaluate(()=>(window as any).__libraryQA.smart.reads)
  const writes=()=>page.evaluate(()=>(window as any).__libraryQA.smart.writes)
  const savedFilters=()=>page.evaluate(()=>(window as any).__libraryQA.smart.filters.filters)
  const latest=()=>page.evaluate(()=>(window as any).__libraryQA.qa.searches.at(-1))
  const search=input('搜索素材')

  // 1. External example image cannot be saved or persisted as a smart filter or draft.
  await button('筛选').click()
  await button('选择一张图找相似').click()
  await page.getByText(/external-ref\.png/).waitFor()
  await button('收起筛选').click()
  await button('筛选').click(); await button('已保存的搜索').click()
  await button('保存当前搜索').click()
  await dialog.getByRole('alert').filter({hasText:'外部例图'}).waitFor()
  assert.deepEqual(await writes(),[])
  if(await button('保存智能筛选').isVisible()) assert.equal(await button('保存智能筛选').isDisabled(),true)
  const draftsAfterExternal=await page.evaluate(()=>JSON.stringify((window as any).__libraryQA.smart.drafts))
  assert.equal(draftsAfterExternal.includes('query-file:'),false)
  assert.equal(draftsAfterExternal.includes('external-ref.png'),false)
  await button('关闭智能筛选').click()
  await button('筛选').click()
  await button('清除示例图').click()
  await button('收起筛选').click()

  await searchByTextOnly(page)

  // 2. Ordinary search never auto-saves; explicit save shows summary and recovers lost receipt without resending.
  await search.fill('Blue')
  await search.press('Enter')
  await page.getByRole('article').getByText('Blue poster',{exact:true}).waitFor()
  assert.deepEqual(await writes(),[])
  await button('筛选').click(); await button('已保存的搜索').click()
  await button('保存当前搜索').click()
  await input('筛选名称').fill('冷色')
  assert.equal(await input('保存的查询').inputValue(),'Blue')
  await dialog.getByText('全库',{exact:true}).waitFor()
  await dialog.getByText('文字与标签').waitFor()
  await dialog.getByText('相关程度').waitFor()
  await dialog.getByText(/已确认|建议/).waitFor()
  await button('保存智能筛选').click()
  await button('查看保存结果').waitFor()
  assert.equal((await writes()).length,1)
  assert.equal(await button('打开筛选 冷色').count(),0)
  assert.equal(await input('筛选名称').inputValue(),'冷色')
  const firstWrite=(await writes())[0]
  assert.deepEqual(firstWrite.command.criteria,{mode:'lexical',query:'Blue',tagScope:'includes-pending',sort:'relevance'})
  await button('查看保存结果').click()
  await button('打开筛选 冷色').waitFor()
  assert.equal((await writes()).length,1)
  assert.ok((await reads()).some((r:any)=>r.requestId===firstWrite.requestId))

  // 3. Cross-client version conflict preserves uncommitted edits, does not overwrite remote revision, and lets user save as new.
  await button('编辑筛选 冷色').click()
  await input('筛选名称').fill('冷色 · 本机')
  await page.evaluate(()=>{
    const remote=(window as any).__libraryQA.smart.filters.filters[0]
    remote.revision++
    remote.criteria={...remote.criteria,sort:'oldest'}
  })
  await button('保存智能筛选').click()
  await dialog.getByRole('alert').filter({hasText:'已变化'}).waitFor()
  assert.equal(await input('筛选名称').inputValue(),'冷色 · 本机')
  const remoteAfterConflict=(await savedFilters()).find((f:any)=>f.name==='冷色')
  assert.equal(remoteAfterConflict.revision,2)
  assert.equal(remoteAfterConflict.criteria.sort,'oldest')
  await button('另存为新筛选').click()
  await button('保存智能筛选').click()
  await button('打开筛选 冷色 · 本机').waitFor()
  const afterSaveAs=await savedFilters()
  assert.equal(afterSaveAs.find((f:any)=>f.name==='冷色')?.revision,2)
  assert.equal(afterSaveAs.find((f:any)=>f.name==='冷色')?.criteria.sort,'oldest')
  assert.ok(afterSaveAs.some((f:any)=>f.name==='冷色 · 本机'))

  // 4. Edit definition and verify dynamic re-query when a new matching asset arrives.
  await button('编辑筛选 冷色 · 本机').click()
  await input('保存的查询').fill('Red')
  await button('保存智能筛选').click()
  await button('打开筛选 冷色 · 本机').waitFor()
  const redFilter=(await savedFilters()).find((f:any)=>f.name==='冷色 · 本机')
  assert.equal(redFilter.revision,2)
  await button('打开筛选 冷色 · 本机').click()
  await dialog.waitFor({state:'hidden'})
  await page.getByRole('article').getByText('Red cover',{exact:true}).waitFor()
  assert.equal(await page.getByRole('article').count(),1)
  assert.equal(await search.inputValue(),'Red')
  assert.deepEqual((await latest()).smartFilter,{id:redFilter.id,revision:2})

  // Switching to ordinary search clears smartFilter binding and never writes.
  const writeCountBeforeOrdinary=(await writes()).length
  await search.fill('Blue')
  await search.press('Enter')
  await page.getByRole('article').getByText('Blue poster',{exact:true}).waitFor()
  assert.equal((await latest()).smartFilter,undefined)
  assert.equal((await writes()).length,writeCountBeforeOrdinary)

  // Add a new asset matching the saved smart filter; reopening dynamically re-queries and hits the new asset.
  await page.evaluate(()=>{
    const rows=(window as any).__libraryQA.qa.rows
    rows.push({...rows[1],id:'fixture-red-july',title:'Red July poster',file_name:'red-july.png',ai_caption:'Red July fixture caption'})
  })
  await button('筛选').click(); await button('已保存的搜索').click()
  await button('打开筛选 冷色 · 本机').click()
  await dialog.waitFor({state:'hidden'})
  await page.getByRole('article').getByText('Red cover',{exact:true}).waitFor()
  await page.getByRole('article').getByText('Red July poster',{exact:true}).waitFor()
  assert.equal(await page.getByRole('article').count(),2)
  assert.deepEqual((await latest()).smartFilter,{id:redFilter.id,revision:2})

  await search.fill('Blue')
  await search.press('Enter')
  await page.getByRole('article').getByText('Blue poster',{exact:true}).waitFor()
  assert.equal((await latest()).smartFilter,undefined)

  // 5. Uninterpretable definition stays readable & paused; duplicate inherits re-read remote revision; delete leaves assets intact.
  await page.evaluate(()=>{
    (window as any).__libraryQA.smart.filters.filters.push({
      id:'filter:future',name:'高版本筛选',revision:1,criteria:null,problem:'当前版本无法解释此筛选，请使用兼容版本。'
    })
  })
  await button('筛选').click(); await button('已保存的搜索').click()
  await dialog.getByText('高版本筛选').waitFor()
  await dialog.getByText(/无法解释/).waitFor()
  const openFuture=button('打开筛选 高版本筛选')
  assert.ok((await openFuture.count())===0 || await openFuture.isDisabled())
  await button('复制筛选 冷色').click()
  await input('筛选名称').fill('另一份')
  await button('保存智能筛选').click()
  await button('删除筛选 另一份').waitFor()
  assert.equal((await savedFilters()).find((f:any)=>f.name==='另一份')?.criteria.sort,'oldest')
  await button('删除筛选 另一份').click()
  await button('确认删除筛选').click()
  await button('删除筛选 另一份').waitFor({state:'detached'})
  await button('打开筛选 冷色').waitFor()
  assert.equal(await page.evaluate(()=>(window as any).__libraryQA.qa.rows.length),3)
  await button('关闭智能筛选').click()
  assert.equal(await search.inputValue(),'Blue')
},{withSmartFilters:true})

// 6. Disconnecting before reaching Host yields no receipt: close/reopen recovers waiting draft,
// reconciling without a receipt never resends and unlocks explicit discard or return-to-edit.
await withLibraryRoute(async page=>{
  page.setDefaultTimeout(3900)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const input=(name:string)=>page.getByRole('textbox',{name,exact:true})
  const dialog=page.getByRole('dialog',{name:'智能筛选'})
  const reads=()=>page.evaluate(()=>(window as any).__libraryQA.smart.reads)
  const writes=()=>page.evaluate(()=>(window as any).__libraryQA.smart.writes)
  const savedFilters=()=>page.evaluate(()=>(window as any).__libraryQA.smart.filters.filters)
  const discardButton=()=>dialog.getByRole('button',{name:/放弃|取消|丢弃|撤销/}).filter({hasNotText:/编辑|返回|继续|重填|解锁/})
  const returnToEditButton=()=>dialog.getByRole('button',{name:/编辑|解锁|解除|重填|返回修改|继续修改|回到表单/}).filter({hasNotText:/关闭|核对|保存|另存/})

  await button('筛选').waitFor()
  await page.evaluate(()=>{ (window as any).__libraryQA.smart.lose=false })

  // 6a. Disconnect before Host -> close/reopen recovers -> reconcile finds no receipt -> discard clears draft.
  await button('筛选').click(); await button('已保存的搜索').click()
  await button('保存当前搜索').click()
  await input('筛选名称').fill('未达丢弃')
  await page.evaluate(()=>{ (window as any).__libraryQA.smart.nextWrite='drop-before-host' })
  await button('保存智能筛选').click()
  await button('查看保存结果').waitFor()
  await dialog.getByRole('alert').waitFor()
  assert.equal((await writes()).length,1)
  const firstDropped=(await writes())[0]
  assert.equal((await savedFilters()).some((f:any)=>f.name==='未达丢弃'),false)
  assert.equal(await input('筛选名称').inputValue(),'未达丢弃')
  assert.equal(await input('筛选名称').isDisabled(),true)
  assert.ok((await button('保存智能筛选').count())===0 || await button('保存智能筛选').isDisabled())
  assert.ok((await returnToEditButton().count())===0 || await returnToEditButton().isDisabled())

  await button('关闭智能筛选').click()
  await dialog.waitFor({state:'hidden'})
  await button('筛选').click(); await button('已保存的搜索').click()
  await dialog.waitFor()
  await input('筛选名称').waitFor()
  assert.equal(await input('筛选名称').inputValue(),'未达丢弃')
  assert.equal(await input('筛选名称').isDisabled(),true)
  assert.equal((await writes()).length,1)

  if(await button('查看保存结果').isVisible()) await button('查看保存结果').click()
  await page.waitForFunction((id:string)=>(window as any).__libraryQA.smart.reads.some((r:any)=>r.requestId===id),firstDropped.requestId)
  assert.equal((await writes()).length,1)
  await discardButton().first().waitFor()
  await returnToEditButton().first().waitFor()
  assert.equal(await discardButton().first().isEnabled(),true)
  assert.equal(await returnToEditButton().first().isEnabled(),true)

  await discardButton().first().click()
  await button('保存当前搜索').waitFor()
  assert.equal((await writes()).length,1)
  assert.equal((await savedFilters()).some((f:any)=>f.name==='未达丢弃'),false)
  await button('关闭智能筛选').click()
  await dialog.waitFor({state:'hidden'})
  await button('筛选').click(); await button('已保存的搜索').click()
  await button('保存当前搜索').waitFor()

  // 6b. Disconnect before Host -> reconcile finds no receipt -> explicitly return to edit without resending -> recover & save explicitly.
  await button('保存当前搜索').click()
  await input('筛选名称').fill('未达重编')
  await page.evaluate(()=>{ (window as any).__libraryQA.smart.nextWrite='drop-before-host' })
  await button('保存智能筛选').click()
  await button('查看保存结果').waitFor()
  assert.equal((await writes()).length,2)
  const secondDropped=(await writes())[1]
  await button('查看保存结果').click()
  await page.waitForFunction((id:string)=>(window as any).__libraryQA.smart.reads.some((r:any)=>r.requestId===id),secondDropped.requestId)
  assert.equal((await writes()).length,2)
  await returnToEditButton().first().waitFor()
  await returnToEditButton().first().click()
  await page.waitForFunction(()=>{
    const el=document.querySelector('dialog[open] input') as HTMLInputElement|null
    return Boolean(el && !el.disabled)
  })
  assert.equal((await writes()).length,2)
  assert.equal(await input('筛选名称').inputValue(),'未达重编')
  assert.equal(await button('保存智能筛选').isEnabled(),true)

  await button('关闭智能筛选').click()
  await dialog.waitFor({state:'hidden'})
  await button('筛选').click(); await button('已保存的搜索').click()
  await input('筛选名称').waitFor()
  assert.equal(await input('筛选名称').inputValue(),'未达重编')
  assert.equal(await input('筛选名称').isDisabled(),false)
  assert.equal((await writes()).length,2)

  await input('筛选名称').fill('未达重编 · 已发')
  await button('保存智能筛选').click()
  await button('打开筛选 未达重编 · 已发').waitFor()
  assert.equal((await writes()).length,3)
  assert.notEqual((await writes())[2].requestId,secondDropped.requestId)
  assert.equal((await savedFilters()).some((f:any)=>f.name==='未达重编 · 已发'),true)
  assert.equal((await savedFilters()).some((f:any)=>f.name==='未达重编'),false)
},{withSmartFilters:true})

// 7. Server committed but returned {success:false, code:'LIBRARY_OPERATION_FAILED'}:
// must keep requestId, verify via read-back, and prevent duplicate creation.
await withLibraryRoute(async page=>{
  page.setDefaultTimeout(3900)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const input=(name:string)=>page.getByRole('textbox',{name,exact:true})
  const reads=()=>page.evaluate(()=>(window as any).__libraryQA.smart.reads)
  const writes=()=>page.evaluate(()=>(window as any).__libraryQA.smart.writes)
  const savedFilters=()=>page.evaluate(()=>(window as any).__libraryQA.smart.filters.filters)

  await button('筛选').waitFor()
  await page.evaluate(()=>{ (window as any).__libraryQA.smart.lose=false })
  await button('筛选').click(); await button('已保存的搜索').click()
  await button('保存当前搜索').click()
  await input('筛选名称').fill('已提交误报失败')
  await page.evaluate(()=>{ (window as any).__libraryQA.smart.nextWrite='fail-after-commit' })
  await button('保存智能筛选').click()
  await button('查看保存结果').waitFor()
  assert.equal((await writes()).length,1)
  const ambiguous=(await writes())[0]
  assert.equal((await savedFilters()).filter((f:any)=>f.name==='已提交误报失败').length,1)
  assert.equal(await input('筛选名称').inputValue(),'已提交误报失败')
  assert.equal(await input('筛选名称').isDisabled(),true)
  assert.ok((await button('保存智能筛选').count())===0 || await button('保存智能筛选').isDisabled())

  await button('查看保存结果').click()
  await button('打开筛选 已提交误报失败').waitFor()
  assert.equal((await writes()).length,1)
  assert.ok((await reads()).some((r:any)=>r.requestId===ambiguous.requestId))
  assert.equal((await savedFilters()).filter((f:any)=>f.name==='已提交误报失败').length,1)
},{withSmartFilters:true})

// 8. Opened smart filter invalidated remotely (revised / paused / deleted) on reload or pagination
// must clear stale cards & cursor and allow falling back to ordinary search;
// clicking a tag inside the inspector must detach from smart filter mode.
await withLibraryRoute(async page=>{
  page.setDefaultTimeout(3900)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const input=(name:string)=>page.getByRole('textbox',{name,exact:true})
  const dialog=page.getByRole('dialog',{name:'智能筛选'})
  const searchStatus=page.getByRole('region',{name:'检索状态'})
  const inspector=page.getByRole('complementary',{name:'素材检查器'})
  const search=input('搜索素材')
  const latest=()=>page.evaluate(()=>(window as any).__libraryQA.qa.searches.at(-1))

  await button('筛选').waitFor()
  await page.evaluate(()=>{
    const qa=(window as any).__libraryQA.qa
    const smart=(window as any).__libraryQA.smart
    smart.lose=false
    qa.rows[1].tags=['海报']
    qa.rows.push({...qa.rows[1],id:'fixture-red-2',title:'Red poster two',file_name:'red-2.png',ai_caption:'Red second fixture',tags:[]})
    smart.assetTags['fixture-red']=[{
      id:'rel-poster',asset_id:'fixture-red',tag_id:'tag-poster',source:'manual',confidence:1,status:'confirmed',
      created_by:'user',created_at:'2026-09-07T00:00:00.000Z',tag_name:'海报',tag_type:'custom',tag_color:'bg-slate-100 text-slate-700'
    }]
  })

  const createSmartFilter=async(name:string)=>{
    await search.fill('Red')
    await search.press('Enter')
    await page.getByRole('article').getByText('Red cover',{exact:true}).waitFor()
    await button('筛选').click(); await button('已保存的搜索').click()
    await button('保存当前搜索').click()
    await input('筛选名称').fill(name)
    await button('保存智能筛选').click()
    await button('打开筛选 '+name).waitFor()
    await button('关闭智能筛选').click()
    await dialog.waitFor({state:'hidden'})
  }

  const openPagedSmartFilter=async(name:string,expectedRevision:number)=>{
    await page.evaluate(()=>{ (window as any).__libraryQA.smart.pageSize=1 })
    await button('筛选').click(); await button('已保存的搜索').click()
    await button('打开筛选 '+name).click()
    await dialog.waitFor({state:'hidden'})
    await page.waitForFunction((rev:number)=>(window as any).__libraryQA.qa.searches.at(-1)?.smartFilter?.revision===rev,expectedRevision)
    await page.getByRole('article').getByText('Red cover',{exact:true}).waitFor()
    assert.equal(await page.getByRole('article').count(),1)
    await page.getByText('2 份',{exact:true}).waitFor()
  }

  const assertInvalidatedAndReturnToOrdinary=async(fallbackMode:'button'|'search')=>{
    await searchStatus.getByRole('alert').waitFor()
    await page.waitForFunction(()=>!(document.querySelector('[aria-label="检索状态"]')?.textContent??'').includes('正在查找'))
    assert.equal(await page.getByRole('article').count(),0)
    assert.equal(await button('加载更多搜索结果').count(),0)
    assert.equal((await searchStatus.innerText()).includes('1/2'),false)

    if(fallbackMode==='button'){
      const ordinaryButton=page.getByRole('button',{name:/普通搜索/})
      if(await ordinaryButton.count()) await ordinaryButton.first().click()
      else await button('退出智能筛选').click()
      await page.getByRole('article').first().waitFor()
    }else{
      await search.fill('Blue')
      await search.press('Enter')
      await page.getByRole('article').getByText('Blue poster',{exact:true}).waitFor()
    }
    await searchStatus.getByRole('alert').waitFor({state:'detached'})
    assert.equal((await latest()).smartFilter,undefined)
  }

  await searchByTextOnly(page)
  await createSmartFilter('红色分页')

  // 8a. Remotely revised -> reload clears stale cards & cursor -> return to ordinary search.
  await openPagedSmartFilter('红色分页',1)
  await page.evaluate(()=>{
    const remote=(window as any).__libraryQA.smart.filters.filters.find((f:any)=>f.name==='红色分页')
    remote.revision++
  })
  await page.evaluate(()=>(window as any).__libraryQA.store.getState().loadAssets())
  await assertInvalidatedAndReturnToOrdinary('button')

  // 8b. Remotely paused -> reload clears stale cards & cursor -> return to ordinary search.
  await openPagedSmartFilter('红色分页',2)
  await page.evaluate(()=>{
    const remote=(window as any).__libraryQA.smart.filters.filters.find((f:any)=>f.name==='红色分页')
    remote.problem='原文件夹已不存在，请核对条件。'
  })
  await page.evaluate(()=>(window as any).__libraryQA.store.getState().loadAssets())
  await assertInvalidatedAndReturnToOrdinary('button')
  await page.evaluate(()=>{
    const remote=(window as any).__libraryQA.smart.filters.filters.find((f:any)=>f.name==='红色分页')
    delete remote.problem
  })

  // 8c. Remotely deleted -> reload clears stale cards & cursor -> return to ordinary search.
  await openPagedSmartFilter('红色分页',2)
  await page.evaluate(()=>{
    const smart=(window as any).__libraryQA.smart
    smart.filters.filters=smart.filters.filters.filter((f:any)=>f.name!=='红色分页')
  })
  await page.evaluate(()=>(window as any).__libraryQA.store.getState().loadAssets())
  await assertInvalidatedAndReturnToOrdinary('search')

  // 8d. Smart filter pagination failure clears stale page-1 card & cursor -> return to ordinary search.
  await createSmartFilter('翻页校验')
  await openPagedSmartFilter('翻页校验',1)
  await page.evaluate(()=>{
    const remote=(window as any).__libraryQA.smart.filters.filters.find((f:any)=>f.name==='翻页校验')
    remote.revision++
  })
  await page.locator('.lc-gallery-scroll').dispatchEvent('scroll')
  await assertInvalidatedAndReturnToOrdinary('button')

  // 8e. Clicking a tag in the asset inspector detaches from active smart filter mode.
  await page.evaluate(()=>{ (window as any).__libraryQA.smart.pageSize=0 })
  await button('筛选').click(); await button('已保存的搜索').click()
  await button('打开筛选 翻页校验').click()
  await dialog.waitFor({state:'hidden'})
  await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.at(-1)?.smartFilter?.revision===2)
  await page.getByRole('article').getByText('Red cover',{exact:true}).waitFor()
  await button('退出智能筛选').waitFor()

  await page.locator('#asset-card-open-fixture-red').press('Enter')
  await inspector.waitFor()
  const inspectorTag=inspector.getByRole('button',{name:'海报',exact:true})
  await inspectorTag.waitFor()
  const searchCountBefore=await page.evaluate(()=>(window as any).__libraryQA.qa.searches.length)
  await inspectorTag.press('Enter')
  await page.waitForFunction((before:number)=>(window as any).__libraryQA.qa.searches.length>before,searchCountBefore)
  await page.waitForFunction(()=>!(document.querySelector('[aria-label="检索状态"]')?.textContent??'').includes('正在查找'))

  const afterInspectorTag=await latest()
  assert.ok(Array.isArray(afterInspectorTag.tagQueries) && afterInspectorTag.tagQueries.includes('tag:海报'))
  assert.equal(afterInspectorTag.smartFilter,undefined)
  assert.equal(await button('退出智能筛选').count(),0)
  assert.equal(await searchStatus.getByRole('alert').count(),0)
  await page.getByRole('article').getByText('Red cover',{exact:true}).waitFor()
},{withSmartFilters:true})

for(const refusal of [
  {code:'library-upgrade-space-required',error:'升级空间不足，请释放空间。'},
  {code:'library-upgrade-backup-unavailable',error:'当前存储环境不支持备份，筛选尚未写入。'}
]) await withLibraryRoute(async page=>{
  page.setDefaultTimeout(3800)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('查看 Blue poster').waitFor()
  await page.evaluate(refusal=>{
    const w=window as any
    w.__libraryQA.smart.filters.schemaVersion=1
    w.damClient.library.saveSmartFilter=async()=>({success:false,...refusal})
  },refusal)
  await button('筛选').click(); await button('已保存的搜索').click()
  await button('保存当前搜索').click()
  const dialog=page.getByRole('dialog',{name:'智能筛选'})
  const name=dialog.getByRole('textbox',{name:'筛选名称'})
  await name.fill('纸张')
  await dialog.getByRole('checkbox').check()
  await button('保存智能筛选').click()
  await dialog.getByRole('alert').waitFor()
  assert.equal(await dialog.getByRole('alert').innerText(),refusal.error)
  assert.equal(await name.inputValue(),'纸张')
  assert.ok(await name.isEditable())
  assert.equal(await button('查看保存结果').count(),0)
},{withSmartFilters:true})
