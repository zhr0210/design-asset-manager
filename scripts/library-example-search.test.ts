import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Page} from 'playwright'
import {withLibraryRoute} from './test-support/library-route'

const route={withSmartFilters:true,withSettings:true}
function ui(page:Page){
  page.setDefaultTimeout(3500)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const status=page.getByRole('region',{name:'检索状态'})
  const search=page.getByRole('textbox',{name:'搜索素材'})
  const select=button('选择一张图找相似')
  const open=()=>button('筛选').click()
  const close=()=>button('收起筛选').click()
  const releases=()=>page.evaluate(()=>(window as any).__libraryQA.smart.releasedGrants as string[])
  const requests=()=>page.evaluate(()=>(window as any).__libraryQA.qa.searches)
  const blue=async()=>{
    await search.waitFor()
    await page.evaluate(()=>{(window as any).__libraryQA.smart.worded=true})
    await search.fill('Blue')
    await search.press('Enter')
    await page.getByText('1 份',{exact:true}).first().waitFor()
    await page.locator('#asset-card-select-fixture-blue').press('Space')
  }
  return {button,select,status,search,open,close,releases,requests,blue}
}

await test('no qualified space leaves the text results and selection intact and does not start an image search',async()=>{
  await withLibraryRoute(async page=>{
    const {select,blue,open,button,requests}=ui(page)
    await blue()
    await open()
    assert.ok(await select.isDisabled())
    assert.ok(await button('查找当前素材的相似图').isDisabled())
    await page.getByRole('region',{name:'以图查找与搜索方式'}).getByText(/暂时无法以图查找/).waitFor()
    assert.ok(await page.getByRole('checkbox',{name:'选择 Blue poster'}).isChecked())
    assert.equal((await requests()).some((r:any)=>r.mode==='image'),false)
  })
})

await test('an unavailable runner after selection restores the exact previous page, hard conditions and selection',async()=>{
  await withLibraryRoute(async page=>{
    const {blue,select,status,open,close,search,releases,requests}=ui(page)
    await blue()
    const before=await requests()
    await page.evaluate(()=>{
      const api=(window as any).damClient.retrieval
      const query=api.query
      api.query=async(req:any)=>{
        const result=await query(req)
        return {...result,mode:'image',matches:[],total:0,coverage:{...result.coverage,selectedSpaceId:null},notice:'以图查找需要准备模型。'}
      }
    })
    await open()
    await select.click()
    await close()
    await status.getByRole('alert').filter({hasText:/以图查找不可用/}).waitFor()
    assert.equal(await search.inputValue(),'Blue')
    assert.equal(await page.getByRole('article').count(),1)
    assert.ok(await page.getByRole('checkbox',{name:'选择 Blue poster'}).isChecked())
    assert.equal((await releases()).length,1)
    assert.equal((await requests()).length,before.length+1,'a failed image search must not silently run a lexical query')
    assert.equal((await requests()).at(-1).mode,'image')
    assert.equal(await status.getByText(/外部例图.*全库/).count(),0)
    assert.equal(await page.getByRole('button',{name:'取消查询'}).count(),0)
  },route)
})

await test('a picker that returns after navigation releases its grant without touching the next page',async()=>{
  await withLibraryRoute(async page=>{
    const {select,open,close,releases,requests}=ui(page)
    await open()
    await page.evaluate(()=>{
      const api=(window as any).damClient.retrieval
      const pick=api.selectFile
      api.selectFile=async(_scope:any,id:string)=>new Promise(resolve=>{
        ;(window as any).picker={id,canceled:[]}
        ;(window as any).finishPicker=()=>resolve(pick())
      })
      api.cancelSelection=async(id:string)=>(window as any).picker.canceled.push(id)
    })
    await select.click()
    await page.waitForFunction(()=>typeof (window as any).finishPicker==='function')
    await close()
    await page.getByRole('link',{name:'打开设置'}).click()
    await page.getByRole('link',{name:'返回素材工作区'}).waitFor()
    const pending=await page.evaluate(()=>(window as any).picker)
    assert.ok(pending.id)
    assert.deepEqual(pending.canceled,[pending.id])
    await page.evaluate(()=>(window as any).finishPicker())
    await page.waitForFunction(()=>(window as any).__libraryQA.smart.releasedGrants.length>0)
    assert.equal((await releases()).length,1)
    assert.equal((await requests()).some((r:any)=>r.mode==='image'),false)
  },route)
})

await test('source and scope are visible, replacement revokes the first grant and late results cannot replace the library example',async()=>{
  await withLibraryRoute(async page=>{
    const {blue,open,close,button,select,status,requests,releases}=ui(page)
    await blue()
    await page.evaluate(()=>{
      const api=(window as any).damClient.retrieval
      const query=api.query
      api.query=async(req:any)=>{
        const result=await query(req)
        if(req.externalGrant)return new Promise(resolve=>{(window as any).lateImage=()=>resolve(result)})
        return {...result,matches:result.matches.slice(0,1),total:1}
      }
    })
    await open()
    await select.click()
    await close()
    await page.waitForFunction(()=>Boolean((window as any).lateImage))
    await status.getByText(/外部例图.*全库/).waitFor()
    await open()
    await button('查找当前素材的相似图').click()
    await close()
    await status.getByText(/库内例图.*Blue poster.*全库/).waitFor()
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.at(-1)?.imageAssetId==='fixture-blue')
    await page.getByText('1 份',{exact:true}).first().waitFor()
    const latest=(await requests()).at(-1)
    assert.equal(latest.imageRevision,'rev:1')
    assert.equal(latest.externalGrant,undefined)
    assert.equal((await releases()).length,1)
    await page.evaluate(()=>(window as any).lateImage())
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.equal(await page.getByRole('article').count(),1)
    await button('筛选').click(); await button('已保存的搜索').click()
    await button('保存当前搜索').click()
    await page.getByRole('textbox',{name:'筛选名称'}).fill('以图查找')
    await page.evaluate(()=>{(window as any).__libraryQA.smart.lose=false})
    await button('保存智能筛选').click()
    await button('打开筛选 以图查找').waitFor()
    const saved=await page.evaluate(()=>(window as any).__libraryQA.smart.writes.at(-1))
    assert.equal(saved.command.criteria.imageAssetId,'fixture-blue')
    assert.equal(saved.command.criteria.imageRevision,'rev:1')
    assert.doesNotMatch(JSON.stringify(saved),/query-file:|external-ref|inputSha256/)
  },route)
})

for(const reason of ['cancel','disconnect','expiry'] as const)
await test(reason+' invalidates the active example and rejects late results without replaying a lexical search',async()=>{
  await withLibraryRoute(async page=>{
    const {open,close,button,select,status,requests,releases}=ui(page)
    await open()
    await page.evaluate(reason=>{
      const api=(window as any).damClient.retrieval
      const query=api.query,pick=api.selectFile
      if(reason==='expiry')api.selectFile=async()=>({...await pick(),expiresAt:Date.now()+950})
      api.query=async(req:any)=>{
        const result=await query(req)
        return new Promise(resolve=>{(window as any).resumeExpired=()=>resolve(result)})
      }
    },reason)
    await select.click()
    await close()
    await page.waitForFunction(()=>Boolean((window as any).resumeExpired))
    const count=(await requests()).length
    if(reason==='disconnect')await page.evaluate(()=>(window as any).__libraryQA.qa.listeners.connection({connected:false}))
    if(reason==='cancel')await button('取消查询').click()
    await status.getByRole('alert').filter({hasText:/外部.*重新选择/}).waitFor()
    await page.waitForFunction(()=>(window as any).__libraryQA.smart.releasedGrants.length===1)
    await page.evaluate(()=>(window as any).resumeExpired())
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.equal((await requests()).length,count)
    assert.equal((await releases()).length,1)
    assert.equal(await page.getByRole('article').count(),0)
    if(reason==='disconnect'){
      await page.getByText(/本机 DAM 连接已中断/).waitFor()
      await page.evaluate(()=>(window as any).__libraryQA.qa.listeners.connection({connected:true,reconciling:false}))
      await page.getByText(/本机 DAM 连接已中断/).waitFor({state:'hidden'})
      await status.getByRole('alert').filter({hasText:/外部.*重新选择/}).waitFor()
      assert.equal((await requests()).length,count)
    }
    await open();await button('清除示例图').click();await close()
    await button('查看 Blue poster').waitFor()
  },route)
})

await test('a missing image source after a successful first page closes pagination instead of keeping stale cards',async()=>{
  await withLibraryRoute(async page=>{
    const {open,close,button,select,status}=ui(page)
    await open()
    await page.evaluate(()=>{
      const api=(window as any).damClient.retrieval
      const query=api.query
      api.query=async(req:any)=>{
        if(req.cursor)throw Error('RETRIEVAL_QUERY_IMAGE_EXPIRED')
        const result=await query(req)
        return {...result,matches:result.matches.slice(0,1),nextCursor:'one-more'}
      }
    })
    await select.click()
    await close()
    await status.getByText(/外部例图/).waitFor()
    await page.locator('.lc-gallery-scroll').dispatchEvent('scroll')
    await status.getByRole('alert').filter({hasText:/重新选择/}).waitFor()
    assert.equal(await page.getByRole('article').count(),0)
    assert.equal(await button('加载更多搜索结果').count(),0)
    await page.waitForFunction(()=>(window as any).__libraryQA.smart.releasedGrants.length===1)
  },route)
})

await test('asset changes refresh coverage immediately and a slower previous read cannot re-enable unavailable image search',async()=>{
  await withLibraryRoute(async page=>{
    const {open}=ui(page)
    await open()
    const select=ui(page).select
    await select.click({trial:true})
    await page.evaluate(()=>{
      const {store,qa}=(window as any).__libraryQA
      const api=(window as any).damClient.retrieval,read=api.coverage
      let first=true
      api.coverage=async()=>{
        const pause=first
        first=false
        const snapshot=await read()
        if(pause)await new Promise<void>(finish=>{qa.finishOldRead=finish})
        return pause ? snapshot : {...snapshot,indexed:0}
      }
      qa.add=()=>{
        const id='added:'+qa.rows.length
        qa.rows.push({...qa.rows[0],id})
        const {assets}=store.getState()
        store.setState({assets:[...assets,{...assets[0],id}]})
      }
      qa.add()
    })
    await page.waitForFunction(()=>!!(window as any).__libraryQA.qa.finishOldRead,null,{timeout:1200})
    const total=await page.evaluate(()=>{
      const {qa}=(window as any).__libraryQA
      qa.add()
      return qa.rows.length
    })
    assert.ok(total>2)
    await page.waitForFunction(()=>document.querySelector<HTMLButtonElement>('.retrieval-search-row button:nth-of-type(2)')?.disabled,null,{timeout:1200})
    await page.evaluate(async()=>{
      ;(window as any).__libraryQA.qa.finishOldRead()
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
    })
    assert.ok(await select.isDisabled())
  },route)
})

for(const change of ['gone','revision']){
  await test('a library example outside the returned page is checked again after a source update: '+change,async()=>{
    await withLibraryRoute(async page=>{
      const {button,open,close,blue,status}=ui(page)
      await blue()
      await page.evaluate(()=>{
        const api=(window as any).damClient.retrieval
        const query=api.query
        api.query=async(req:any)=>{
          const result=await query(req)
          return {...result,matches:result.matches.filter((match:any)=>match.asset.id!=='fixture-blue'),nextCursor:'later'}
        }
      })
      await open()
      await button('查找当前素材的相似图').click()
      await close()
      await status.getByText(/库内例图/).waitFor()
      await button('查看 Red cover').waitFor()
      await page.evaluate(change=>{
        const {qa,store}=(window as any).__libraryQA
        const row=qa.rows.findIndex((a:any)=>a.id==='fixture-blue')
        if(change==='gone')qa.rows.splice(row,1)
        else qa.rows[row].revision='rev:2'
        const assets=store.getState().assets.flatMap((asset:any)=>asset.id!=='fixture-blue'?[asset]:change==='gone'?[]:[{...asset,revision:'rev:2'}])
        store.setState({assets})
      },change)
      await status.getByRole('alert').filter({hasText:/例图.*(变化|选择|失效)/}).waitFor()
      assert.equal(await page.getByRole('article').count(),0)
      assert.equal(await button('加载更多搜索结果').count(),0)
      assert.equal(await status.getByText('已显示 1/2').count(),0)
      await open()
      await button('清除示例图').click()
      await close()
    },route)
  })
}

await test('with the inspector open, example and close actions remain reachable within the actual canvas width',async()=>{
  await withLibraryRoute(async page=>{
    const {button,open,close,select}=ui(page)
    await button('查看 Blue poster').click()
    await page.locator('.side-inspector').waitFor()
    for(const width of [800,900,1160]){
      await page.setViewportSize({width,height:720})
      await open()
      const panel=page.getByRole('dialog',{name:'筛选'})
      const bounds=await panel.evaluate(el=>{
        const rect=el.getBoundingClientRect(),main=el.closest('.main-view')!.getBoundingClientRect()
        return {width:rect.width,right:rect.right,limit:main.right,left:rect.left,scroll:el.scrollWidth,inner:el.clientWidth}
      })
      assert.ok(bounds.right<=bounds.limit+1&&bounds.left>=0&&bounds.scroll<=bounds.inner+1,JSON.stringify({width,...bounds}))
      await select.click({trial:true})
      await button('查找当前素材的相似图').click({trial:true})
      await close()
    }
  },route)
})
