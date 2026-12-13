import assert from 'node:assert/strict'
import {test} from 'node:test'
import {withLibraryRoute} from './test-support/library-route'

await test('dynamic folders resolve unpaged covers in the active library, recover from read errors and use scoped searches',async()=>{
  const paths:string[]=[]
  await withLibraryRoute(async page=>{
    page.setDefaultTimeout(4400)
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    await button('查看 Blue poster').waitFor()
    await page.evaluate(()=>{
      const w=window as any
      const api=w.damClient
      w.failDirectory=true
      api.mediaUrl=(url:string)=>url.replace('dam-preview://preview/','/media/active/')
      api.library.aiFolders=async()=>w.failDirectory?{success:false}:{success:true,value:[
        {id:'ai:tag:银杏',name:'银杏',coverIds:['unpaged:leaf','unpaged:sun','fixture-red'],count:101},
        {id:'ai:pending',name:'标签待确认',coverIds:['unpaged:leaf'],count:1}]}
    })
    await button('文件夹').click()
    await button('重新读取 AI 文件夹').waitFor()
    await page.evaluate(()=>{(window as any).failDirectory=false})
    await button('重新读取 AI 文件夹').click()
    const folder=button('打开文件夹 银杏')
    await folder.waitFor()
    assert.match(await folder.innerText(),/101 份内容.*AI 动态分类/)
    await folder.locator('img').nth(2).waitFor()
    assert.deepEqual(await folder.locator('img').evaluateAll(imgs=>imgs.map(img=>img.getAttribute('src'))),
      ['unpaged%3Aleaf','unpaged%3Asun','fixture-red'].map(id=>'/media/active/qa-library/qa-generation/'+id))
    await page.waitForFunction(()=>[...document.querySelectorAll<HTMLImageElement>('.visual-folder img')].every(img=>img.naturalWidth>0))
    assert.ok(paths.some(path=>path.endsWith('unpaged%3Aleaf')))
    await folder.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.some((q:any)=>q.aiFolderId==='ai:tag:银杏'))
    const calls=await page.evaluate(()=>(window as any).__libraryQA.qa.searches)
    assert.equal(calls.at(-1).folderId,undefined)
  },{media:async route=>{
    paths.push(new URL(route.request().url()).pathname)
    await route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="#234567"/></svg>'})
  }})
})

await test('keyboard tag decisions keep a correction separate until reviewed, preserve failed input and recover at a narrow width',async()=>{
  await withLibraryRoute(async page=>{
    page.setDefaultTimeout(4600)
    await page.setViewportSize({width:1440,height:930})
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    await button('查看 Blue poster').waitFor()
    // Match the production document reset in this fixture without Tailwind preflight.
    await page.addStyleTag({content:'body{margin:0;overflow:hidden}'})
    await page.evaluate(()=>{
      const w=window as any,api=w.damClient
      const state=w.__libraryQA.decisions={prepared:[],writes:[],discarded:[],fail:true,ready:false}
      const tags=['几何','留白','春天']
      const current={evidenceId:'ev-blue',assetId:'fixture-blue',model:'合成模型',createdAt:'2026-07-14T05:30:00.000Z',pendingTags:tags,tags,
        observedTagCount:3,requestGeneration:2,sourceFamily:'independent-tags-v1',normalizationVersion:'tags-nfkc-lower-v1'}
      const search=api.searchAssetsPage
      api.searchAssetsPage=async(q:any)=>{
        const result=await search(q)
        for(const {asset} of result.matches)if(asset.id==='fixture-blue')asset.tagAnalysis=structuredClone(current)
        state.ready=true
        return result
      }
      api.tagDecisions={
        prepare:async(input:any)=>{
          const receipt='plan:'+state.prepared.push(input)
          return {ok:true,value:{...input,receipt,storageNotice:'会保存人工标签并隐藏原建议。',requiresUpgrade:false}}
        },
        confirm:async(receipt:string)=>{
          const plan=state.prepared[Number(receipt.split(':')[1])-1]
          state.writes.push(receipt)
          if(state.fail){state.fail=false;return {ok:false,error:'标签暂时未保存。'}}
          current.pendingTags=current.pendingTags.filter(t=>t!==plan.tag)
          return {ok:true,value:{current:structuredClone(current)}}
        },
        discard:async(id:string)=>{state.discarded.push(id);return {ok:true}}
      }
    })
    const read=()=>page.evaluate(()=>(window as any).__libraryQA.decisions)
    await button('重新查询').click()
    await page.waitForFunction(()=>(window as any).__libraryQA.decisions.ready)
    await button('查看 Blue poster').click()
    const edit=button('修正 AI 标签 几何')
    const inspector=page.getByRole('region',{name:'素材详细分析'})
    await inspector.getByText(/合成模型.*2026.*受控预览/).waitFor()
    const readyForKeyboard=async(location:typeof edit)=>{
      const state=await location.evaluate(el=>{
        const r=el.getBoundingClientRect()
        const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
        return {focused:document.activeElement===el,visible:el.contains(hit),rect:r.toJSON(),
          inBounds:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,hit:hit?.tagName}
      })
      assert.ok(state.focused&&state.visible&&state.inBounds&&state.rect.width>=24&&state.rect.height>=24,
        (await location.getAttribute('aria-label')||await location.innerText())+JSON.stringify(state))
    }
    await page.setViewportSize({width:720,height:620})
    await page.waitForFunction(()=>document.querySelector('.anchored-grid')!.getBoundingClientRect().width<450)
    await page.evaluate(async()=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      await Promise.allSettled(document.querySelector('.anchored-grid')!.getAnimations({subtree:true}).map(a=>a.finished))
    })
    const initialWidth=await button('查看 Blue poster').evaluate(el=>el.clientWidth)
    assert.ok(initialWidth>=150,'Anchor compressed artwork to '+initialWidth+'px')
    await edit.focus()
    await readyForKeyboard(edit)
    await page.keyboard.press('Enter')
    const input=page.getByRole('textbox',{name:'修正后的标签',exact:true})
    await input.waitFor()
    assert.equal(await input.evaluate(e=>document.activeElement===e),true)
    const review=button('核对标签修正')
    await input.fill('  ')
    assert.ok(await review.isDisabled())
    await input.fill('纸上构成')
    await page.keyboard.press('Enter')
    const cancel=button('取消选择')
    await cancel.waitFor()
    await readyForKeyboard(cancel)
    const reviewFrame=await inspector.evaluate(el=>{
      const panel=el.getBoundingClientRect(),root=el.querySelector('.inspector-scroll')!.getBoundingClientRect()
      const choice=el.querySelector('.visual-ai-review')!.getBoundingClientRect()
      const add=document.querySelector('.floating-navigation')!.getBoundingClientRect()
      const slider=document.querySelector('.layout-slider')!.getBoundingClientRect()
      return {header:add.right<=panel.left,slider:slider.right<=panel.left,top:choice.top-root.top,bottom:root.bottom-choice.bottom}
    })
    assert.ok(reviewFrame.slider&&reviewFrame.header&&reviewFrame.top>=-1&&reviewFrame.bottom>=-1,JSON.stringify(reviewFrame))
    await page.keyboard.press('Enter')
    await input.waitFor()
    await readyForKeyboard(input)
    assert.equal(await input.inputValue(),'纸上构成')
    assert.deepEqual((await read()).writes,[])
    assert.deepEqual((await read()).discarded,['plan:1'])
    await review.click()
    const confirm=button('确认保存修正')
    const region=page.getByRole('region',{name:'确认保存标签选择'})
    assert.match(await region.innerText(),/几何[\s\S]*纸上构成/)
    await readyForKeyboard(cancel)
    await page.keyboard.press('Tab')
    await readyForKeyboard(confirm)
    await page.keyboard.press('Enter')
    await page.getByText('标签暂时未保存。',{exact:true}).waitFor()
    await readyForKeyboard(input)
    assert.equal(await input.inputValue(),'纸上构成')
    await review.click()
    await confirm.click()
    await edit.waitFor({state:'hidden'})
    const first=(await read()).prepared[0]
    assert.deepEqual([first.assetId,first.evidenceId,first.tag,first.decision,first.replacement],
      ['fixture-blue','ev-blue','几何','correct','纸上构成'])
    await button('确认 AI 标签 留白').click()
    await button('拒绝 AI 标签 春天').click()
    await button('拒绝 AI 标签 春天').waitFor({state:'hidden'})
    assert.deepEqual((await read()).writes,['plan:2','plan:3','plan:4','plan:5'])
    for (const width of [720,1024]) {
      await page.setViewportSize({width,height:620})
      const last=button('加入工作窗口')
      await last.focus()
      await readyForKeyboard(last)
      const geometry=await page.evaluate(()=>{
        const r=document.querySelector('.workspace-shell')!.getBoundingClientRect()
        const dock=document.querySelector('input[aria-label="搜索素材"]')!.getBoundingClientRect()
        return {width:document.documentElement.scrollWidth,top:r.top,bottom:r.bottom,search:dock.bottom}
      })
      assert.equal(geometry.width,width)
      assert.ok(geometry.top===0&&geometry.bottom<=620&&geometry.search<=620,JSON.stringify(geometry))
    }
  })
})
