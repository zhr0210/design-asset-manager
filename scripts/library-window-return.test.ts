import assert from 'node:assert/strict'
import {test} from 'node:test'
import {withLibraryRoute} from './test-support/library-route'

const scope={libraryIdentity:'qa-library',generation:'qa-generation'}
const sample=(id:string)=>({assetId:id,...scope,configureAi:false,promptDraft:id+' prompt',descriptionDraft:{value:id+' draft',baseCaption:''}})
const delayed='after-100'
const event=(id:string,kind:'return'|'locate')=>({kind,context:{...sample(id),setId:'work:A'}})
const fixture={withWorkSets:true,media:async(route:import('playwright').Route)=>route.fulfill({
  contentType:'image/svg+xml',body:'<svg width="320" height="180" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="180" fill="#33a"/></svg>'
})}
const fallback='fixture-blue'
const focusTitle='第 101 份'
const start=async(page:import('playwright').Page)=>{
  page.setDefaultTimeout(4500)
  await page.getByRole('checkbox',{name:'选择 Blue poster',exact:true}).check()
  const search=page.getByRole('textbox',{name:'搜索素材',exact:true})
  await search.fill('Blue')
  await page.waitForFunction(()=>document.querySelectorAll('article').length===1)
  await page.getByRole('button',{name:'查看 Blue poster',exact:true}).click()
  await page.getByRole('region',{name:'素材详细分析'}).waitFor()
  await page.evaluate(({delayed,focusTitle})=>{
    const {qa,store}=(window as any).__libraryQA
    const client=(window as any).damClient
    const read=client.readSearchAssets
    const original=client.mediaUrl
    client.mediaUrl=(url:string)=>url.endsWith('/'+delayed)?'/media/active/cross-page.png':original(url)
    qa.references=[]
    qa.pending={}
    qa.delayed=[]
    client.readSearchAssets=async (request:any)=>{
      qa.references.push(request)
      if(qa.delayed.includes(request.ids[0])){
        qa.delayed=qa.delayed.filter((id:string)=>request.ids[0]!==id)
        await new Promise<void>(r=>qa.pending[request.ids[0]]=r)
      }
      const result=await read(request)
      if(request.ids.includes('wrong-id'))return read({...request,ids:['fixture-red']})
      if(request.ids.includes('missing'))return []
      if(request.ids.includes('offline'))throw Error('Connection interrupted')
      if(request.ids.includes(delayed)){
        const [blue]=await read({...request,ids:['fixture-blue']})
        return [...result,{...blue,id:delayed,title:focusTitle,fileName:'101.png',fileType:'png',thumbnailRef:delayed}]
      }
      return result
    }
    if(store.getState().assets.some((a:any)=>a.id===delayed))throw Error('Late asset leaked into page one')
  },{delayed,focusTitle})
}
for(const kind of ['return','locate'] as const){
  await test(kind+' resolves the precise member outside the current page and preserves the selection',async()=>{
    await withLibraryRoute(async page=>{
      await start(page)
      const ctx=event(delayed,kind)
      await page.evaluate(({kind,context})=>(window as any).__libraryQA.qa.listeners[kind](context),ctx)
      const focus=page.getByRole('dialog',{name:'专注模式'})
      if(kind==='return'){
        await focus.waitFor()
        assert.equal(await focus.locator('.focus-title').textContent(),focusTitle)
        assert.match(await focus.locator('.focus-header').innerText(),/1\s*\/\s*1/)
        await focus.getByRole('button',{name:'关闭专注模式'}).click()
        assert.equal(await page.evaluate(id=>(window as any).__libraryQA.view.getState().prompts[id],delayed),delayed+' prompt')
      }else{
        await page.getByRole('region',{name:'素材详细分析'}).getByRole('img',{name:focusTitle,exact:true}).waitFor()
        await page.getByRole('button',{name:'后退',exact:true}).click()
      }
      await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('[aria-label="搜索素材"]')?.value==='Blue')
      assert.ok(await page.getByRole('checkbox',{name:'选择 Blue poster',exact:true}).isChecked())
      const reads=await page.evaluate(()=>(window as any).__libraryQA.qa.references)
      assert.ok(reads.some((r:any)=>r.ids.join()===delayed&&r.generation===scope.generation&&r.libraryIdentity===scope.libraryIdentity))
    },fixture)
  })
  await test(kind+' never labels the previously selected card or an unexpected row as the requested member',async()=>{
    await withLibraryRoute(async page=>{
      await start(page)
      for(const id of ['missing','wrong-id','offline']){
        await page.evaluate(async({kind,context})=>{
          const {qa}=(window as any).__libraryQA
          await qa.listeners[kind](context)
        },event(id,kind))
        await page.waitForFunction(id=>(window as any).__libraryQA.qa.references.some((r:any)=>r.ids.includes(id)),id)
        await page.getByRole('alert').filter({hasText:/无法定位|暂不可|不可用/}).first().waitFor()
        assert.equal(await page.getByRole('dialog',{name:'专注模式'}).count(),0)
        assert.equal(await page.evaluate(()=>(window as any).__libraryQA.store.getState().selectedAsset?.id),fallback)
        if(kind==='return')assert.equal(await page.evaluate(id=>(window as any).__libraryQA.view.getState().prompts[id],id),id+' prompt')
      }
    },fixture)
  })
  await test(kind+' discards late responses after a newer return',async()=>{
    await withLibraryRoute(async page=>{
      await start(page)
      await page.evaluate(({kind,context})=>{
        const {qa}=(window as any).__libraryQA
        qa.delayed=[context.assetId]
        qa.first=qa.listeners[kind](context)
      },event(delayed,kind))
      await page.waitForFunction(id=>typeof (window as any).__libraryQA.qa.pending[id]==='function',delayed)
      await page.evaluate(({kind,context})=>(window as any).__libraryQA.qa.listeners[kind](context),event('fixture-red',kind))
      await page.waitForFunction(()=>(window as any).__libraryQA.store.getState().selectedAsset?.id==='fixture-red')
      await page.evaluate(async id=>{
        const {qa}=(window as any).__libraryQA
        qa.pending[id]()
        await qa.first
        await new Promise(requestAnimationFrame)
      },delayed)
      assert.equal(await page.evaluate(()=>(window as any).__libraryQA.store.getState().selectedAsset?.id),'fixture-red')
    },fixture)
  })
}

for(const kind of ['return','locate'] as const){
  await test(kind+' while an older preview is still open shows only the target',async()=>{
    await withLibraryRoute(async page=>{
      await start(page)
      await page.getByRole('button',{name:'查看 Blue poster',exact:true}).press('Space')
      const focus=page.getByRole('dialog',{name:'专注模式',exact:true})
      await focus.getByText('Blue poster',{exact:true}).first().waitFor()
      await page.evaluate(({kind,context})=>(window as any).__libraryQA.qa.listeners[kind](context),event(delayed,kind))
      await page.waitForFunction(id=>(window as any).__libraryQA.store.getState().selectedAsset?.id===id,delayed)
      if(kind==='return')await focus.locator('.focus-title').filter({hasText:focusTitle}).waitFor()
      else {
        await focus.waitFor({state:'hidden'})
        await page.getByRole('region',{name:'素材详细分析'}).getByRole('img',{name:focusTitle}).waitFor()
      }
    },fixture)
  })
  await test(kind+' delayed window request does not interrupt a later manual choice',async()=>{
    await withLibraryRoute(async page=>{
      await start(page)
      await page.evaluate(({kind,context})=>{
        const {qa}=(window as any).__libraryQA
        qa.delayed=[context.assetId]
        qa.first=qa.listeners[kind](context)
      },event(delayed,kind))
      await page.waitForFunction(id=>typeof (window as any).__libraryQA.qa.pending[id]==='function',delayed)
      await page.getByRole('textbox',{name:'搜索素材',exact:true}).fill('Red')
      await page.getByRole('button',{name:'查看 Red cover',exact:true}).click()
      await page.waitForFunction(()=>(window as any).__libraryQA.store.getState().selectedAsset?.id==='fixture-red')
      await page.evaluate(async id=>{
        const {qa}=(window as any).__libraryQA
        qa.pending[id]()
        await qa.first
        await new Promise(requestAnimationFrame)
      },delayed)
      assert.equal(await page.evaluate(()=>(window as any).__libraryQA.store.getState().selectedAsset?.id),'fixture-red')
      assert.equal(await page.getByRole('dialog',{name:'专注模式'}).count(),0)
      if(kind==='return')assert.equal(await page.evaluate(id=>(window as any).__libraryQA.view.getState().prompts[id],delayed),delayed+' prompt')
    },fixture)
  })
}
await test('a card owns its input stream until returned and a later local edit survives a stray event',async()=>{
  await withLibraryRoute(async page=>{
    await start(page)
    const result=await page.evaluate(async (context)=>{
      const {qa,view}=(window as any).__libraryQA
      const apply=(value:string)=>qa.listeners.card({...context,promptDraft:value,descriptionDraft:{value,baseCaption:''}})
      view.getState().setDesktopAsset(context.assetId)
      await apply('青')
      await apply('青色海报')
      const read=()=>[view.getState().prompts[context.assetId],view.getState().descriptions[context.assetId].value]
      const typed=read()
      await qa.listeners.return({...context,promptDraft:'青色海报 七月',descriptionDraft:{value:'海报定稿',baseCaption:''}})
      const returned=read()
      view.getState().setPrompt(context.assetId,'工作台修改')
      view.getState().setDescription(context.assetId,{value:'工作台描述',baseCaption:''})
      await apply('已离开的卡片')
      return {typed,returned,local:read()}
    },sample(fallback))
    assert.deepEqual(result.typed,['青色海报','青色海报'])
    assert.deepEqual(result.returned,['青色海报 七月','海报定稿'])
    assert.deepEqual(result.local,['工作台修改','工作台描述'])
  },fixture)
})

await test('a returning window leaves an uncommitted sticky note editable and identifies the interruption',async()=>{
  await withLibraryRoute(async page=>{
    await start(page)
    await page.getByRole('button',{name:'查看 Blue poster',exact:true}).press('Space')
    const focus=page.getByRole('dialog',{name:'专注模式',exact:true})
    await focus.getByRole('button',{name:'添加笔记'}).click()
    await focus.getByRole('button',{name:'便签',exact:true}).click()
    await focus.locator('.canvas-image-frame svg').click({position:{x:34,y:29}})
    const sticky=focus.getByRole('textbox',{name:'标注文字内容'})
    await sticky.fill('这里先保留')
    await page.evaluate(({kind,context})=>(window as any).__libraryQA.qa.listeners[kind](context),event(delayed,'return'))
    assert.equal(await sticky.inputValue(),'这里先保留')
    assert.equal(await page.evaluate(()=>(window as any).__libraryQA.store.getState().selectedAsset?.id),fallback)
    await focus.getByRole('alert').filter({hasText:/先.*标注|先.*编辑/}).waitFor()
    assert.equal(await page.evaluate(id=>(window as any).__libraryQA.view.getState().prompts[id],delayed),delayed+' prompt')
  },fixture)
})

await test('after an expired search returns, focus remains on the inspected card before checking hidden selections',async()=>{
 await withLibraryRoute(async page=>{
   const button=(name:string)=>page.getByRole('button',{name,exact:true})
   await page.getByRole('checkbox',{name:'选择 Red cover'}).check()
   await start(page)
   await button('查看 Blue poster').press('Space')
   const dialog=page.getByRole('dialog',{name:'专注模式'})
   await dialog.waitFor()
   await page.keyboard.press('Escape')
   await dialog.waitFor({state:'hidden'})
   await button('工作模式').click()
   await page.clock.setFixedTime(new Date(Date.now()+21*60*1000))
   await button('后退').click()
   await page.getByText('上次结果已到期，已按原条件重新查询，内容可能变化。').waitFor()
   await page.getByText('当前未显示 1 份',{exact:true}).waitFor()
   await page.getByRole('region',{name:'素材详细分析'}).waitFor()
   await page.waitForFunction(()=>document.activeElement?.id==='asset-card-open-fixture-blue',null,{timeout:2500})
   await button('核对已选素材').click()
   assert.deepEqual(await page.getByRole('dialog',{name:'核对已选素材'}).locator('li strong').allTextContents(),['Red cover','Blue poster'])
 },fixture)
})
