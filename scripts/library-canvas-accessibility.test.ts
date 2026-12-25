import assert from 'node:assert/strict'
import {renderedArtwork} from './test-support/rendered-artwork'
import {withLibraryRoute} from './test-support/library-route'

const assets=Array.from({length:16},(_,index)=>({
  id:'version-'+String(index).padStart(2,'0'),title:'Tidal.png',file_name:'Tidal.png',
  thumbnail_path:'/media/active/poster-'+index+'.svg',file_type:'png',width:index?640:0,height:index?400:0,
  ai_caption_is_user_edited:1,ai_caption:['六月版','七月版','八月版'][index]??'合成草案 '+index
}))

await withLibraryRoute(async page=>{
  page.setDefaultTimeout(4500)
  await page.setViewportSize({width:900,height:720})
  const dock=page.locator('.dock-surface')
  const card=page.getByRole('button',{name:'查看 Tidal.png',exact:true})
  await card.first().waitFor()
  const errors:string[]=[]
  const check=(ok:boolean,message:string)=>{if(!ok)errors.push(message)}
  const session=await page.context().newCDPSession(page)
  const geometry=await dock.boundingBox()
  assert.match(await dock.evaluate(el=>getComputedStyle(el).backdropFilter),/blur/)
  for(const [name,value] of [['forced-colors','active'],['prefers-reduced-transparency','reduce'],['prefers-contrast','more']]){
    await session.send('Emulation.setEmulatedMedia',{features:[{name,value}]})
    await page.waitForFunction(()=>!document.getAnimations().some(a=>a.playState==='running'))
    const surfaces=await page.locator('.dock-surface,.floating-history,.floating-add,.layout-slider').evaluateAll(elements=>
      elements.map(el=>({name:el.className,filter:getComputedStyle(el).backdropFilter,bg:getComputedStyle(el).backgroundColor})))
    for(const item of surfaces)check(item.filter==='none' && !item.bg.startsWith('rgba('),name+' '+JSON.stringify(item))
    assert.deepEqual(await dock.boundingBox(),geometry)
    await session.send('Emulation.setEmulatedMedia',{features:[]})
  }
  await session.detach()
  const ids=await card.evaluateAll(elements=>elements.map(el=>el.getAttribute('aria-describedby')))
  check(ids.every(Boolean)&&new Set(ids).size===16,'same-name cards require distinguishable descriptions')
  assert.doesNotMatch(await card.first().evaluate(el=>document.getElementById(el.getAttribute('aria-describedby')!.split(' ')[0])!.textContent!),/0 × 0/)
  const firstThree=await card.evaluateAll(elements=>elements.slice(0,3).map(el=>document.getElementById(el.getAttribute('aria-describedby')!.split(' ').at(-1)!)?.textContent))
  assert.deepEqual(firstThree,['人工描述 · 六月版','人工描述 · 七月版','人工描述 · 八月版'])
  await page.mouse.move(1,1)
  const image=card.first().locator('img')
  const {pixels:before}=await renderedArtwork(image)
  await card.first().focus()
  const {pixels:after}=await renderedArtwork(image)
  const outline=await card.first().evaluate(el=>getComputedStyle(el.parentElement!).outlineStyle)
  check(outline==='solid','missing outer focus indicator')
  check(before.equals(after),'keyboard outline painted over artwork')
  await card.first().press('Enter')
  await page.getByRole('button',{name:'关闭素材详情'}).waitFor()
  await page.waitForFunction(()=>!document.getAnimations().some(a=>a.playState==='running'))
  // Pictures run underneath the floating input, but the last row can always be scrolled clear of it.
  const clearance=await page.evaluate(()=>parseFloat(getComputedStyle(document.querySelector('.lc-gallery-scroll')!).paddingBottom)-document.querySelector('.bottom-dock')!.getBoundingClientRect().height)
  check(clearance>16,'the last row stays under the floating input '+clearance)
  await card.first().focus()
  for(let i=0;i<14;i++){
    await page.keyboard.press('Tab')
    const result=await page.evaluate(()=>{
      const target=document.activeElement
      if(!target?.closest('.lc-gallery-scroll'))return null
      const el=target.matches('input[type=checkbox]')?target.closest('label')!:target
      const r=el.getBoundingClientRect()
      return {id:target.id,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
    })
    if(result)check(result.hit,'covered keyboard target '+result.id)
  }
  assert.deepEqual(errors,[])
},{assets,media:route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#ffc57a"/></svg>'})})
