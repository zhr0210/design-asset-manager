import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Page} from 'playwright'
import {searchByTextOnly,withLibraryRoute} from './test-support/library-route'

const run=(exercise:(page:Page)=>Promise<void>)=>withLibraryRoute(exercise,{withSmartFilters:true})
async function setup(page:Page,behavior:'fallback'|'delayed'|'error'|'hybrid'){
  page.setDefaultTimeout(3450)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('查看 Blue poster').waitFor()
  await page.evaluate(behavior=>{
    const w=window as any
    const api=w.damClient,run=api.retrieval.query
    const test=w.searchTest={behavior,calls:[],revision:0,canceled:0} as any
    api.library.organizationRead=async()=>({success:true,value:{
      folders:[{kind:'palette',name:'色板'+test.revision,id:'pal',assetIds:[],colors:[],parentId:null}],
      revision:test.revision,sessionToken:'test',requiresUpgrade:false}})
    api.retrieval.cancel=async()=>{test.canceled++}
    api.retrieval.query=async(input:any)=>{
      test.calls.push(input)
      const response=await run(input)
      if(test.reverse)response.matches.reverse()
      const mode=test.behavior
      if(mode==='error')throw Error('RETRIEVAL_QUERY_BUSY')
      if(mode==='delayed')await new Promise(resolve=>{test.release=resolve})
      if(test.revoked)response.coverage.spaces=[{spaceId:response.coverage.spaceId,runnerAvailable:false}]
      const fallback=mode==='fallback'||test.textOnly
      response.matches=response.matches.slice(input.cursor?1:0,input.cursor?2:1).map((match:any)=>({
        ...match,explanation:{lane:fallback?'lexical':'hybrid',evidence:[
          {kind:'title',match:'exact',label:'标题：'+match.asset.title},
          ...fallback?[]:[{kind:'semantic',match:'vector',label:'画面含义 · SigLIP2 · cosine 0.720'}]
        ]}}))
      return {...response,nextCursor:response.total>1&&!input.cursor?'next':null,mode:fallback?'lexical-only':'hybrid',
        notice:fallback?'模型不可用，本次仅按文字和筛选查找。':'文字命中另行保留。'}
    }
  },behavior)
  await button('查找方式与检索筛选').click()
  await page.getByRole('combobox',{name:'素材查找方式'}).selectOption('hybrid')
  await button('收起检索设置').click()
  const search=page.getByRole('textbox',{name:'搜索素材'})
  await search.fill('Blue poster')
  await search.press('Enter')
  const status=page.getByRole('region',{name:'检索状态'})
  const next=button('加载更多搜索结果')
  const settle=()=>page.waitForFunction(()=>!(document.querySelector<HTMLElement>('.library-search-status')?.innerText??'').includes('正在查询'))
  const set=(behavior:string)=>page.evaluate(value=>{(window as any).searchTest.behavior=value},behavior)
  const callCount=()=>page.evaluate(()=>(window as any).searchTest.calls.length)
  const waitHeld=()=>page.waitForFunction(()=>!!(window as any).searchTest.release)
  const release=()=>page.evaluate(()=>{(window as any).searchTest.release()})
  if(behavior==='delayed')await waitHeld()
  else if(behavior==='error')await status.getByRole('alert').waitFor()
  else await next.waitFor()
  return {button,search,next,status,set,settle,callCount,waitHeld,release}
}

await test('a failed first query is not a confirmed 0/0 or a no-results empty state',()=>run(async page=>{
  const {status}=await setup(page,'error')
  assert.doesNotMatch(await page.locator('body').innerText(),/没有找到匹配素材|素材库还没有内容|此文件夹暂无素材/)
  assert.doesNotMatch(await status.innerText(),/已显示 0\/0/)
  assert.equal(await page.getByRole('article').count(),0)
}))

await test('nothing in the words is not a no-results answer while the picture model wakes up',()=>run(async page=>{
  const {set,search,callCount}=await setup(page,'hybrid')
  await page.evaluate(()=>{const api=(window as any).damClient,run=api.retrieval.query
    api.retrieval.query=async(input:any)=>{const page=await run(input);return (window as any).searchTest.behavior==='waking'
      ?{...page,matches:[],total:0,nextCursor:null,mode:'lexical-only',notice:'搜索模型正在启动，先按文字查找。',retryAfterMs:1200}:page}})
  await set('waking')
  await search.fill('Blue');await search.press('Enter')
  await page.getByText('正在按画面含义查找…').waitFor()
  assert.equal(await page.getByText('没有找到匹配素材').count(),0)
  const before=await callCount()
  await set('hybrid')
  await page.getByRole('article').first().waitFor()
  assert.ok(await callCount()>before)
  assert.equal(await page.getByText('正在按画面含义查找…').count(),0)
}))

await test('the retained lexical page stays labelled through a failed retry and cancellation',()=>run(async page=>{
  const {status,button,set,next,waitHeld,release,settle}=await setup(page,'fallback')
  assert.match(await status.innerText(),/仅按文字/)
  await set('error')
  await button('重新查询').click()
  await status.getByRole('alert').waitFor()
  assert.equal(await page.getByRole('article').count(),1)
  assert.match(await status.innerText(),/仅按文字/)
  await set('delayed')
  await button('重新查询').click()
  await waitHeld()
  await button('取消查询').click()
  await release()
  await settle()
  assert.match(await status.innerText(),/取消/)
  assert.match(await status.innerText(),/仅按文字/)
  await set('fallback')
  await next.click()
  await button('查看 Red cover').waitFor()
  assert.match(await status.innerText(),/仅按文字/)
}))

await test('a response from before reconnect cannot reintroduce an asset recycled by the other client',()=>run(async page=>{
  const {button,set,release,settle}=await setup(page,'delayed')
  await set('hybrid')
  await page.evaluate(async()=>{
    const {qa}=(window as any).__libraryQA
    await qa.listeners.connection({connected:false,reconciling:false})
    qa.rows.shift()
    await qa.listeners.connection({connected:false,reconciling:true})
    await qa.listeners.connection({connected:true,reconciling:false})
  })
  await page.waitForFunction(()=>(window as any).__libraryQA.store.getState().assets.length===1)
  await release()
  await settle()
  assert.equal(await button('查看 Blue poster').count(),0)
  await button('查看 Red cover').waitFor()
}))

await test('refreshing the original rows and loading the next page must both take effect',()=>run(async page=>{
  const {button,next}=await setup(page,'hybrid')
  await page.evaluate(()=>{
    const w=window as any
    w.damClient.readSearchAssets=async()=>{
      await new Promise(resolve=>{w.searchTest.releaseRows=resolve})
      return []
    }
    w.__libraryQA.store.setState((s:any)=>({assets:[...s.assets]}))
  })
  await page.waitForFunction(()=>!!(window as any).searchTest.releaseRows)
  await next.click()
  await button('查看 Red cover').waitFor()
  await page.evaluate(()=>(window as any).searchTest.releaseRows())
  await button('查看 Blue poster').waitFor({state:'detached'})
  assert.equal(await button('查看 Red cover').count(),1)
}))

await test('an unrelated palette edit keeps loaded depth, selection and exact match reasons',()=>run(async page=>{
  const {button,next,callCount}=await setup(page,'hybrid')
  await next.click()
  await button('查看 Red cover').waitFor()
  const select=page.getByRole('checkbox',{name:'选择 Blue poster'})
  await select.check()
  const calls=await callCount()
  await page.evaluate(()=>{
    const w=window as any
    w.searchTest.revision++
    w.__libraryQA.store.setState((s:any)=>({assets:[...s.assets]}))
  })
  await page.waitForTimeout(480)
  assert.equal(await callCount(),calls)
  assert.equal(await button('查看 Red cover').count(),1)
  assert.ok(await select.isChecked())
  const detail=page.locator('[data-asset-id="fixture-blue"] .lc-match')
  assert.match(await detail.innerText(),/精确/)
  assert.match(await detail.innerText(),/画面相符/)
  assert.match(await detail.getAttribute('title')??'',/^精确命中 .*画面含义 · SigLIP2 · cosine 0\.720$/)
}))

await test('a canceled request stays stopped through a connection loss and late response',()=>run(async page=>{
  const {button,set,release,callCount,settle,status}=await setup(page,'delayed')
  await button('取消查询').click()
  const calls=await callCount()
  await set('hybrid')
  await page.evaluate(async()=>{
    const {qa}=(window as any).__libraryQA
    await qa.listeners.connection({connected:false,reconciling:true})
    await qa.listeners.connection({connected:true,reconciling:false})
    await qa.listeners.connection({connected:false,reconciling:true})
    await qa.listeners.connection({connected:true,reconciling:false})
  })
  await release()
  await settle()
  await page.waitForTimeout(350)
  assert.equal(await callCount(),calls)
  assert.match(await status.innerText(),/已取消/)
  assert.equal(await page.getByRole('article').count(),0)
  await button('重新查询').click()
  await button('查看 Blue poster').waitFor()
}))

await test('canceling an automatic return to page two leaves page one open without another dispatch',async()=>{
  await withLibraryRoute(async page=>{
    page.setDefaultTimeout(4000)
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    await button('查看 Blue poster').waitFor()
    await page.evaluate(()=>{(window as any).__libraryQA.smart.pageSize=1})
    await searchByTextOnly(page)
    const search=page.getByRole('textbox',{name:'搜索素材'})
    await search.fill('e')
    await search.press('Enter')
    await button('加载更多搜索结果').click()
    await button('查看 Red cover').waitFor()
    await page.getByRole('link',{name:'打开设置'}).click()
    await page.getByRole('link',{name:'返回素材工作区'}).waitFor()
    await page.evaluate(()=>{
      const w=window as any,original=w.damClient.searchAssetsPage
      w.pagingAttempts=0
      w.damClient.searchAssetsPage=async(input:any)=>{
        if(input.cursor&&++w.pagingAttempts===1)await new Promise(resolve=>{w.resumePage=resolve})
        return original(input)
      }
    })
    await page.getByRole('link',{name:'返回素材工作区'}).click()
    await page.waitForFunction(()=>!!(window as any).resumePage)
    await button('取消查询').click()
    await page.evaluate(()=>(window as any).resumePage())
    await button('查看 Blue poster').waitFor()
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(()=>(window as any).pagingAttempts),1)
    assert.equal(await button('查看 Red cover').count(),0)
    await button('加载更多搜索结果').click()
    await button('查看 Red cover').waitFor()
  },{withSmartFilters:true,withSettings:true})
})

await test('selection made while a replacement is computing pins the visible page until another explicit refresh',()=>run(async page=>{
  const {button,status,set,waitHeld,release,settle}=await setup(page,'hybrid')
  const selected=page.getByRole('checkbox',{name:'选择 Blue poster'})
  await set('delayed')
  await page.evaluate(()=>{(window as any).searchTest.reverse=true})
  await button('重新查询').click()
  await waitHeld()
  await selected.check()
  await release()
  await settle()
  assert.equal(await button('查看 Blue poster').count(),1,'held selection must keep page one visible')
  assert.ok(await selected.isChecked())
  assert.match(await status.innerText(),/重新查询可更新排序|重新查询.*排序/)
  await set('hybrid')
  await button('重新查询').click()
  await button('查看 Red cover').waitFor()
  assert.equal(await selected.count(),0)
  await button('加载更多搜索结果').click()
  await selected.waitFor()
  assert.ok(await selected.isChecked())
}))

for(const gesture of ['checkbox-down','key-down','inspect-down','fallback-return','transient-text'] as const){
  await test('a response during '+gesture+' cannot change the artwork under the pending action',()=>run(async page=>{
    const fallback=gesture==='fallback-return'
    const {button,status,set,waitHeld,release,settle}=await setup(page,fallback?'fallback':'hybrid')
    await set('delayed')
    await page.evaluate(textOnly=>Object.assign((window as any).searchTest,{reverse:true,textOnly}),gesture==='transient-text')
    await button('重新查询').click()
    await waitHeld()
    const selected=page.getByRole('checkbox',{name:'选择 Blue poster'})
    const inspect=gesture==='inspect-down'
    const target=inspect?button('查看 Blue poster'):selected
    if(fallback)await selected.check()
    else if(gesture==='key-down'){
      await target.focus()
      await page.keyboard.down('Space')
    }else{
      const box=await target.boundingBox()
      assert.ok(box)
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
      await page.mouse.down()
    }
    await release()
    await settle()
    assert.equal(await button('查看 Blue poster').count(),1,'the original target must remain under the pointer or keyboard until activation')
    if(gesture==='key-down')await page.keyboard.up('Space')
    else if(!fallback)await page.mouse.up()
    if(!inspect)assert.ok(await selected.isChecked())
    else await page.waitForFunction(()=>(window as any).__libraryQA.store.getState().selectedAsset?.id==='fixture-blue')
    assert.match(await status.innerText(),/重新查询可更新排序/)
    if(fallback)assert.match(await status.innerText(),/仅按文字/)
    if(gesture==='transient-text'){
      assert.match(await status.innerText(),/仍显示上次图文结果/)
      await page.evaluate(()=>{(window as any).searchTest.textOnly=false})
    }
    await set('hybrid')
    await button('重新查询').click()
    await button('查看 Red cover').waitFor()
  }))
}

await test('pinning cannot keep semantic results on screen after a model is withdrawn',()=>run(async page=>{
  const {button,status,set,waitHeld,release,settle}=await setup(page,'hybrid')
  await set('delayed')
  await page.evaluate(()=>{Object.assign((window as any).searchTest,{reverse:true,textOnly:true,revoked:true})})
  await button('重新查询').click()
  await waitHeld()
  await page.getByRole('checkbox',{name:'选择 Blue poster'}).check()
  await release()
  await settle()
  assert.equal(await button('查看 Blue poster').count(),0)
  await button('查看 Red cover').waitFor()
  assert.match(await status.innerText(),/仅按文字/)
  assert.doesNotMatch(await status.innerText(),/仍显示上次图文结果/)
}))

await test('removing and restoring the only hit invalidates the count without a new query',()=>run(async page=>{
  page.setDefaultTimeout(4000)
  const status=page.getByRole('region',{name:'检索状态'})
  const search=page.getByRole('textbox',{name:'搜索素材'})
  await searchByTextOnly(page)
  await search.fill('Blue')
  await search.press('Enter')
  await status.getByText('已显示 1/1').waitFor()
  const change=(restore:boolean)=>page.evaluate(restore=>{
    const w=window as any
    const {qa,store}=w.__libraryQA
    if(restore)qa.rows.push(w.removed)
    else w.removed=qa.rows.splice(qa.rows.findIndex((row:any)=>row.id==='fixture-blue'),1)[0]
    store.setState((s:any)=>({assets:[...s.assets]}))
    return qa.searches.length
  },restore)
  const reload=page.getByRole('button',{name:'重新查询',exact:true})
  const count=await change(false)
  await status.getByText(/内容已更新/).waitFor()
  assert.equal(await page.getByRole('article').count(),0)
  assert.doesNotMatch(await page.locator('body').innerText(),/已显示 0\/1|没有找到匹配素材/)
  assert.match(await status.innerText(),/当前显示 0 份/)
  assert.equal(await page.evaluate(()=>(window as any).__libraryQA.qa.searches.length),count)
  await reload.click()
  await status.getByText('已显示 0/0').waitFor()
  await page.getByText('没有找到匹配素材').waitFor()
  await change(true)
  await status.getByText(/内容已更新/).waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(),/已显示 0\/0|没有找到匹配素材/)
  await reload.click()
  await status.getByText('已显示 1/1').waitFor()
}))

await test('a late complete inventory keeps the exact count until membership changes',()=>run(async page=>{
  const status=page.getByRole('region',{name:'检索状态'})
  await status.getByText('已显示 2/2').waitFor({timeout:4000})
  const refresh=(replace:boolean)=>page.evaluate(async replace=>{
    const {store,qa}=(window as any).__libraryQA
    if(replace)qa.rows[1]={...qa.rows[1],id:'replacement',title:'New cover'}
    await store.getState().loadAssets()
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    return qa.searches.length
  },replace)
  const queries=await refresh(false)
  assert.match(await status.innerText(),/已显示 2\/2/)
  assert.doesNotMatch(await status.innerText(),/内容已更新/)
  assert.equal(await refresh(true),queries)
  await status.getByText(/内容已更新/).waitFor({timeout:4000})
  assert.equal(await page.getByRole('article').count(),1)
  assert.match(await status.innerText(),/当前显示 1 份/)
}))

await test('a late empty inventory keeps the first import action until a real member arrives',()=>withLibraryRoute(async page=>{
  const status=page.getByRole('region',{name:'检索状态'})
  const empty=page.getByRole('region',{name:'素材库为空'})
  await status.getByText('已显示 0/0').waitFor({timeout:4000})
  const refresh=()=>page.evaluate(async()=>{
    await (window as any).__libraryQA.store.getState().loadAssets()
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  await refresh()
  assert.equal(await empty.getByRole('button',{name:'添加素材'}).isVisible(),true)
  assert.doesNotMatch(await status.innerText(),/内容已更新/)
  await page.evaluate(()=>{
    ;(window as any).__libraryQA.qa.rows.push({id:'arrival',title:'New poster',file_name:'poster.png',file_type:'png',
      thumbnail_path:'https://fixture.invalid/blue.svg',width:400,height:600,ai_caption:'',tags:[]})
  })
  await refresh()
  await status.getByText(/内容已更新/).waitFor({timeout:4000})
  assert.equal(await empty.count(),0)
  await page.getByRole('button',{name:'重新查询',exact:true}).click()
  await status.getByText('已显示 1/1').waitFor({timeout:4000})
},{assets:[],withSmartFilters:true}))
