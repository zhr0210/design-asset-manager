import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import sharp from 'sharp'

const example=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path d="M0 0L0 16L16 16Z"/></svg>')
const fixture=await sharp(example).png().toBuffer()
const digest=createHash('sha256').update(example).digest('hex')
const contents=`
  import React from 'react'
  import {createRoot} from 'react-dom/client'
  import ImageToolsPanel from './src/renderer/components/asset/ImageToolsPanel'
  const scope={libraryIdentity:'one',generation:'g',assetId:'a'}
  const data=new Uint8Array(${JSON.stringify([...fixture])})
  const svg=new Uint8Array(${JSON.stringify([...example])})
  const log=window.fixture={revision:'r1',reviews:[],exports:[],cancelled:[],added:[],mode:'download'}
  window.damClient={vectors:{
    stored:async input=>({ok:true,value:{fileName:'Poster.svg',bytes:svg.length,
      info:{kind:'vector-trace',sourceTitle:'Poster A',sourceRevision:'rev:12',sourceAssetId:'source-1',
        source:'preview',sourceHash:'b'.repeat(64),digest:'${digest}',options:{colors:6,detail:'smooth',denoise:true}}}}),
    exportStored:async input=>{
      log.stored=input
      return {ok:true,value:{kind:'download',fileName:'Poster.svg',bytes:log.mode==='wrong'?new Uint8Array([99]):svg}}
    },
    save:async input=>{
      log.added.push(input)
      if (log.mode==='lost-save') throw Error('LOST')
      return {ok:true,value:{outcome:'saved',assetId:'trace-new'}}
    },
    status:async input=>{
      log.checked=input
      return {ok:true,value:{outcome:'saved',assetId:'trace-new'}}
    },
    prepare:async request=>{
      log.reviews.push(request)
      if(log.mode==='wait') await new Promise(resolve=>log.release=resolve)
      if(log.mode==='error')return {ok:false,error:'图形过于复杂，请减少颜色。'}
      return {ok:true,value:{receipt:request.requestId+'-receipt',schemaVersion:18,before:data,after:log.mode==='broken'?new Uint8Array([1]):data,
        source:request.source,sourceWidth:16,sourceHeight:16,width:16,height:16,paths:1,nodes:3,bytes:svg.length,
        fileName:'Poster.svg',expiresAt:new Date(Date.now()+300000).toISOString(),digest:'${digest}'}}
    },
    cancel:async id=>{log.cancelled.push(id);return {ok:true}},
    export:async receipt=>{
      log.exports.push(receipt)
      if(log.mode==='disconnect')throw Error('NO_RECEIPT')
      if(log.mode==='saved')return {ok:true,value:{kind:'saved',fileName:'Poster.svg'}}
      if(log.mode==='cancelled')return {ok:true,value:{kind:'cancelled'}}
      return {ok:true,value:{kind:'download',bytes:log.mode==='wrong'?new Uint8Array([1]):svg,fileName:'Poster.svg'}}
    }
  }}
  const root=createRoot(document.querySelector('#app'))
  log.render=()=>root.render(<div className="gallery-design"><ImageToolsPanel scope={scope} revision={log.revision} fileType={log.type??"png"}/></div>)
  log.render()
`
const bundle=await build({stdin:{contents,resolveDir:process.cwd(),loader:'jsx'},outdir:'vector-ui',platform:'browser',format:'iife',bundle:true,write:false})
const browser=await chromium.launch({headless:true})
try {
  const page=await browser.newPage({viewport:{width:1050,height:750}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{errors.push('Unexpected network');return route.abort()})
  await page.route('http://localhost/',r=>r.fulfill({contentType:'text/html',body:'<div id="app"></div>'}))
  await page.goto('http://localhost/')
  for(const file of bundle.outputFiles) {
    if(file.path.endsWith('.css'))await page.addStyleTag({content:file.text})
    else await page.addScriptTag({content:file.text})
  }
  await page.addStyleTag({content:'.grid{display:grid}'})
  page.setDefaultTimeout(3000)
  const mode=value=>page.evaluate(value=>window.fixture.mode=value,value)
  const open=page.getByRole('button',{name:'SVG 描摹',exact:true})
  const dialog=page.getByRole('dialog',{name:'SVG 描摹'})
  const button=name=>dialog.getByRole('button',{name,exact:true})
  const run=button('生成描摹预览'),output=button('导出 SVG 文件')
  await open.click()
  await dialog.waitFor()
  assert.match(await dialog.innerText(),/照片.*渐变.*纹理.*小字/)
  const source=dialog.getByRole('combobox',{name:'描摹来源'})
  assert.equal(await source.inputValue(),'original')
  await source.selectOption('preview')
  await dialog.getByRole('combobox',{name:'颜色上限'}).selectOption('4')
  await dialog.getByRole('combobox',{name:'简化程度'}).selectOption('smooth')
  await dialog.getByRole('checkbox',{name:/去噪/}).check()
  await run.click()
  await dialog.getByRole('img',{name:'描摹结果'}).waitFor()
  const views=dialog.getByRole('group',{name:/对照区/})
  assert.ok(await views.evaluateAll(items=>items.length===2&&items.every(el=>el.scrollHeight===el.clientHeight&&el.scrollWidth===el.clientWidth)))
  await button('放大对照').click()
  await views.first().evaluate(el=>el.scrollTo(84,92))
  await page.waitForFunction(()=>document.querySelectorAll('.vector-viewport')[1].scrollTop===92)
  assert.equal(await views.last().evaluate(el=>el.scrollLeft),84)
  assert.equal(await dialog.getByRole('img').count(),2)
  assert.equal(await dialog.locator('object,embed,iframe,svg path[id^="shape-"]').count(),0)
  const request=await page.evaluate(()=>window.fixture.reviews[0])
  assert.deepEqual(request.options,{colors:4,detail:'smooth',denoise:true})
  assert.equal(request.source,'preview')
  assert.equal(request.sourceRevision,'r1')
  assert.equal(await page.evaluate(()=>window.fixture.exports.length),0)
  await mode('wrong')
  await output.click()
  await dialog.getByRole('alert').filter({hasText:/摘要|不一致/}).waitFor()
  await mode('download')
  const download=page.waitForEvent('download')
  await output.click()
  const file=await download
  assert.equal(file.suggestedFilename(),'Poster.svg')
  assert.deepEqual(await readFile(await file.path()),example)
  await dialog.getByText(/请求下载/).waitFor()
  await source.selectOption('original')
  assert.equal(await output.count(),0)
  assert.ok((await page.evaluate(()=>window.fixture.cancelled)).includes(request.requestId))
  await mode('error')
  await run.click()
  await dialog.getByRole('alert').filter({hasText:/过于复杂/}).waitFor()
  await mode('wait')
  await run.click()
  await button('取消描摹').click()
  await page.evaluate(()=>window.fixture.release())
  assert.equal(await output.count(),0)
  await mode('broken')
  await run.click()
  await dialog.getByRole('alert').filter({hasText:/预览|解码/}).waitFor()
  assert.ok(!await output.count() || await output.isDisabled())
  await mode('cancelled')
  await run.click()
  await output.click()
  await dialog.getByText(/已取消导出/).waitFor()
  await mode('saved')
  await output.click()
  await dialog.getByText(/已导出.*Poster/).waitFor()
  await mode('disconnect')
  await output.click()
  await dialog.getByRole('alert').filter({hasText:/未确认/}).waitFor()
  assert.ok(await output.isDisabled())
  assert.ok(await source.isDisabled(),'Changing inputs must not dismiss an unresolved write')
  await button('已核对文件，允许再次导出').click()
  assert.ok(await output.isEnabled())
  assert.equal(await page.evaluate(()=>window.fixture.added.length),0)
  await button('另存 SVG 入库').click()
  const upgrade=dialog.getByRole('checkbox',{name:/升级.*v19/})
  const save=button('确认另存入库')
  assert.equal(await upgrade.isChecked(),false)
  assert.ok(await save.isDisabled())
  const confirmationFits=()=>save.evaluate(el=>{
    const rect=el.getBoundingClientRect()
    const dialog=el.closest('dialog').getBoundingClientRect()
    const consent=el.closest('dialog').querySelector('.vector-confirm').getBoundingClientRect()
    return rect.bottom<=dialog.bottom && consent.top>=dialog.top
  })
  assert.ok(await confirmationFits(),'Consent and the final action must be visible together without manual scrolling')
  await button('取消入库').click()
  assert.ok(await output.isEnabled())
  assert.equal(await page.evaluate(()=>window.fixture.added.length),0)
  await button('另存 SVG 入库').click()
  await upgrade.check()
  await mode('lost-save')
  await save.click()
  await dialog.getByRole('alert').filter({hasText:/未确认/}).waitFor()
  assert.ok(await source.isDisabled())
  assert.ok(!await save.count() || await save.isDisabled())
  await button('核对入库结果').click()
  await dialog.getByText(/已另存入库/).waitFor()
  const log=await page.evaluate(()=>window.fixture)
  assert.equal(log.added.length,1)
  assert.equal(log.checked.receipt,log.added[0].receipt)
  assert.equal(log.added[0].allowUpgrade,true)
  assert.equal(log.added[0].document,undefined)
  assert.equal(log.added[0].bytes,undefined)
  assert.ok(await output.isEnabled())
  await page.setViewportSize({width:360,height:650})
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'detached'})
  assert.equal(await open.evaluate(el=>el===document.activeElement),true)
  await open.click()
  await mode('wait')
  await run.click()
  await page.evaluate(()=>{window.fixture.revision='r2';window.fixture.render()})
  await dialog.waitFor({state:'detached'})
  await page.evaluate(()=>window.fixture.release())
  assert.equal(await page.getByRole('img').count(),0)
  await mode('wrong')
  await page.evaluate(()=>{window.fixture.type='svg';window.fixture.revision='stored';window.fixture.render()})
  const info=page.getByRole('region',{name:'SVG 描摹来源'})
  const copy=info.getByRole('button',{name:'导出库内 SVG'})
  await copy.waitFor()
  assert.equal(await open.count(),0)
  assert.match(await info.innerText(),/Poster A/)
  assert.match(await info.innerText(),/受控预览.*6 色.*精简节点.*去噪/)
  await info.getByText('核对来源版本与摘要').click()
  assert.match(await info.innerText(),/rev:12/)
  assert.match(await info.innerText(),/source-1/)
  await copy.click()
  await info.getByRole('alert').filter({hasText:/摘要/}).waitFor()
  await mode('download')
  const next=page.waitForEvent('download')
  await copy.click()
  assert.deepEqual(await readFile(await (await next).path()),example)
  assert.ok(await info.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  const saved=await page.evaluate(()=>window.fixture.stored)
  assert.equal(saved.revision,'stored')
  assert.equal(saved.digest,digest)
  assert.deepEqual(errors,[])
  console.log('PASS local trace review, immutable options, zoom, download check, cancellation, close, stale replies and unknown outcomes')
} finally {await browser.close()}
