import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {build} from 'esbuild'
import sharp from 'sharp'
import {chromium} from 'playwright'

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'work-image-review-')))
const blank=(await sharp({create:{width:400,height:240,channels:4,background:'#7a7c97'}}).png().toBuffer()).toString('base64')
const browser=await chromium.launch()
try{
  await build({bundle:true,outfile:path.join(root,'form.js'),platform:'browser',logLevel:'silent',stdin:{loader:'jsx',resolveDir:process.cwd(),contents:`
    import React,{useState} from 'react'
    import './src/renderer/components/gallery/gallery.css'
    import {createRoot} from 'react-dom/client'
    import {WorkFileHandoffPanel} from './src/renderer/components/library/canvas/WorkFileHandoffPanel'
    const reviews=[],sends=[],history=[]
    const sourcePng='${blank}'
    const image={format:'png',width:400,height:240,metadataPolicy:'stripped',retainedMetadata:[],hasAlpha:true}
    const positions={evidenceId:'evidence:1',revision:6,blocks:[{text:'private label',rect:{x:.1,y:.2,width:.4,height:.1}}]}
    const actions={
      downloadOnly:true,
      reviewImage:async input=>{
        reviews.push(input)
        if(window.fail)return {success:false,error:'文字位置已变化，请重新核对。'}
        if(window.delay)await new Promise(resolve=>window.finish=resolve)
        return {success:true,value:{digest:'d'.repeat(64),sha256:'e'.repeat(64),sourceSha256:'a'.repeat(64),
          sourceWidth:400,sourceHeight:240,sourcePng,outputPng:window.corrupt?'AA':sourcePng,image,
          ...(input.frameId?{frameTicks:12000000}:window.noOcr?{}:{positions})}}
      },
      handoff:async input=>{
        sends.push(input)
        const value={id:'handoff:'+sends.length,fileName:'processed-'+sends.length+'.png',bytes:100,
          sha256:window.mismatch?'f'.repeat(64):'e'.repeat(64),image,kind:'processed-image',status:'prepared',message:'已保存独立副本'}
        if(window.lost){history.push(value);throw Error('Reply missing')}
        return {success:true,value}
      },
      cancel:async()=>({success:true,value:{message:'取消完成'}}),
      list:async()=>({success:true,value:[...history]})
    }
    function Form(){
      const [state,setState]=useState({asset:'a',revision:'r1'})
      const scope={libraryIdentity:'lib:1',generation:'g1',setId:'set:1',assetId:state.asset}
      window.fixture={reviews,sends,change:value=>setState(s=>({...s,...value}))}
      const panel=<WorkFileHandoffPanel scope={scope} sourceRevision={state.revision} frameId={state.frame} video={state.video} actions={actions}/>
      return state.dialog?<main className="gallery-design"><dialog open className="work-media-dialog">{panel}</dialog></main>:panel
    }
    createRoot(document.getElementById('app')).render(<Form/>)
  `}})
  const fixture=path.join(root,'view.html')
  await fs.writeFile(fixture,'<meta charset="utf-8"><link rel="stylesheet" href="form.css"><main id="app"></main><script src="form.js"></script>')
  async function check(run){
    const page=await browser.newPage({viewport:{width:360,height:650}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(2400)
    try{
      await page.goto(pathToFileURL(fixture).href)
      const role=(type,name)=>page.getByRole(type,{name,exact:true})
      const button=name=>role('button',name)
      const change=value=>page.evaluate(v=>window.fixture.change(v),value)
      const kind=role('combobox','交付内容')
      const prepare=button('准备交付副本')
      const select=()=>kind.selectOption('processed-image')
      const preview=async()=>{
        await button('预览处理结果').click()
        await role('img','处理结果预览').waitFor()
      }
      const sent=()=>page.evaluate(()=>window.fixture.sends)
      await kind.waitFor()
      await run({page,role,button,change,kind,prepare,select,preview,sent})
      assert.deepEqual(errors,[])
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    }finally{await page.close()}
  }

  await test('source masks and final preview bind only the exact confirmed plan',()=>check(async({page,role,button,prepare,select,preview,sent})=>{
    await select()
    assert.equal(await prepare.isDisabled(),true)
    await preview()
    assert.deepEqual(await sent(),[])
    await role('checkbox','删除图像元数据').uncheck()
    assert.equal(await prepare.isDisabled(),true)
    await button('遮挡文字区域 1').focus()
    await page.keyboard.press('Space')
    assert.equal(await role('checkbox','删除图像元数据').isChecked(),true)
    assert.equal(await role('checkbox','删除图像元数据').isDisabled(),true)
    await button('向右旋转 90°').click()
    await role('checkbox','水平镜像').check()
    await role('checkbox','裁剪画面').check()
    await role('spinbutton','裁剪宽度百分比').fill('75')
    await preview()
    await prepare.click()
    await role('link','下载交付副本').waitFor()
    const [request]=await sent()
    assert.deepEqual(request.expectedSources,[{assetId:'a',revision:'r1'}])
    assert.equal(request.reviewDigest,'d'.repeat(64))
    assert.deepEqual(request.imageTransform.ocr,{evidenceId:'evidence:1',revision:6})
    assert.equal(JSON.stringify(request).includes('private label'),false)
    assert.equal(request.imageTransform.rotation,90)
    assert.equal(request.imageTransform.mirror,true)
    assert.equal(request.imageTransform.crop.width,.75)
    assert.equal(request.imageTransform.annotations.length,1)
    assert.equal(request.imageTransform.annotations[0].kind,'redact')
    await button('撤销上一步处理').click()
    assert.equal(await role('link','下载交付副本').count(),0)
    assert.equal(await prepare.isDisabled(),true)
    await button('清除处理标记').click()
    await preview()
    assert.equal(await page.evaluate(()=>window.fixture.reviews.at(-1).imageTransform.ocr),undefined)
  }))

  await test('the media dialog compares both images in wide windows and stacks them without horizontal scrolling on narrow ones',()=>check(async({page,role,change,select,preview})=>{
    await page.setViewportSize({width:1440,height:900})
    await change({dialog:true,video:true,frame:'frame:1'})
    const dialog=page.getByRole('dialog')
    await dialog.waitFor()
    await select()
    await preview()
    const original=role('img','处理前原图'),output=role('img','处理结果预览')
    const left=await original.boundingBox(),right=await output.boundingBox()
    assert.ok(left.x+left.width<=right.x && Math.abs(left.y-right.y)<5,JSON.stringify({left,right}))
    assert.ok(left.width>=360)
    await page.setViewportSize({width:360,height:650})
    assert.ok((await original.boundingBox()).y<(await output.boundingBox()).y)
    assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth))
  }))

  await test('manual source drag, keyboard outline, stale revision and offline evidence',()=>check(async({page,role,button,change,kind,prepare,select,preview,sent})=>{
    await page.evaluate(()=>window.noOcr=true)
    await select()
    await preview()
    await page.getByText('没有可核对的文字位置，可手动遮挡。',{exact:true}).waitFor()
    const source=role('img','处理前原图')
    await source.scrollIntoViewIfNeeded()
    const rect=await source.boundingBox()
    await page.mouse.move(rect.x+rect.width*.8,rect.y+rect.height*.8)
    await page.mouse.down()
    await page.mouse.move(rect.x+rect.width*.2,rect.y+rect.height*.3,{steps:4})
    await page.mouse.up()
    assert.equal(await prepare.isDisabled(),true)
    await role('combobox','标记方式').selectOption('outline')
    await role('spinbutton','标记起点横向百分比').fill('5')
    await button('添加标记').press('Enter')
    await preview()
    const marks=await page.evaluate(()=>window.fixture.reviews.at(-1).imageTransform.annotations)
    assert.equal(marks.length,2)
    assert.equal(marks[0].kind,'redact')
    assert.ok(Math.abs(marks[0].width-.6)<.02)
    assert.equal(marks[1].kind,'outline')
    assert.equal(marks[1].x,.05)
    await change({revision:'r2'})
    await page.getByRole('alert').filter({hasText:/变化/}).waitFor()
    assert.equal(await prepare.isDisabled(),true)
    assert.notEqual(await kind.inputValue(),'original')
    await select()
    await preview()
    assert.equal(await page.evaluate(()=>window.fixture.reviews.at(-1).imageTransform.annotations),undefined)
    assert.deepEqual(await sent(),[])
  }))

  await test('selected video frame is explicit and changing frames retires an in-flight preview',()=>check(async({page,change,kind,role,button,prepare,select,preview,sent})=>{
    await change({video:true,frame:'frame:1'})
    await page.waitForFunction(()=>document.querySelector('select').value==='reference-frame')
    await select()
    await page.evaluate(()=>window.delay=true)
    await button('预览处理结果').click()
    await page.waitForFunction(()=>!!window.finish)
    await change({frame:'frame:2'})
    await page.evaluate(()=>{window.finish();window.delay=false})
    await page.getByRole('alert').filter({hasText:/参考帧/}).waitFor()
    assert.equal(await prepare.isDisabled(),true)
    assert.equal(await role('img','处理结果预览').count(),0)
    await select()
    await preview()
    await page.getByText(/1\.2.*秒/).first().waitFor()
    await prepare.click()
    await role('link','下载交付副本').waitFor()
    assert.equal((await sent())[0].frameId,'frame:2')
    await change({frame:null})
    await page.getByRole('alert').filter({hasText:/参考帧/}).waitFor()
    assert.equal(await prepare.isDisabled(),true)
    assert.notEqual(await kind.inputValue(),'original')
    assert.equal((await sent()).length,1)
  }))

  await test('a failed image decode or a cancelled preview cannot unlock delivery',()=>check(async({page,button,prepare,select,sent})=>{
    await select()
    await page.evaluate(()=>window.corrupt=true)
    await button('预览处理结果').click()
    await page.getByRole('alert').filter({hasText:/预览.*无法|无法.*预览/}).waitFor()
    assert.equal(await prepare.isDisabled(),true)
    await page.evaluate(()=>{window.corrupt=false;window.delay=true})
    await button('预览处理结果').click()
    await page.waitForFunction(()=>!!window.finish)
    await button('取消本窗图像处理').click()
    await page.evaluate(()=>window.finish())
    await button('预览处理结果').waitFor()
    assert.equal(await prepare.isDisabled(),true)
    assert.deepEqual(await sent(),[])
  }))

  for(const fault of ['lost','mismatch','fail'])await test('refuse stale or uncertain processed delivery – '+fault,()=>check(async({page,button,role,prepare,select,preview,sent})=>{
    await select()
    await preview()
    await button('遮挡文字区域 1').click()
    if(fault==='fail'){
      await page.evaluate(()=>window.fail=true)
      await button('预览处理结果').click()
    }else{
      await preview()
      await page.evaluate(key=>window[key]=true,fault)
      await prepare.click()
    }
    await page.getByRole('alert').filter({hasText:/未确认|不一致|变化/}).waitFor()
    assert.equal(await prepare.isDisabled(),true)
    assert.equal(await role('link','下载交付副本').count(),0)
    assert.equal((await sent()).length,fault==='fail'?0:1)
    if(fault==='fail'){
      await button('清除处理标记').click()
      await page.evaluate(()=>{window.fail=false;window.noOcr=true})
      await preview()
      assert.equal(await button('遮挡文字区域 1').count(),0)
    }
  }))
}finally{
  await browser.close()
  await fs.rm(root,{recursive:true,force:true})
}
