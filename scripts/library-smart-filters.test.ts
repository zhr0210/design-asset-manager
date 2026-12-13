import assert from 'node:assert/strict'
import {withLibraryRoute} from './test-support/library-route'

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
  await button('查找方式与检索筛选').click()
  await button('选择一张图找相似').click()
  await page.getByText(/external-ref\.png/).waitFor()
  await button('收起检索设置').click()
  await button('智能筛选').click()
  await button('保存当前搜索').click()
  await dialog.getByRole('alert').filter({hasText:'外部例图'}).waitFor()
  assert.deepEqual(await writes(),[])
  if(await button('保存智能筛选').isVisible()) assert.equal(await button('保存智能筛选').isDisabled(),true)
  const draftsAfterExternal=await page.evaluate(()=>JSON.stringify((window as any).__libraryQA.smart.drafts))
  assert.equal(draftsAfterExternal.includes('query-file:'),false)
  assert.equal(draftsAfterExternal.includes('external-ref.png'),false)
  await button('关闭智能筛选').click()
  await button('查找方式与检索筛选').click()
  await button('清除示例图').click()
  await button('收起检索设置').click()

  // 2. Ordinary search never auto-saves; explicit save shows summary and recovers lost receipt without resending.
  await search.fill('Blue')
  await search.press('Enter')
  await page.getByRole('article').getByText('Blue poster',{exact:true}).waitFor()
  assert.deepEqual(await writes(),[])
  await button('智能筛选').click()
  await button('保存当前搜索').click()
  await input('筛选名称').fill('冷色')
  assert.equal(await input('保存的查询').inputValue(),'Blue')
  await dialog.getByText('全库',{exact:true}).waitFor()
  await dialog.getByText('文字与标签').waitFor()
  await dialog.getByText('相关程度').waitFor()
  await dialog.getByText(/已确认|建议/).waitFor()
  await button('保存智能筛选').click()
  await button('核对保存结果').waitFor()
  assert.equal((await writes()).length,1)
  assert.equal(await button('打开筛选 冷色').count(),0)
  assert.equal(await input('筛选名称').inputValue(),'冷色')
  const firstWrite=(await writes())[0]
  assert.deepEqual(firstWrite.command.criteria,{mode:'lexical',query:'Blue',tagScope:'confirmed-only',sort:'relevance'})
  await button('核对保存结果').click()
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
  await button('智能筛选').click()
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
  await button('智能筛选').click()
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
