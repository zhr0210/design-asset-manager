import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Page} from 'playwright'
import {withLibraryRoute} from './test-support/library-route'

const route={withSettings:true,withSmartFilters:true}
const controls=(page:Page)=>{
  page.setDefaultTimeout(4200)
  const link=(name:string)=>page.getByRole('link',{name,exact:true})
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const field=(name:string)=>page.getByRole('textbox',{name,exact:true})
  const settings=async()=>{
    await link('打开设置').click()
    await link('返回素材工作区').waitFor()
  }
  const back=async()=>{
    await link('返回素材工作区').click()
    await field('搜索素材').waitFor()
  }
  return {button,field,link,settings,back}
}
await test('return from settings keeps smart filter identity, page depth, inspection, focus and checked members',async()=>{
  const assets=Array.from({length:40},(_,i)=>({id:'asset-'+i,title:'海报 '+i,file_name:i+'.png',thumbnail_path:'/media/active/'+i,width:330,height:330,ai_caption:''}))
  await withLibraryRoute(async page=>{
    const {button,settings,back,field}=controls(page)
    await field('搜索素材').waitFor()
    await page.evaluate(()=>{
      const {smart}=(window as any).__libraryQA
      smart.pageSize=10
      smart.worded=true
      smart.lose=false
    })
    await field('搜索素材').fill('海报')
    await field('搜索素材').press('Enter')
    await page.waitForFunction(()=>document.querySelectorAll('article').length===10)
    await button('筛选').click(); await button('已保存的搜索').click()
    await button('保存当前搜索').click()
    await field('筛选名称').fill('整组海报')
    await button('保存智能筛选').click()
    await button('打开筛选 整组海报').click()
    await button('退出智能筛选').waitFor()
    const target=button('查看 海报 27')
    await button('查看 海报 9').waitFor()
    await page.locator('.lc-gallery-scroll').evaluate(el=>{
      if(el.scrollHeight===el.clientHeight)el.dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true}))
      else el.scrollTop=el.scrollHeight
    })
    await button('查看 海报 18').waitFor()
    await page.locator('.lc-gallery-scroll').evaluate(el=>{
      if(el.scrollHeight===el.clientHeight)el.dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true}))
      else el.scrollTop=el.scrollHeight
    })
    await target.waitFor()
    const check=page.getByRole('checkbox',{name:'选择 海报 27',exact:true})
    await check.check()
    await target.press('Enter')
    await page.getByRole('region',{name:'素材详细分析'}).waitFor()
    const settle=()=>target.evaluate(async e=>{
      await new Promise(requestAnimationFrame)
      const animations=e.closest('.lc-gallery-scroll')!.getAnimations({subtree:true})
      await Promise.allSettled(animations.filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished))
    })
    await settle()
    await target.evaluate(e=>e.scrollIntoView({block:'center'}))
    const position=()=>target.evaluate(el=>el.getBoundingClientRect().top-el.closest('.lc-gallery-scroll')!.getBoundingClientRect().top)
    const top=await position()
    assert.ok(await target.evaluate(e=>e.closest('.lc-gallery-scroll')!.scrollTop)>0)
    const depth=await page.getByRole('article').count()
    assert.ok(depth>=30)
    await settings()
    const previous=await page.evaluate(()=>(window as any).__libraryQA.qa.searches.length)
    await back()
    await button('退出智能筛选').waitFor()
    await target.waitFor()
    await page.waitForFunction(()=>document.activeElement?.id==='asset-card-open-asset-27')
    assert.ok(await check.isChecked())
    assert.equal(await field('搜索素材').inputValue(),'海报')
    await settle()
    const offset=await position()
    const bookmark=await page.evaluate(()=>{
      const {view,readCanvasSession}=(window as any).__libraryQA
      const session=readCanvasSession(view.getState().scope)
      return session.history[session.cursor].bookmark
    })
    assert.ok(Math.abs(offset-top)<4,'offsets '+JSON.stringify({top,offset,recorded:bookmark.offset,scroll:bookmark.scrollTop}))
    assert.equal(await page.getByRole('article').count(),depth)
    const after=await page.evaluate(n=>(window as any).__libraryQA.qa.searches.slice(n),previous)
    assert.ok(after.length>=3&&after.every((r:any)=>r.smartFilter?.revision===1&&r.query==='海报'))
  },{...route,assets,media:async request=>request.fulfill({
    contentType:'image/svg+xml',body:'<svg width="330" height="330" xmlns="http://www.w3.org/2000/svg"><rect width="330" height="330" fill="#224"/></svg>'
  })})
})
await test('external images expire on exit and cannot silently become an all-library query',async()=>{
  await withLibraryRoute(async page=>{
    const {button,settings,back}=controls(page)
    await button('筛选').click()
    await button('选择一张图找相似').click()
    await page.getByText(/external-ref\.png/).waitFor()
    await button('收起筛选').click()
    await page.waitForFunction(()=>(window as any).__libraryQA.qa.searches.at(-1)?.mode==='image')
    await settings()
    const held=await page.evaluate(()=>{
      const {smart,view,readCanvasSession,qa}=(window as any).__libraryQA
      return {stored:JSON.stringify(readCanvasSession(view.getState().scope)),released:smart.releasedGrants.length,count:qa.searches.length}
    })
    assert.equal(held.released,1)
    assert.doesNotMatch(held.stored,/query-file:|external-ref\.png/)
    await back()
    await page.getByRole('alert').filter({hasText:/外部.*重新选择/}).waitFor()
    assert.equal(await page.getByRole('article').count(),0)
    assert.equal(await page.evaluate(()=>(window as any).__libraryQA.qa.searches.length),held.count)
    await button('筛选').click()
    await button('清除示例图').click()
    await button('收起筛选').click()
    await button('查看 Blue poster').waitFor()
  },route)
})
await test('management opens on an active library and unfinished path changes get an explicit decision',async()=>{
  await withLibraryRoute(async page=>{
    const {button,field,settings,link}=controls(page)
    await page.setViewportSize({width:900,height:680})
    await settings()
    await button('资料库').click()
    const path=field('素材存储路径偏好')
    assert.equal(await path.inputValue(),'Fixture/Initial')
    await path.fill('Fixture/Edited')
    await button('快捷键').click()
    await button('资料库').click()
    await link('打开与管理资料库').click()
    const review=page.getByRole('dialog',{name:/未保存.*偏好/})
    await review.waitFor()
    await page.keyboard.press('Escape')
    await review.waitFor({state:'hidden'})
    assert.equal(await path.inputValue(),'Fixture/Edited')
    await link('打开与管理资料库').click()
    await button('暂存输入并返回').click()
    await page.getByRole('dialog',{name:'资料库管理'}).waitFor()
    assert.ok(await button('关闭资料库管理').evaluate(e=>document.activeElement===e))
    await page.keyboard.press('Escape')
    await page.getByRole('dialog',{name:'资料库管理'}).waitFor({state:'hidden'})
    await settings()
    await button('资料库').click()
    assert.equal(await path.inputValue(),'Fixture/Edited')
    assert.ok(await button('保存偏好').isEnabled())
    await button('取消修改').click()
    assert.equal(await path.inputValue(),'Fixture/Initial')
    assert.ok(await button('保存偏好').isDisabled())
    await link('打开与管理资料库').click()
    await page.getByRole('dialog',{name:'资料库管理'}).waitFor()
  },route)
})

await test('return to trash requests a fresh list before displaying empty state',async()=>{
  await withLibraryRoute(async page=>{
    const {button,settings,back}=controls(page)
    await button('回收站').click()
    const item=page.locator('[data-trash-asset-id]')
    await item.waitFor()
    const first=await item.getAttribute('data-trash-asset-id')
    await settings()
    await back()
    await item.waitFor()
    assert.notEqual(await item.getAttribute('data-trash-asset-id'),first)
    assert.equal(await button('恢复素材').count(),1)
  },{...route,media:async request=>request.fulfill({
    contentType:'image/svg+xml',body:'<svg width="100" height="150" xmlns="http://www.w3.org/2000/svg"/>'
  })})
})
await test('narrow, dark and forced-color settings retain keyboard navigation and readable actions',async()=>{
  await withLibraryRoute(async page=>{
    const {button,settings,link,field}=controls(page)
    const fits=async(loc:ReturnType<typeof button>)=>{
      await loc.scrollIntoViewIfNeeded()
      await loc.evaluate(e=>e.scrollIntoView({block:'center'}))
      const box=await loc.boundingBox()
      const hit=await loc.evaluate(e=>{
        const r=e.getBoundingClientRect()
        const front=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
        return e.contains(front)?'':front?.closest('nav,footer')?.className||front?.tagName||'offscreen'
      })
      assert.equal(hit,'','covered '+(await loc.getAttribute('aria-label')||await loc.innerText()))
      assert.ok(box && box.x>=-1 && box.x+box.width<=page.viewportSize()!.width+1 && box.height>=24 && box.width>=24,
        'button or field must fit the viewport '+JSON.stringify([await loc.getAttribute('aria-label'),await loc.innerText(),box]))
    }
    await settings()
    for(const label of ['外观与操作','资料库','AI 与模型','标签管理','仪表盘','找回旧素材','快捷键','高级维护','帮助与关于']){
      await fits(button(label))
    }
    await page.setViewportSize({width:560,height:700})
    await button('深色外观').click()
    await page.locator('html.dark').waitFor()
    await button('外观与操作').focus()
    await page.keyboard.press('ArrowDown')
    await field('素材存储路径偏好').waitFor()
    assert.ok(await button('资料库').evaluate(e=>document.activeElement===e))
    await field('素材存储路径偏好').fill('Fixture/'+'x'.repeat(400))
    for(const forcedColors of ['none','active'] as const){
      await page.emulateMedia({forcedColors,reducedMotion:'reduce'})
      for(const control of [field('素材存储路径偏好'),button('浏览文件夹'),button('取消修改'),button('保存偏好'),link('返回素材工作区')])await fits(control)
      await link('返回素材工作区').press('Enter')
      const dialog=page.getByRole('dialog',{name:/未保存.*偏好/})
      await dialog.waitFor()
      await page.keyboard.press('Tab')
      assert.ok(await button('继续编辑').evaluate(e=>document.activeElement===e))
      for(const label of ['继续编辑','暂存输入并返回','放弃修改并返回'])await fits(button(label))
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      assert.ok(await link('返回素材工作区').evaluate(e=>document.activeElement===e))
    }
    await button('取消修改').press('Enter')
    assert.equal(await field('素材存储路径偏好').inputValue(),'Fixture/Initial')
  },route)
})

await test('a late result after settings cannot take Enter away from the focused mode button',()=>withLibraryRoute(async page=>{
  const {button,settings,back}=controls(page)
  await button('查看 Blue poster').waitFor()
  await settings()
  await page.evaluate(()=>{
    const w=window as any
    const search=w.damClient.searchAssetsPage
    w.damClient.searchAssetsPage=async (input:any)=>{
      if(input.retainSnapshot!==false) await new Promise(resolve=>{w.releasePage=resolve})
      return search(input)
    }
  })
  await back()
  await page.waitForFunction(()=>Boolean((window as any).releasePage))
  await button('全部').focus()
  await page.keyboard.press('Tab')
  const folder=button('文件夹')
  assert.ok(await folder.evaluate(el=>el===document.activeElement))
  await page.evaluate(()=>(window as any).releasePage())
  await button('查看 Blue poster').waitFor()
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'文件夹')
  await page.keyboard.press('Enter')
  await page.getByRole('button',{name:'文件夹',exact:true,pressed:true}).waitFor()
},route))

await test('settings describe the visible mode rail and distinguish checking from previewing',()=>withLibraryRoute(async page=>{
  const {button,settings,back}=controls(page)
  await settings()
  const appearance=page.locator('section:visible').filter({has:page.getByRole('heading',{name:'外观与操作'})}).last()
  assert.match(await appearance.innerText(),/跟随系统.*浅色.*深色/s)
  await button('快捷键').click()
  const hints=await page.locator('.ui-row:visible').allInnerTexts()
  assert.ok(hints.some(row=>/切换左侧栏目.*Tab.*回车/s.test(row)))
  assert.ok(hints.some(row=>/勾选.*空格/s.test(row)))
  assert.ok(hints.some(row=>/打开素材详情.*回车.*空格/s.test(row)))
  await back()
  const rail=page.getByRole('navigation',{name:'工作区导航'})
  const destination=(name:string)=>rail.getByRole('button',{name,exact:true})
  await destination('全部').focus()
  for(const name of ['文件夹','回收站']){
    await page.keyboard.press('Tab')
    assert.ok(await destination(name).evaluate(e=>e===document.activeElement))
    await page.keyboard.press('Enter')
    await rail.locator('button[aria-pressed=true]').and(destination(name)).waitFor()
  }
  await destination('全部').press('Enter')
  const check=page.getByRole('checkbox',{name:'选择 Blue poster'})
  await check.press('Space')
  assert.ok(await check.isChecked())
  await button('查看 Blue poster').press('Space')
  await button('关闭素材详情').waitFor()
  assert.ok(!hints.some(row=>/专注|工作模式/.test(row)))
},route))

await test('return from settings keeps the single card open on its own pending description',async()=>withLibraryRoute(async page=>{
  const {button,settings,back}=controls(page)
  await page.locator('.asset-open').first().click()
  await button('打开单素材卡片').click()
  const card=page.getByRole('region',{name:'单素材卡片',exact:true})
  await button('编辑描述').click()
  const description=card.getByRole('textbox',{name:'素材描述',exact:true})
  await description.fill('pending single card edit')
  await settings()
  await back()
  await page.locator('.asset-open').first().waitFor()
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.equal(await description.inputValue(),'pending single card edit')
  await card.getByRole('button',{name:'取消',exact:true}).click()
  await button('关闭卡片').click()
  await button('打开单素材卡片').waitFor()
},route))
