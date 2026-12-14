import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright'

const result=await build({stdin:{contents:`
import React from 'react'
import {createRoot} from 'react-dom/client'
import Panel from './src/renderer/components/asset/BackgroundExecutionPanel'
const scope={libraryIdentity:'isolated-library',generation:'current'}
const rule=(capability,enabled)=>({capability,enabled,backendId:enabled?'chosen':'',model:enabled?'confirmed-model':'',
  bindingSha256:'a'.repeat(64),location:'local',recipe:capability+'-v1'})
const policy={enabled:true,revision:2,dailyCallLimit:24,rules:[rule('caption',false),rule('ocr',false),rule('tags',true)]}
const view={sessionToken:'active',canConfigure:true,policy:{revision:11,enabled:true,capabilities:{tags:true,ocr:false,caption:false}},execution:{policy,items:[],history:[],budgetUsed:0}}
const qa=window.qa={prepared:[],confirmed:[],discarded:[],recovery:[]}
qa.failures=()=>{
 view.execution.items=['Alpha','Bravo'].map((name,i)=>({assetTitle:name,assetId:name,attemptId:'try-'+name,
   intentId:'task-'+name,capability:'tags',state:'failed',updatedAt:'2026-10-06',attemptEpoch:i+2}))
 qa.render()
}
window.damClient={visualAi:{backends:()=>new Promise(resolve=>{
 qa.list=value=>resolve({ok:true,value})
 qa.failList=()=>resolve({ok:false,error:'服务暂时无法读取'})
})},backgroundAnalysis:{
 prepareExecution:async input=>{qa.prepared.push(input);return {ok:true,value:{notice:'已核对 '+input.model,receipt:'review-'+qa.prepared.length,requiresUpgrade:false}}},
 confirmExecution:async receipt=>{qa.confirmed.push(receipt);return {ok:true}},
 recover:async input=>{qa.recovery.push(input);return {ok:true}},
 discard:async receipt=>{qa.discarded.push(receipt)}
}}
const root=createRoot(document.getElementById('root'))
qa.split=()=>{policy.revision++;policy.rules=[rule('caption',true),rule('tags',true),rule('ocr',false)]
  policy.rules[0].model='other-legacy-model';qa.render()}
qa.render=()=>root.render(<Panel scope={scope} view={{...view,execution:{...view.execution,policy:{...policy}}}} changed={()=>{}}/>)
qa.switch=()=>{view.sessionToken='other';scope.generation='other';policy.enabled=false;policy.rules=[];policy.revision=0;qa.render()}
qa.edit=()=>{policy.revision++;policy.rules=[rule('caption',true),rule('tags',false),rule('ocr',false)]
  policy.rules[0].model='later-revision';qa.render()}
qa.render()
`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife'})
const chosen={id:'chosen',name:'已选服务',defaultModel:'replacement',location:'local'}
const first={id:'first',name:'其它服务',defaultModel:'another-model',location:'local'}
const browser=await chromium.launch({headless:true})
async function exercise(fn){
  const page=await browser.newPage()
  try{
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>route.abort())
    page.setDefaultTimeout(3000)
    await page.setContent('<main id="root"></main>')
    await page.addScriptTag({content:result.outputFiles[0].text})
    await page.waitForFunction(()=>!!window.qa?.list)
    const button=name=>page.getByRole('button',{name,exact:true})
    const model=page.getByRole('textbox',{name:'后台模型名称'})
    const backend=page.getByRole('combobox',{name:'后台模型服务'})
    const show=async list=>{
      await page.evaluate(value=>window.qa.list(value),list)
      await page.waitForFunction(()=>document.querySelectorAll('option').length>1)
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    }
    await fn({page,button,model,backend,show})
    assert.deepEqual(errors,[])
  }finally{await page.close()}
}
try{
  await test('a delayed list cannot replace the saved tag-only binding with the first available service',()=>exercise(async({page,backend,model,button,show})=>{
    await show([first,chosen])
    assert.equal(await backend.inputValue(),'chosen')
    assert.equal(await model.inputValue(),'confirmed-model')
    await button('核对持续执行规则').click()
    const [request]=await page.evaluate(()=>window.qa.prepared)
    assert.equal(request.backendId,'chosen')
    assert.equal(request.sessionToken,'active')
    assert.equal(request.expectedPlanRevision,11)
    assert.equal(request.model,'confirmed-model')
    assert.deepEqual(request.capabilities,{tags:true,caption:false,ocr:false})
  }))
  await test('an absent service remains identifiable and does not silently grant another one permission',()=>exercise(async({page,backend,model,button,show})=>{
    await show([first])
    assert.equal(await backend.inputValue(),'chosen')
    assert.equal(await model.inputValue(),'confirmed-model')
    assert.match(await page.locator('body').innerText(),/不可用|暂不可用|未就绪|无法使用/)
    assert.ok(await button('核对持续执行规则').isDisabled())
    await page.getByRole('checkbox',{name:'自动分析新入库素材'}).uncheck()
    await button('核对持续执行规则').click()
    assert.equal((await page.evaluate(()=>window.qa.prepared))[0].enabled,false)
  }))
  await test('changing options cannot confirm an obsolete review or overwrite a newer saved revision',()=>exercise(async({page,model,button,show})=>{
    await show([chosen,first])
    await button('核对持续执行规则').click()
    await button('确认保存持续规则').waitFor()
    if(await model.isEnabled())await model.fill('edited-after-review')
    else await button('取消').click()
    assert.equal(await button('确认保存持续规则').count(),0)
    assert.deepEqual(await page.evaluate(()=>window.qa.discarded),['review-1'])
    await button('核对持续执行规则').click()
    await button('确认保存持续规则').waitFor()
    await page.evaluate(()=>window.qa.edit())
    await page.waitForFunction(()=>document.querySelector('[aria-label="后台模型名称"]').value==='later-revision')
    assert.equal(await button('确认保存持续规则').count(),0)
    assert.deepEqual(await page.evaluate(()=>window.qa.discarded),['review-1','review-2'])
    assert.deepEqual(await page.evaluate(()=>window.qa.confirmed),[])
  }))
  await test('switching to a new library cannot retain a model, an OCR opt-in, or a previous draft',()=>exercise(async({page,backend,model,show})=>{
    await show([first,chosen])
    await page.getByRole('checkbox',{name:'OCR',exact:true}).check()
    await model.fill('manual-in-old-session')
    await page.evaluate(()=>{window.qa.list=null;window.qa.switch()})
    await page.waitForFunction(()=>!!window.qa.list)
    await show([{id:'remote',name:'其它端',defaultModel:'not-chosen',location:'external'}])
    assert.equal(await backend.inputValue(),'')
    assert.equal(await model.inputValue(),'')
    assert.ok(!await page.getByRole('checkbox',{name:'OCR',exact:true}).isChecked())
  }))
  await test('failed discovery can retry and cannot erase the model the user just entered',()=>exercise(async({page,backend,model,button,show})=>{
    await page.evaluate(()=>window.qa.failList())
    const retry=button('重新读取模型服务')
    await retry.waitFor()
    assert.equal(await backend.inputValue(),'chosen')
    assert.equal(await model.inputValue(),'confirmed-model')
    assert.ok(await button('核对持续执行规则').isDisabled())
    await page.evaluate(()=>{window.qa.list=null})
    await retry.click()
    await page.waitForFunction(()=>Boolean(window.qa.list))
    await model.fill('an-explicit-model')
    await show([first,chosen])
    assert.equal(await model.inputValue(),'an-explicit-model')
    assert.equal(await backend.inputValue(),'chosen')
  }))
  await test('two distinct legacy bindings require an explicit service choice before changing the enabled rules',()=>exercise(async({page,backend,model,button,show})=>{
    await page.evaluate(async()=>{window.qa.split();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})
    await show([first,chosen])
    assert.equal(await backend.inputValue(),'')
    assert.equal(await model.inputValue(),'')
    const text=await page.locator('body').innerText()
    assert.match(text,/other-legacy-model/)
    assert.match(text,/confirmed-model/)
    assert.ok(await button('核对持续执行规则').isDisabled())
    await backend.selectOption('chosen')
    await model.fill('newly-accepted')
    await button('核对持续执行规则').click()
    assert.deepEqual((await page.evaluate(()=>window.qa.prepared)).map(x=>[x.backendId,x.model]),[['chosen','newly-accepted']])
  }))
  await test('a rerun keeps its reviewed target, model, attempt and two policy revisions until confirmation',()=>exercise(async({page,button,show})=>{
    await show([chosen])
    await page.evaluate(()=>window.qa.failures())
    const retry=button('重新执行…')
    await retry.first().click()
    const review=page.getByRole('region',{name:'确认中断处置'})
    await review.waitFor()
    for(const value of ['Alpha','标签','第 2 次','confirmed-model'])assert.ok((await review.innerText()).includes(value),value)
    assert.ok(await retry.last().isDisabled())
    assert.ok(await button('放弃等待').last().isDisabled())
    await button('确认可能重复并重新执行').click()
    const [operation]=await page.evaluate(()=>window.qa.recovery)
    assert.equal(operation.attemptId,'try-Alpha')
    assert.equal(operation.intentId,'task-Alpha')
    assert.equal(operation.assetId,'Alpha')
    assert.equal(operation.action,'rerun')
    assert.equal(operation.expectedRevision,2)
    assert.equal(operation.expectedPlanRevision,11)
  }))
  await test('remote edits keep local model input until explicit reconciliation against the new rule',()=>exercise(async({page,model,button,show})=>{
    await show([chosen])
    await model.fill('local-unsaved')
    await button('核对持续执行规则').click()
    await button('确认保存持续规则').waitFor()
    await page.evaluate(()=>window.qa.edit())
    const warning=page.getByRole('alert')
    await warning.waitFor()
    assert.match(await warning.innerText(),/later-revision/)
    assert.equal(await model.inputValue(),'local-unsaved')
    assert.equal(await button('确认保存持续规则').count(),0)
    assert.ok(await button('核对持续执行规则').isDisabled())
    assert.deepEqual(await page.evaluate(()=>window.qa.discarded),['review-1'])
    await button('核对后继续编辑本页输入').click()
    await show([chosen])
    await button('核对持续执行规则').click()
    const requests=await page.evaluate(()=>window.qa.prepared)
    assert.deepEqual(requests.map(r=>[r.model,r.expectedRevision]),[['local-unsaved',2],['local-unsaved',3]])
  }))
}finally{await browser.close()}
