import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {Page} from 'playwright'
import {renderedArtwork} from './test-support/rendered-artwork'
import {withLibraryRoute} from './test-support/library-route'

const directory = path.resolve('.scratch/library-layout')
await fs.mkdir(directory, {recursive:true})
const out = await fs.mkdtemp(path.join(directory,'layout-'))
console.log('Evidence',out)
const protocol = await fs.readFile('docs/checkpoints/issue-37-20261213/layout-protocol.md')
const hash = (data:Buffer) => createHash('sha256').update(data).digest('hex')
assert.equal(hash(protocol),'edb5dc18bd846c7d674364afe36dda67fdd8e192b01dc8fc2974afb11495188a')
const assets=Array.from({length:36},(_,i)=>({
  id:'poster-'+String(i).padStart(2,'0'),
  title:i<3?'Tidal.png':'Study '+i, file_name:i<3?'Tidal.png':'study-'+i+'.png',
  thumbnail_path:'/media/active/poster-'+i+'.svg',
  file_type:'png',width:640,height:400,
  ai_caption_is_user_edited:1,ai_caption:['六月版','七月版','八月版'][i]??'底纹练习'
}))
const poster=(i:number)=>`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400">
  ${i%5===3?'':'<rect width="640" height="400" fill="'+(i%5===4?'#fd1440':'#003f5d')+'"/>'}
  <path fill="#00dab7" d="M-5 120 Q160 -30 320 140 T660 120 V420H-5Z"/>
  <path fill="#ffcf62" d="M-5 170 Q160 20 320 190 T660 170 V420H-5Z"/>
  <g font-family="sans-serif" fill="#042a3f"><text x="24" y="298" font-size="96" font-weight="bold">TIDAL</text>
  <text x="24" y="362" font-size="28">ISSUE ${String(6+i).padStart(2,'0')}  •  ${assets[i].ai_caption}  /  2026</text></g></svg>`

const styles = `
html[data-search="top"] .lc-workspace .bottom-dock{top:56px;bottom:auto}
html[data-search="top"] .lc-workspace .lc-gallery-scroll{margin-top:var(--search-reserve,175px);margin-bottom:0;padding-bottom:24px}
html[data-search="top"] .lc-workspace .dock-popover{bottom:auto;top:calc(100% + 8px)}
html[data-rail="overlay"] .lc-workspace .lc-side-details{position:absolute;inset:0 0 0 auto}
html[data-finish] .gallery-design .dock-search-row,html[data-finish] .gallery-design .notebook-header{
  background:var(--test-bg)!important;backdrop-filter:var(--test-blur)!important}
html[data-finish] .gallery-design{--test-bg:#f5f5f7;--test-blur:none}
html[data-finish] .gallery-design.dark{--test-bg:#242427}
html:is([data-finish="regular"],[data-finish="clear"]) .gallery-design{
  --test-bg:rgba(245,245,247,.88);--test-blur:blur(18px)}
html:is([data-finish="regular"],[data-finish="clear"]) .gallery-design.dark{--test-bg:rgba(36,36,39,.88)}
html[data-finish="clear"] .gallery-design .notebook-header{
  --test-bg:rgba(120,120,128,.22);--test-blur:blur(8px)}
`
const frames=async(page:Page,count=2)=>page.evaluate(async n=>{
  for(let i=0;i<n;i++)await new Promise(requestAnimationFrame)
},count)
const settle=async(page:Page)=>{
  await frames(page)
  await page.evaluate(async()=>{
    await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished))
  })
  await frames(page)
}
const read=async(page:Page)=>page.evaluate(()=>{
  const gallery=document.querySelector('.lc-gallery-scroll')!.getBoundingClientRect()
  function measure(el:Element) {
    const r=el.getBoundingClientRect(), x=r.x+r.width/2,y=r.y+r.height/2
    return {x:Math.round(x),y:Math.round(y),width:Math.round(r.width),height:Math.round(r.height),
      hit:el.contains(document.elementFromPoint(x,y)),inside:r.top>=gallery.top-1 && r.bottom<=gallery.bottom+1 &&
        r.left>=gallery.left-1 && r.right<=gallery.right+1}
  }
  const cards=Array.from(document.querySelectorAll('button.lc-card-open'),measure)
  const search=measure(document.querySelector('.dock-search input')!)
  const close=document.querySelector('[aria-label="关闭素材详情"]')
  return {search,close:close?measure(close):null,first:cards[0],third:cards[2],
    full:cards.filter(c=>c.inside&&c.hit).length,covered:cards.filter(c=>c.inside&&!c.hit).length,
    typePx:Math.round(Math.min(cards[0].width/640,cards[0].height/400)*28*10)/10,
    focus:document.activeElement?.id || document.activeElement?.getAttribute('aria-label')}
})
type Point={x:number;y:number}
const distance=(a:Point,b:Point)=>Math.round(Math.hypot(a.x-b.x,a.y-b.y))
const p95=(values:number[])=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1]
const series=(values:number[])=>({p95:p95(values),min:Math.min(...values),max:Math.max(...values),n:values.length})
const inputs=async(page:Page)=>{
  const search=page.getByRole('textbox',{name:'搜索素材'})
  const timings=[]
  for(let i=0;i<3;i++){
    await search.fill('七月版')
    const start=performance.now()
    await search.press('Enter')
    await page.waitForFunction(()=>document.querySelectorAll('.lc-card-open').length===1 && document.querySelector('#asset-card-open-poster-01'))
    const target=page.locator('#asset-card-open-poster-01')
    await target.click({trial:true})
    timings.push(Math.round(performance.now()-start))
    await search.clear()
    await search.press('Enter')
    await page.locator('#asset-card-open-poster-02').waitFor()
  }
  return timings
}

async function measureSurfaces(page:Page,records:unknown[],capture:(key:string)=>Promise<void>) {
  await page.setViewportSize({width:1440,height:960})
  for(const theme of ['light','dark']){
    await page.evaluate(value=>localStorage.setItem('app-theme',value),theme)
    await page.reload()
    const first=page.locator('#asset-card-open-poster-00')
    await first.waitFor()
    await first.locator('img').evaluate((node:HTMLImageElement)=>node.decode())
    await page.addStyleTag({content:styles})
    await settle(page)
    assert.equal(await page.locator('.lc-workspace.dark').count(),Number(theme==='dark'))
    // A moving backing surface exercises compositing. It does not represent file decoding.
    await page.evaluate(async()=>{
      const canvas=document.createElement('canvas')
      canvas.width=640;canvas.height=240
      const context=canvas.getContext('2d')!
      const draw=(time:number)=>{
        context.fillStyle='#fd6014'
        context.fillRect(0,0,640,240)
        context.fillStyle='#16329b'
        context.fillRect((time/4)%860-220,0,220,240)
        requestAnimationFrame(draw)
      }
      draw(0)
      const video=document.createElement('video')
      video.id='moving-backing'
      video.muted=true
      video.srcObject=canvas.captureStream(30)
      video.style.cssText='position:absolute;inset:auto 50px 0 auto;width:340px;pointer-events:none;z-index:0'
      document.querySelector('.lc-center')!.append(video)
      await video.play()
    })
    for(const finish of ['solid','regular','clear']){
      await page.mouse.move(2,2)
      await page.getByRole('textbox',{name:'搜索素材'}).focus()
      await page.evaluate(value=>document.documentElement.dataset.finish=value,finish)
      await settle(page)
      const geometry=await read(page)
      const {box,pixels}=await renderedArtwork(first.locator('img'))
      const transparent=await renderedArtwork(page.locator('#asset-card-open-poster-03 img'))
      await fs.writeFile(path.join(out,theme+'-'+finish+'-card.png'),box)
      await fs.writeFile(path.join(out,theme+'-'+finish+'-art.png'),pixels)
      await fs.writeFile(path.join(out,theme+'-'+finish+'-transparent.png'),transparent.pixels)
      await page.locator('.lc-gallery-scroll').evaluate(el=>el.scrollTop=0)
      const samples=await inputs(page)
      await settle(page)
      await capture(theme+'-'+finish)
      const frameRuns=[]
      for(let pass=0;pass<3;pass++){
        const intervals=await page.evaluate(async()=>{
          const scroller=document.querySelector<HTMLElement>('.lc-gallery-scroll')!
          const stamps:number[]=[]
          for(let i=0;i<=40;i++){
            scroller.scrollTop=Math.min(i,40-i)*22
            stamps.push(await new Promise<number>(r=>requestAnimationFrame(r)))
          }
          return stamps.slice(1).map((v,i)=>Math.round((v-stamps[i])*10)/10)
        })
        frameRuns.push(series(intervals))
      }
      await first.press('Space')
      await page.getByRole('button',{name:'图片笔记'}).click()
      const focus=page.getByRole('dialog',{name:'图片笔记'})
      await focus.waitFor()
      await settle(page)
      const tools=await focus.locator('.notebook-header').evaluate(el=>{
        const s=getComputedStyle(el)
        return {background:s.backgroundColor,filter:s.backdropFilter,height:el.getBoundingClientRect().height}
      })
      await capture(theme+'-tools-'+finish)
      await page.keyboard.press('Escape')
      await focus.waitFor({state:'detached'})
      await settle(page)
      const video=await page.locator('#moving-backing').evaluate((el:HTMLVideoElement)=>({time:el.currentTime,paused:el.paused,width:el.videoWidth}))
      assert.ok(!video.paused && video.time>0 && video.width===640)
      records.push({theme,finish,geometry,box:hash(box),art:hash(pixels),transparent:hash(transparent.pixels),samples,tools,frameRuns,video})
    }
    await page.evaluate(()=>delete document.documentElement.dataset.finish)
    const emulation=await page.context().newCDPSession(page)
    for(const [name,value] of [['prefers-contrast','more'],['prefers-reduced-motion','reduce'],['forced-colors','active'],['prefers-reduced-transparency','reduce']]){
      await emulation.send('Emulation.setEmulatedMedia',{features:[{name,value}]})
      await settle(page)
      const result=await page.evaluate(({name,value})=>{
        const dock=document.querySelector('.dock-search-row')!
        const s=getComputedStyle(dock)
        return {matched:matchMedia('('+name+':'+value+')').matches,filter:s.backdropFilter,background:s.backgroundColor,
          duration:s.transitionDuration,buttonsBelow24:[...document.querySelectorAll<HTMLElement>('.bottom-dock button,.floating-navigation button,.lc-workspace .side-rail button')].filter(el=>{
            const r=el.getBoundingClientRect()
            return r.width&&r.height&&(r.width<24||r.height<24)
          }).map(el=>el.ariaLabel||el.textContent)}
      },{name,value})
      await capture(theme+'-'+name)
      records.push({theme,preference:name,...result,geometry:await read(page)})
      await emulation.send('Emulation.setEmulatedMedia',{features:[]})
    }
    await emulation.detach()
  }
}

const experiment=async(page:Page)=>{
  page.setDefaultTimeout(5500)
  const records:unknown[]=[]
  const capture=async(key:string)=>{
    await page.screenshot({path:path.join(out,key+'.png')})
    await fs.writeFile(path.join(out,key+'.aria.txt'),await page.locator('body').ariaSnapshot())
  }
  const first=page.locator('#asset-card-open-poster-00')
  const close=page.getByRole('button',{name:'关闭素材详情',exact:true})
  await first.waitFor()
  await first.locator('img').evaluate((el:HTMLImageElement)=>el.decode())
  await page.addStyleTag({content:styles})
  for(const [width,height] of [[1440,960],[900,720]]){
    await page.setViewportSize({width,height})
    const size=page.getByRole('slider',{name:'缩略图大小'})
    await size.press('Home')
    for(let i=0;i<18;i++)await size.press('ArrowRight')
    for(const placement of ['bottom','top']){
      await page.evaluate(where=>document.documentElement.dataset.search=where,placement)
      await settle(page)
      const r=await read(page)
      const samples=await inputs(page)
      await settle(page)
      await capture(width+'-'+placement)
      records.push({width,placement,travel:distance(r.first,r.search),geometry:r,submit:series(samples),samples})
    }
    await page.evaluate(()=>delete document.documentElement.dataset.search)
    for(const rail of ['fixed','overlay']){
      await page.evaluate(value=>document.documentElement.dataset.rail=value,rail)
      await settle(page)
      const initial=await read(page)
      await first.press('Enter')
      await close.waitFor()
      await settle(page)
      const inspect=await read(page)
      await capture(width+'-'+rail)
      await close.focus()
      await page.keyboard.press('Escape')
      await close.waitFor({state:'detached'})
      await settle(page)
      const back=await read(page)
      records.push({width,rail,geometry:inspect,travel:initial.first.hit&&inspect.close?.hit&&back.third.hit
        ?distance(initial.first,inspect.close)+distance(inspect.close,back.third):null,
        focusRestored:back.focus===await first.getAttribute('id'),displacement:distance(initial.first,back.first)})
    }
    await page.evaluate(()=>delete document.documentElement.dataset.rail)
    for(const density of [330,220]){
      if(density===220)for(let i=0;i<11;i++)await size.press('ArrowLeft')
      await settle(page)
      assert.equal(await size.inputValue(),String(density))
      records.push({width,density,geometry:await read(page)})
      await capture(width+'-grid-'+density)
    }
  }
  await measureSurfaces(page,records,capture)
  await fs.writeFile(path.join(out,'report.json'),JSON.stringify({protocol:hash(protocol),records},null,2))
  for(const theme of ['light','dark']){
    const variants=records.filter((r):r is {theme:string;art:string;transparent:string;box:string;geometry:unknown}=>Boolean(r&&typeof r==='object'&&'theme'in r&&r.theme===theme&&'art'in r))
    assert.equal(variants.length,3)
    assert.equal(new Set(variants.map(r=>JSON.stringify(r.geometry))).size,1,'Material moved controls')
    for(const key of ['box','art','transparent'] as const){
      assert.equal(new Set(variants.map(r=>r[key])).size,1,'Material changed '+key+' in '+theme)
    }
  }
}

await withLibraryRoute(experiment,{assets,media:async route=>{
  const index=Number(new URL(route.request().url()).pathname.match(/poster-(\d+)\.svg$/)![1])
  await route.fulfill({contentType:'image/svg+xml',body:poster(index)})
}})
