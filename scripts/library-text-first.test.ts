import {test} from 'node:test'
import assert from 'node:assert/strict'
import {withLibraryRoute} from './test-support/library-route'

await test('07 text first uses the real list, protects the pressed card, and ignores late replies after edit and cancellation',async()=>{
  await withLibraryRoute(async page=>{
    page.setDefaultTimeout(3100)
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    await button('查看 Blue poster').waitFor()
    await page.evaluate(()=>{
      const w=window as any,api=w.damClient,run=api.retrieval.query
      w.__libraryQA.textFirst=true
      w.held=[]
      api.retrieval.query=async (input:any)=>{
        const result=await run(input)
        result.matches.reverse()
        if(!w.refresh)await new Promise(resolve=>w.held.push(resolve))
        w.refresh=false
        return result
      }
    })
    await button('筛选').click()
    await page.getByRole('combobox',{name:'素材查找方式'}).selectOption('hybrid')
    await button('收起筛选').click()
    const field=page.getByRole('textbox',{name:'搜索素材'})
    const status=page.getByRole('region',{name:'检索状态'})
    const start=async (term:string,n:number)=>{
      await field.fill(term)
      await field.press('Enter')
      await page.waitForFunction(n=>(window as any).held.length===n,n)
    }
    const release=(i:number)=>page.evaluate(i=>(window as any).held[i](),i)
    const first=()=>page.getByRole('article').first().getAttribute('data-asset-id')
    await start('Blue',1)
    await status.getByText(/先显示文字/).waitFor()
    assert.equal(await first(),'fixture-blue')
    const box=await page.getByRole('checkbox',{name:'选择 Blue poster'}).boundingBox()
    assert.ok(box)
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
    await page.mouse.down()
    await release(0)
    await button('取消查询').waitFor({state:'hidden'})
    assert.equal(await first(),'fixture-blue')
    await page.mouse.up()
    assert.ok(await page.getByRole('checkbox',{name:'选择 Blue poster'}).isChecked())
    await page.evaluate(()=>{(window as any).refresh=true})
    await button('查看 Red cover').waitFor()
    assert.equal(await first(),'fixture-red')
    assert.ok(await page.getByRole('checkbox',{name:'选择 Blue poster'}).isChecked())
    await start('post',2)
    await status.getByText(/先显示文字/).waitFor()
    await start('Red',3)
    await status.getByText(/先显示文字/).waitFor()
    await release(1)
    await button('查看 Red cover').waitFor()
    assert.equal(await first(),'fixture-red')
    await button('取消查询').click()
    await release(2)
    await status.getByText(/已取消/).first().waitFor()
    assert.equal(await page.getByRole('article').count(),1)
    assert.equal(await first(),'fixture-red')
    await start('Blue poster',4)
    await status.getByText(/先显示文字/).waitFor()
    await page.evaluate(async()=>{
      const {qa}=(window as any).__libraryQA
      await qa.listeners.connection({connected:false,reconciling:false})
      qa.rows.shift()
      await qa.listeners.connection({connected:true,reconciling:false})
    })
    await page.waitForFunction(()=>(window as any).held.length===5)
    await release(3)
    await release(4)
    await page.getByText('1 份',{exact:true}).first().waitFor()
    assert.equal(await first(),'fixture-red')
  },{withSmartFilters:true,compareDelivery:true})
})

await test('07 cannot replace completed hybrid results with late text, or expose matches from a former library',async()=>{
  await withLibraryRoute(async page=>{
    page.setDefaultTimeout(3500)
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    await button('查看 Blue poster').waitFor()
    await page.evaluate(()=>{
      const w=window as any,api=w.damClient,hybrid=api.retrieval.query,lexical=api.searchAssetsPage
      w.__libraryQA.textFirst=true
      api.retrieval.query=async (request:any)=>{
        const response=await hybrid(request)
        response.matches.reverse()
        if(request.query==='post')await new Promise(resolve=>{w.releaseHybrid=resolve})
        return response
      }
      api.searchAssetsPage=async (request:any)=>{
        const response=await lexical(request)
        if(request.query==='Blue')await new Promise(resolve=>{w.releaseText=resolve})
        return response
      }
    })
    await button('筛选').click()
    await page.getByRole('combobox',{name:'素材查找方式'}).selectOption('hybrid')
    await button('收起筛选').click()
    const field=page.getByRole('textbox',{name:'搜索素材'})
    const status=page.getByRole('region',{name:'检索状态'})
    await field.fill('Blue')
    await field.press('Enter')
    await page.waitForFunction(()=>!!(window as any).releaseText)
    await page.waitForFunction(()=>document.querySelectorAll('article').length===2)
    await page.evaluate(()=>(window as any).releaseText())
    const waitForPaint=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    await waitForPaint()
    assert.equal(await page.getByRole('article').first().getAttribute('data-asset-id'),'fixture-red')
    assert.equal(await page.getByRole('article').count(),2)
    await field.fill('post')
    await field.press('Enter')
    await status.getByText(/先显示文字/).waitFor()
    await page.evaluate(async()=>{
      const {qa}=(window as any).__libraryQA
      qa.projection={state:'ready',identity:'other-library',generation:'new-generation'}
      qa.rows.splice(0,qa.rows.length,{...qa.rows[0],id:'new-asset',title:'Other library'})
      await qa.listeners.workspace()
    })
    await button('查看 Other library').waitFor()
    await page.evaluate(()=>(window as any).releaseHybrid())
    await waitForPaint()
    assert.equal(await page.getByRole('article').count(),1)
    assert.equal(await page.getByRole('article').first().getAttribute('data-asset-id'),'new-asset')
    assert.equal(await field.inputValue(),'')
  },{withSmartFilters:true,compareDelivery:true})
})
