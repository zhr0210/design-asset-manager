import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright'

const bundle=await build({
  bundle:true,write:false,platform:'browser',format:'iife',outdir:'batch-fixture',
  stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {useWorkSetAssets} from './src/renderer/components/library/canvas/useWorkSetAssets'
    import {WorkBatchDelivery} from './src/renderer/components/library/canvas/WorkBatchDelivery'
    import {batchOutputName,workZipEntryNames} from './src/shared/contracts/work-delivery-names'
    const scope={libraryIdentity:'library:one',generation:'generation:1'}
    const root=createRoot(document.getElementById('app'))
    const ids=['a','b','c'],fileNames=['Tidal.png','Tidal.png','Poster.png']
    const calls=[],retained=new Map(),fail=new Map(),receivers=[]
    const fixture=window.fixture={calls,reads:[],receivers,fail,revision:4,unavailable:[],assets:ids.map((id,index)=>({
      id,title:id.toUpperCase(),revision:'v'+id,fileName:fileNames[index],fileSize:234,fileType:'png',
      aiCaption:'说明 '+id,sourceSiteName:'合成样稿',
      ocr:index===0?{revision:3,evidenceId:'ocr:a',text:'七月版',edited:true}:undefined
    }))}
    const actions={
      get downloadOnly(){return !fixture.desktop},
      async handoff(request){
        calls.push(request)
        const {kind,assetId,batch,assetIds}=request
        const failure=fail.get(assetId)
        fail.delete(assetId)
        if(failure==='offline')throw Error('Disconnected before write')
        if(failure==='fail')return {success:false,error:'空间不足'}
        if(failure==='hold')await new Promise(resolve=>fixture.resolve=resolve)
        const archive=assetIds&&{count:assetIds.length,items:workZipEntryNames(assetIds.map(id=>fileNames[ids.indexOf(id)])).map(fileName=>({fileName,bytes:200,sha256:'e'.repeat(64)}))}
        const fileName=batchOutputName(fileNames[ids.indexOf(assetId)],kind,batch.position,{'ocr-text':'txt',zip:'zip',pdf:'pdf'}[kind]||'png')
        const receipt={kind,batchRequestId:batch.requestId,id:'handoff:'+calls.length,bytes:250,sha256:'f'.repeat(64),fileName,archive,status:'prepared',message:'已准备。'}
        retained.set(batch.requestId,{assetId,receipt})
        if(failure==='lost')throw Error('Disconnected after write')
        return {success:true,value:receipt}
      },
      async list(scope){fixture.reads.push(scope);return {success:true,value:[...retained.values()].filter(r=>r.assetId===scope.assetId).map(r=>r.receipt)}},
      async open(id){receivers.push(id);throw Error('No acknowledgement')},
      async drag(id){receivers.push(id);return {success:true,value:{message:'已请求系统拖出。'}}}
    }
    function MemberProbe({assets}){
      const model=useWorkSetAssets(scope,'',ids,assets,false)
      fixture.model=model
      return <button onClick={async()=>{fixture.checked=await model.recheck(ids)}}>重新读取交付对象</button>
    }
    fixture.addMember=()=>{
      ids.push('d')
      fileNames.push('D.png')
      fixture.assets.push({...fixture.assets[0],id:'d',fileName:'D.png',revision:'vd'})
      fixture.revision++
      fixture.render()
    }
    fixture.showMembers=assets=>root.render(<MemberProbe assets={assets}/>)
    fixture.render=()=>root.render(<div className="gallery-design"><div className="work-reference-fields">
      <WorkBatchDelivery scope={scope} current={{id:'work:one',revision:fixture.revision,assetIds:ids,unavailableIds:fixture.unavailable}}
        assetIds={ids} assets={fixture.assets} shown={new Set(['a','c'])} actions={actions} dirty={false}
        refresh={async()=>{fixture.refreshes=(fixture.refreshes||0)+1;fixture.onRefresh?.();return !fixture.readError}}/>
    </div></div>)
    fixture.render()
  `}
})
const browser=await chromium.launch({headless:true})
try {
  const setup=async(initializer)=>{
    const page=await browser.newPage({viewport:{width:390,height:780}})
    page.setDefaultTimeout(3000)
    const errors=[]
    page.on('pageerror',error=>{errors.push(error.message);console.error(error.message)})
    await page.route('**/*',route=>{errors.push('Unexpected network');return route.abort()})
    await page.route('http://localhost/',route=>route.fulfill({contentType:'text/html',body:'<div id="app"></div>'}))
    await page.goto('http://localhost/')
    for(const file of bundle.outputFiles){
      if(file.path.endsWith('.css'))await page.addStyleTag({content:file.text})
      else await page.addScriptTag({content:file.text})
    }
    assert.deepEqual(errors,[])
    if(initializer)await page.evaluate(initializer)
    await page.getByText('批量交付',{exact:true}).click()
    const panel=page.getByRole('region',{name:'批量交付核对'})
    const button=name=>panel.getByRole('button',{name,exact:true})
    const rows=panel.getByRole('list',{name:'交付名单'}).getByRole('listitem')
    await rows.nth(2).waitFor()
    return {page,panel,button,rows,run:button('按名单准备副本'),calls:()=>page.evaluate(()=>window.fixture.calls),
      finish:async()=>{assert.deepEqual(errors,[]);await page.close()}}
  }
  {
    const {page,panel,button,rows,run,calls,finish}=await setup()
    assert.equal((await calls()).length,0)
    assert.match(await rows.nth(1).innerText(),/当前未显示/)
    assert.doesNotMatch(await rows.first().innerText(),/当前未显示/)
    assert.match(await rows.first().innerText(),/重名/)
    assert.match(await rows.nth(1).innerText(),/02 Tidal 原件副本.png/)
    await page.evaluate(()=>{window.fixture.fail.set('b','fail');window.fixture.fail.set('c','lost')})
    await run.click()
    await panel.getByText(/空间不足/).first().waitFor()
    await button('核对第 3 项回执').waitFor()
    assert.deepEqual((await calls()).map(c=>c.assetId),['a','b','c'])
    assert.deepEqual((await calls()).map(c=>c.expectedSources),['a','b','c'].map(assetId=>[{assetId,revision:'v'+assetId}]))
    assert.equal(await panel.getByRole('link').count(),1)
    await button('核对第 3 项回执').click()
    await panel.getByRole('link').nth(1).waitFor()
    assert.equal((await calls()).length,3)
    await button('只准备未完成项').click()
    await panel.getByRole('link').nth(2).waitFor()
    assert.deepEqual((await calls()).map(c=>c.assetId),['a','b','c','b'])
    assert.equal(await button('只准备未完成项').count(),0)
    assert.equal(await panel.getByRole('link').nth(2).getAttribute('download'),'03 Poster 原件副本.png')
    assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
    await finish()
  }
  {
    const {page,panel,button,rows,run,calls,finish}=await setup(()=>{window.fixture.unavailable=['b'];window.fixture.render()})
    assert.equal(await run.isDisabled(),true)
    assert.match(await rows.nth(1).innerText(),/不可用/)
    await rows.nth(1).getByRole('checkbox').first().uncheck()
    await panel.getByRole('combobox',{name:'批量交付内容'}).selectOption('ocr-text')
    assert.equal(await run.isDisabled(),true)
    await rows.nth(2).getByRole('checkbox').first().uncheck()
    await page.evaluate(()=>window.fixture.fail.set('a','offline'))
    await run.click()
    await button('核对第 1 项回执').click()
    assert.equal((await calls()).length,1)
    await button('只准备未完成项').click()
    await panel.getByRole('link').first().waitFor()
    const [attempt,retry]=await calls()
    assert.deepEqual(attempt,retry)
    assert.equal(attempt.kind,'ocr-text')
    assert.deepEqual(attempt.batch.ocr,{revision:3,evidenceId:'ocr:a'})
    await finish()
  }
  {
    const {page,panel,button,run,calls,finish}=await setup()
    await panel.getByRole('combobox',{name:'批量交付内容'}).selectOption('zip')
    await panel.getByText('Tidal (2).png',{exact:true}).first().waitFor()
    await run.click()
    await panel.getByRole('link').first().waitFor()
    assert.deepEqual((await calls()).map(r=>r.assetIds),[['a','b','c']])
    await button('重新选择交付内容').click()
    await panel.getByRole('combobox',{name:'批量交付内容'}).selectOption('stitch')
    await panel.getByRole('combobox',{name:'拼接方向'}).selectOption('horizontal')
    await panel.getByRole('spinbutton',{name:'间距（像素）'}).fill('19')
    await run.click()
    await panel.getByRole('link').first().waitFor()
    assert.deepEqual((await calls())[1].composition,{direction:'horizontal',gap:19,scale:'original'})
    await finish()
  }
  {
    const {page,button,run,calls,finish}=await setup()
    await page.evaluate(()=>window.fixture.fail.set('a','hold'))
    await run.click()
    await button('停止后续准备').click()
    await page.evaluate(()=>window.fixture.resolve())
    await button('只准备未完成项').waitFor()
    assert.equal((await calls()).length,1)
    await page.evaluate(()=>{window.fixture.assets[1].revision='replaced';window.fixture.render()})
    await button('重新核对名单').waitFor()
    assert.equal(await button('只准备未完成项').isEnabled().catch(()=>false),false)
    assert.equal((await calls()).length,1)
    await finish()
  }
  {
    const {page,panel,button,run,calls,finish}=await setup(()=>{window.fixture.desktop=true})
    await run.click()
    await button('打开副本 1').click()
    await panel.getByText(/打开结果未确认/).first().waitFor()
    assert.equal(await button('打开副本 1').isDisabled(),true)
    assert.equal((await calls()).length,3)
    assert.deepEqual(await page.evaluate(()=>window.fixture.receivers),['handoff:1'])
    assert.equal(await panel.getByRole('link').count(),0)
    await finish()
  }
  {
    const {page,panel,button,run,rows,calls,finish}=await setup()
    await rows.last().getByRole('checkbox').uncheck()
    await run.click()
    await panel.getByRole('link').nth(1).waitFor()
    await page.evaluate(()=>{window.fixture.readError=true;window.fixture.revision++;window.fixture.render()})
    await button('重新核对名单').click()
    await panel.getByText(/名单刷新失败/).waitFor()
    assert.equal(await rows.last().getByRole('checkbox').isChecked(),false)
    assert.equal(await panel.getByRole('link').count(),0)
    assert.match(await panel.innerText(),/已准备 2\/2/)
    assert.equal(await page.evaluate(()=>window.fixture.refreshes),1)
    await page.evaluate(()=>{window.fixture.readError=false})
    await button('重新核对名单').click()
    await run.waitFor()
    assert.equal(await run.isDisabled(),true,'A changed list needs an explicit new selection')
    await button('选择全部').click()
    assert.equal(await rows.last().getByRole('checkbox').isChecked(), true)
    assert.equal((await calls()).length,2)
    await finish()
  }
  {
    const {page,button,rows,run,calls,panel,finish}=await setup()
    await page.evaluate(()=>{window.fixture.fail.set('b','lost');window.fixture.fail.set('c','fail')})
    await run.click()
    const lookup=button('核对第 2 项回执')
    await lookup.waitFor()
    await page.evaluate(()=>{window.fixture.assets[2].revision='new-c';window.fixture.render()})
    await button('重新核对名单').waitFor()
    assert.ok(await lookup.isEnabled(),'An unrelated member replacement must not prevent receipt lookup')
    await lookup.click()
    await panel.getByText(/已准备 2\/3 份副本 · 回执待核对 0 份/).waitFor()
    assert.equal((await calls()).length,3)
    assert.equal(await button('只准备未完成项').isDisabled(),true)
    assert.equal(await panel.getByRole('link').count(),0)
    await button('重新核对名单').click()
    await run.waitFor()
    assert.equal(await rows.first().getByRole('checkbox').isChecked(),false)
    assert.equal(await rows.nth(1).getByRole('checkbox').isChecked(),false)
    assert.equal(await run.isDisabled(),true)
    await rows.last().getByRole('checkbox').check()
    await run.click()
    await panel.getByRole('link').waitFor()
    const requests=await calls()
    assert.deepEqual(requests.map(r=>r.assetId),['a','b','c','c'])
    assert.deepEqual(requests[3].expectedSources,[{assetId:'c',revision:'new-c'}])
    await finish()
  }
  {
    const {page,panel,run,rows,calls,button,finish}=await setup()
    await run.click()
    await panel.getByRole('link').nth(2).waitFor()
    await page.evaluate(()=>{window.fixture.onRefresh=window.fixture.addMember})
    await button('重新选择交付内容').click()
    await rows.nth(3).waitFor()
    await run.waitFor()
    assert.equal(await rows.nth(3).getByRole('checkbox').isChecked(),false,'A new member received on refresh must be unchecked')
    assert.equal(await panel.getByRole('checkbox',{checked:true}).count(),0)
    assert.equal(await run.isDisabled(),true)
    assert.equal(await rows.last().getByRole('checkbox').isEnabled(),true)
    assert.equal((await calls()).length,3)
    await finish()
  }
  {
    const {page,finish}=await setup()
    await page.evaluate(()=>{
      const f=window.fixture
      window.damClient={readSearchAssets:()=>new Promise(resolve=>f.readComplete=resolve)}
      f.showMembers(f.assets)
    })
    await page.getByRole('button',{name:'重新读取交付对象'}).click()
    await page.waitForFunction(()=>!!window.fixture.readComplete)
    await page.evaluate(async()=>{
      const f=window.fixture
      f.showMembers(structuredClone(f.assets))
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      f.readComplete([{...f.assets[0],revision:'updated'},f.assets[2]])
    })
    await page.waitForFunction(()=>typeof window.fixture.checked==='boolean')
    assert.equal(await page.evaluate(()=>window.fixture.checked),true,'An equivalent catalog render must not cancel an explicit recheck')
    await page.waitForFunction(()=>window.fixture.model.assets.find(a=>a.id==='a')?.revision==='updated')
    assert.equal(await page.evaluate(()=>window.fixture.model.assets.some(a=>a.id==='b')),false,'Missing items must not fall back to old canvas data')
    await finish()
  }
  console.log('PASS controlled batch delivery, same names, hidden / unavailable, partial failure, cancellation, unknown receiver and receipt recovery')
} finally {await browser.close()}
