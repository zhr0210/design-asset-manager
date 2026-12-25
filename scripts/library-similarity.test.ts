import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page } from 'playwright'
import { withLibraryRoute } from './test-support/library-route'

const run=(exercise:(page:Page)=>Promise<void>)=>withLibraryRoute(exercise,{
  withSmartFilters:true,
  assets:['A','B','C','D'].map((id,i)=>({id,title:['晴日','海岸','图案','蓝色'][i],file_name:id+'.png',
    thumbnail_path:'/media/active/'+id,width:320,height:200,ai_caption:'图样 '+id,file_type:'png'})),
  media:route=>route.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200">
    <rect width="320" height="200" fill="#ece0c8"/><circle cx="182" cy="95" r="56" fill="#df7459"/>
    <path d="M0 181L112 97L180 160L282 103L320 132V200H0Z" fill="#427783"/>
    <text x="26" y="46" font-size="22" fill="#253343">DAY ${route.request().url().slice(-1)}</text></svg>`})
})
async function setup(page:Page,mode='ready'){
  page.setDefaultTimeout(3150)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const open=button('探索相似')
  const dialog=page.getByRole('dialog',{name:'相似推荐与分组'})
  const selected=page.getByRole('checkbox',{name:'选择 海岸'})
  await selected.check()
  await page.evaluate(mode=>{
    const w=window as any
    const state=w.matchReview={mode,requests:[],queries:[],cancel:[]} as any
    const api=w.damClient.retrieval,query=api.query
    api.query=async(input:any)=>{
      state.queries.push(input)
      const result=await query(input)
      const lexical=state.mode==='fallback'
      const rows=input.cursor?result.matches.slice(3):result.matches.slice(0,3)
      return {...result,matches:rows.map((m:any)=>lexical?m:{...m,explanation:{
        lane:'semantic',similarity:.8,spaceId:'a'.repeat(64),evidence:[{kind:'semantic',match:'vector',label:'画面含义 · cosine 0.800'}]
      }}),
        nextCursor:input.cursor?null:'more',mode:lexical?'lexical-only':input.mode,
        similarityPageId:lexical||input.cursor?undefined:'bound-'+state.queries.length,
        notice:lexical?'图文模型不可用，本次仅按文字和筛选查找。':null}
    }
    api.reviewSimilarity=async(request:any)=>{
      state.requests.push(request)
      if(state.mode==='slow')await new Promise(resolve=>{state.resume=resolve})
      if(state.mode==='budget')throw Error('AI_MEMORY_ADMISSION_FAILED')
      if(state.mode.startsWith('RETRIEVAL_'))throw Error(state.mode)
      if(state.mode==='stale')throw Error('RETRIEVAL_REVIEW_EXPIRED')
      const related=state.mode==='outside'?'D':'B'
      return {related:.65,group:.9,compared:state.mode==='partial'?1:3,spaceId:'a'.repeat(64),...state.mode==='partial'
        ?{recommendations:[],groups:[]}:{recommendations:[
          {id:'A',relatedId:related,similarity:.933},{id:'B',relatedId:'A',similarity:.933},{id:'C',relatedId:'B',similarity:.721}],
          groups:[['A',related]]}}
    }
    api.cancel=async(_scope:any,id:string)=>{state.cancel.push(id)}
  },mode)
  await button('筛选').click()
  await page.getByRole('combobox',{name:'素材查找方式'}).selectOption('hybrid')
  await button('收起筛选').click()
  const search=page.getByRole('textbox',{name:'搜索素材'})
  await search.fill('阳光 morning')
  await search.press('Enter')
  await page.waitForFunction(()=>document.querySelectorAll('article').length===3)
  const state=()=>page.evaluate(()=>{const {requests,queries,cancel}=(window as any).matchReview; return {requests,queries,cancel}})
  const set=(v:string)=>page.evaluate(v=>{(window as any).matchReview.mode=v},v)
  const order=()=>page.getByRole('article').locator('.asset-open').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')))
  return {button,open,dialog,search,selected,state,set,order}
}
await test('explicit similarity review stays anchored to the accepted first page after pagination and restores focus and selection',()=>run(async page=>{
  const {open,dialog,selected,button,order,state}=await setup(page)
  await page.locator('.lc-gallery-scroll').dispatchEvent('scroll')
  await button('查看 蓝色').waitFor()
  assert.equal((await state()).requests.length,0)
  const original=await order()
  assert.equal(original.length,4)
  await open.focus()
  await page.keyboard.press('Enter')
  await dialog.getByText(/0\.933/).first().waitFor()
  const {queries,requests}=await state()
  assert.equal(requests.length,1)
  assert.equal(queries.length,2)
  assert.equal(requests[0].pageId,'bound-1')
  assert.deepEqual(requests[0].search,queries[0])
  assert.ok(requests[0].requestId)
  assert.match(await dialog.innerText(),/首批.*3/)
  assert.match(await dialog.innerText(),/原顺序|原排序/)
  assert.doesNotMatch(await dialog.innerText(),/蓝色/)
  const imgs=dialog.getByRole('img')
  await imgs.first().waitFor()
  assert.deepEqual(await imgs.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('alt'))),['晴日','海岸'])
  const pick=dialog.getByRole('combobox',{name:'查看推荐的素材'})
  await pick.selectOption({index:2})
  await dialog.getByText(/0\.721/).waitFor()
  assert.deepEqual(await imgs.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('alt'))),['图案','海岸'])
  await button('相似分组').click()
  await dialog.getByText(/第 1 组/).first().waitFor()
  assert.deepEqual(await imgs.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('alt'))),['晴日','海岸'])
  for(const width of [900,580]){
    await page.setViewportSize({width,height:670})
    assert.ok(await dialog.evaluate(d=>d.scrollWidth===d.clientWidth&&d.getBoundingClientRect().height<=innerHeight))
  }
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'detached'})
  assert.ok(await open.evaluate(b=>b===document.activeElement))
  assert.deepEqual(await order(),original)
  assert.ok(await selected.isChecked())
  assert.equal((await state()).queries.length,2)
}))
await test('missing coverage or admission never claims a similarity or changes the current search',()=>run(async page=>{
  const {open,dialog,selected,button,order,state,set}=await setup(page,'fallback')
  await page.getByText(/本次仅按文字/).first().waitFor()
  assert.equal(await open.count(),0)
  await set('partial')
  await page.evaluate(()=>(window as any).__libraryQA.store.getState().loadAssets())
  await open.click()
  await dialog.getByText(/不足两|至少两/).waitFor()
  assert.equal(await dialog.getByRole('img').count(),0)
  await button('关闭相似推荐').click()
  const before=await order()
  await set('budget')
  await open.click()
  await dialog.getByRole('alert').waitFor()
  assert.match(await dialog.innerText(),/资源|内存/)
  await set('slow')
  await button('重试相似推荐').click()
  assert.ok(await dialog.evaluate(d=>d.contains(document.activeElement)))
  await page.evaluate(()=>{const t=(window as any).matchReview;t.resume();delete t.resume})
  await set('ready')
  await dialog.getByText(/0\.933/).first().waitFor()
  await button('关闭相似推荐').click()
  for(const invalid of ['outside','stale']){
    await set(invalid)
    await open.click()
    await dialog.getByRole('alert').waitFor()
    assert.match(await dialog.innerText(),/重新查询/)
    assert.equal(await dialog.getByRole('img').count(),0)
    await button('关闭相似推荐').click()
  }
  assert.equal((await state()).queries.length,2)
  assert.deepEqual(await order(),before)
  assert.ok(await selected.isChecked())
}))
await test('escape and source updates cancel only the pending review and ignore later returns',()=>run(async page=>{
  const {open,dialog,selected,state,set}=await setup(page,'slow')
  for(const update of ['cancel','source']){
    await open.click()
    await page.waitForFunction(()=>!!(window as any).matchReview.resume)
    const id=(await state()).requests.at(-1).requestId
    if(update==='cancel')await page.keyboard.press('Escape')
    else await page.evaluate(()=>{
      const {store,qa}=(window as any).__libraryQA
      qa.rows.shift()
      store.setState((s:any)=>({assets:s.assets.filter((a:any)=>a.id!=='A')}))
    })
    await dialog.waitFor({state:'detached'})
    assert.ok((await state()).cancel.includes(id))
    await page.evaluate(()=>{const t=(window as any).matchReview;t.resume();delete t.resume})
    if(update==='cancel'){
      await set('ready')
      await open.click()
      await dialog.getByText(/0\.933/).first().waitFor()
      await page.keyboard.press('Escape')
      await set('slow')
    }
  }
  assert.equal((await state()).queries.length,1)
  assert.ok(await selected.isChecked())
  assert.equal(await dialog.count(),0)
}))

await test('dark, forced colours and lower transparency retain labels and art, disconnect clears the result',()=>run(async page=>{
  const {open,dialog,button}=await setup(page)
  await button('切换明暗外观').click()
  await page.locator('.lc-workspace.dark').waitFor()
  await open.click()
  await dialog.getByText(/0\.933/).first().waitFor()
  const cdp=await page.context().newCDPSession(page)
  await page.setViewportSize({width:860,height:720})
  for(const [name,value] of [['prefers-color-scheme','dark'],['forced-colors','active'],['prefers-reduced-transparency','reduce']]){
    await cdp.send('Emulation.setEmulatedMedia',{features:[{name,value}]})
    assert.ok(await dialog.evaluate(d=>{
      const imgs=Array.from(d.querySelectorAll('img'))
      return d.scrollWidth<=d.clientWidth&&imgs.length===2&&imgs.every(img=>{
        const r=img.getBoundingClientRect()
        return img.naturalWidth>0&&getComputedStyle(img).objectFit==='contain'
          &&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===img
      })
    }))
  }
  await cdp.detach()
  await page.evaluate(async()=>{await (window as any).__libraryQA.qa.listeners.connection({connected:false,reconciling:true})})
  await dialog.waitFor({state:'detached'})
  assert.equal(await open.count(),0)
}))

await test('unrelated source notifications preserve an open review, losing a reviewed image restores keyboard focus',()=>run(async page=>{
  const {open,dialog,state}=await setup(page)
  await open.click()
  await dialog.getByText(/0\.933/).first().waitFor()
  await page.evaluate(()=>{
    const {store,qa}=(window as any).__libraryQA
    qa.rows.pop()
    store.setState((s:any)=>({assets:[...s.assets]}))
  })
  await page.evaluate(()=>new Promise(requestAnimationFrame))
  assert.ok(await dialog.isVisible())
  assert.equal((await state()).requests.length,1)
  await page.evaluate(()=>{
    const {store,qa}=(window as any).__libraryQA
    qa.rows[0].revision='r2'
    store.setState((s:any)=>({assets:[...s.assets]}))
  })
  await dialog.waitFor({state:'detached'})
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='筛选')
  assert.equal((await state()).queries.length,1)
}))
for(const code of ['RETRIEVAL_QUERY_IMAGE_EXPIRED','RETRIEVAL_SPACE_CHANGED','RETRIEVAL_REVIEW_SOURCE_CHANGED']){
  await test('confirmed dependency failure before notifications invalidates the displayed list '+code,()=>run(async page=>{
    const {open,button,dialog,search}=await setup(page,code)
    if(code.includes('IMAGE')){
      await button('筛选').click()
      await button('选择一张图找相似').click()
      await button('收起筛选').click()
      await page.getByText(/外部例图 · 仅本次/).first().waitFor()
    }
    await open.click()
    const region=page.getByRole('region',{name:'检索状态'})
    await region.getByRole('alert').waitFor()
    assert.equal(await dialog.count(),0)
    assert.equal(await button('加载更多搜索结果').count(),0)
    assert.equal(await page.getByRole('article').count(),0)
    assert.equal(await search.inputValue(),'阳光 morning')
    assert.match(await page.locator('.selectionbar').innerText(),/1 份已选/)
    assert.match(await region.innerText(),code.includes('IMAGE')?/重新选择/:/重试/)
  }))
}
