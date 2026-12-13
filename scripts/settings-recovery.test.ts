import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Page} from 'playwright'
import {withLibraryRoute} from './test-support/library-route'

const mount = (exercise:(page:Page)=>Promise<void>)=>withLibraryRoute(async page=>{
  page.setDefaultTimeout(5000)
  await page.getByRole('link',{name:'打开设置'}).waitFor()
  await page.evaluate(()=>{
    const w=window as any
    const s=w.fixture63={
      resources:0, dropAfterSave:false, writes:[] as any[], policy:{mode:'quiet',reserveFraction:0.4}, unavailable:true,
      opened:false,closed:0,listFails:true,inspectFails:false,diagnosticsFails:true,modelsFail:true,modelActions:[] as unknown[]
    }
    const counts={assets:1,tags:2,relations:2}
    const projection=()=>({identity:s.opened?'old':null,generation:s.opened?'old-g1':null,counts,
      state:s.opened?'ready':'unconfigured',limitations:[],evidenceLevel:'synthetic-read-only'})
    const status=()=>({policy:{...s.policy},sample:{kind:'unknown'},materialBytes:0,computeBytes:0,
      residentBytes:0,waiting:0,computeThreads:2,concurrency:1,activity:'idle'})
    Object.assign(w.damClient,{
      managedVision:{status:async()=>{
        if(s.modelsFail)throw Error('private vision path')
        return {enabled:false,state:'unconfigured',configured:false,measurementModel:'旧模型的测量',measurementFingerprint:'old',
          measurement:{threads:6,peakRamBytes:4294967296},library:{catalog:[],models:[],tasks:[],discovery:[]}}
      }},
      managedModels:{action:async(input:unknown)=>{s.modelActions.push(input)}},
      retrievalModels:{read:async()=>{
        if(s.modelsFail)throw Error('private retrieval error')
        return {models:[],tasks:[],runtime:{state:'unconfigured',pythonSelected:false}}
      },action:async(input:unknown)=>{s.modelActions.push(input)}},
      assetOcr:{status:async()=>({ok:true,value:{configured:false,label:'未选择本机环境'}})},
      aiBackendList:async()=>[],aiConnections:{},onLegacyLibraryChanged:(fn:()=>void)=>{w.legacyChanged=fn;return()=>{delete w.legacyChanged}},
      aiResources:{
        read:async()=>{s.resources++;if(s.unavailable)throw Error('read-failed');return status()},
        configure:async(policy:any,expected:any)=>{
          s.writes.push(structuredClone({policy,expected}))
          if(!expected||expected.mode!==s.policy.mode||expected.reserveFraction!==s.policy.reserveFraction)throw Error('changed')
          s.policy={...policy}
          if(s.dropAfterSave)throw Error('lost reply')
          return status()
        },
        diagnostics:async()=>{
          if(s.diagnosticsFails)throw Error('private error details')
          return {stages:[],recoveries:[]}
        }
      },
      legacyReadonly:{
        inspect:async()=>{if(s.inspectFails)throw Error('private old name');return projection()},
        prepare:async()=>({kind:'planned',review:{receipt:'review-fixture',confirmable:true,counts}}),
        confirm:async(receipt:string)=>{s.opened=receipt==='review-fixture';return projection()},
        list:async()=>{if(s.listFails)throw Error('private old filename');return [{id:'old-asset',title:'旧海报',tags:[],fileName:'sample.png',previewRef:null}]},
        close:async()=>{s.closed++;s.opened=false;return projection()}
      }
    })
  })
  await page.getByRole('link',{name:'打开设置'}).click()
  await exercise(page)
},{withSettings:true,withSmartFilters:true,withWorkSets:true})

const controls=(page:Page)=>({
  button:(name:string)=>page.getByRole('button',{name,exact:true}),
  link:(name:string)=>page.getByRole('link',{name,exact:true}),
  state:()=>page.evaluate(()=>(window as any).fixture63),
  change:(values:object)=>page.evaluate(v=>{Object.assign((window as any).fixture63,v)},values)
})

await test('new connection input survives a cancelled navigation on settings links and sections',()=>mount(async page=>{
  const {button,link}=controls(page)
  await button('AI 与模型').click()
  await button('连接本机服务').click()
  const input=page.getByRole('textbox',{name:'连接名称'})
  await input.fill('未完成的本机连接')
  for(const target of [link('设置任务默认模型'),link('后台分析与资源'),button('外观与操作'),link('返回素材工作区')]){
    await target.click()
    const review=page.getByRole('dialog',{name:/未保存/})
    await review.waitFor()
    await page.keyboard.press('Escape')
    await review.waitFor({state:'hidden'})
    assert.equal(await input.inputValue(),'未完成的本机连接')
  }
  await page.goBack()
  await page.getByRole('dialog',{name:/未保存/}).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await input.inputValue(),'未完成的本机连接')
  await link('设置任务默认模型').click()
  await page.getByRole('dialog').getByRole('button',{name:/放弃/}).click()
  await page.getByRole('region',{name:'任务默认模型'}).waitFor()
  await link('连接与账号').click()
  assert.equal(await input.count(),0)
}))

await test('first successful resource read populates actual policy, a peer change blocks write until handled',()=>mount(async page=>{
  const {button,link,state,change}=controls(page)
  await button('AI 与模型').click()
  await link('后台分析与资源').click()
  const area=page.getByRole('region',{name:'AI 资源预算'})
  const save=button('保存资源策略')
  const mode=area.getByRole('combobox',{name:'运行策略'})
  const reserve=area.getByRole('slider',{name:'其他应用内存预留'})
  await area.getByRole('alert').waitFor()
  assert.ok(!await save.count()||await save.isDisabled(),'unverified defaults cannot be saved')
  await change({unavailable:false})
  await mode.waitFor()
  await area.getByRole('alert').waitFor({state:'hidden'})
  assert.equal(await mode.inputValue(),'quiet')
  assert.equal(await reserve.inputValue(),'40')
  await mode.selectOption('accelerated')
  await change({policy:{mode:'normal',reserveFraction:0.25}})
  await area.getByRole('alert').filter({hasText:/另一|已变化/}).waitFor()
  assert.ok(await save.isDisabled())
  assert.equal(await mode.inputValue(),'accelerated')
  assert.deepEqual((await state()).writes,[])
  await area.getByRole('button',{name:/取消修改|恢复当前策略/}).click()
  assert.equal(await mode.inputValue(),'normal')
  assert.equal(await reserve.inputValue(),'25')
  await mode.selectOption('quiet')
  await save.click()
  await page.waitForFunction(()=>(window as any).fixture63.writes.length===1)
  assert.deepEqual((await state()).writes,[{policy:{mode:'quiet',reserveFraction:0.25},expected:{mode:'normal',reserveFraction:0.25}}])
  assert.equal((await state()).policy.mode,'quiet')
  await area.getByText('资源策略已保存。').waitFor()
  await change({dropAfterSave:true})
  await mode.selectOption('normal')
  await save.click()
  await page.waitForFunction(()=>(window as any).fixture63.writes.length===2)
  await area.getByText(/已核对.*当前策略/).waitFor()
  assert.ok(await save.isDisabled())
  assert.equal(await area.getByRole('alert').count(),0)
  await change({policy:{mode:'accelerated',reserveFraction:0.45}})
  await page.waitForFunction(()=>document.querySelector<HTMLSelectElement>('[aria-label="运行策略"]')?.value==='accelerated')
  assert.equal(await area.getByText(/已核对.*当前策略|资源策略已保存/).count(),0)
  assert.equal((await state()).writes.length,2)
}))

await test('diagnostics show unknown on failure and confirmed empty only after a successful read',()=>mount(async page=>{
  const {button,link,change}=controls(page)
  await button('AI 与模型').click()
  await link('高级诊断').click()
  const section=page.getByRole('region',{name:'实际任务阶段诊断'})
  await section.getByRole('alert').waitFor()
  assert.doesNotMatch(await section.innerText(),/尚无本次|暂无本地|private/)
  await change({diagnosticsFails:false})
  await button('刷新实际执行诊断').click()
  await section.getByText(/尚无本次/).waitFor()
  assert.match(await section.innerText(),/暂无本地/)
  assert.equal(await section.getByRole('alert').count(),0)
}))

for(const failure of ['list','inspect']){
  await test('confirmed read-only legacy library can still be closed after '+failure+' fails',()=>mount(async page=>{
    const {button,state,change}=controls(page)
    await button('找回旧素材').click()
    await button('开始选择旧库').click()
    await change({inspectFails:failure==='inspect'})
    await button('确认只读打开').click()
    await page.getByRole('alert').waitFor()
    assert.equal((await state()).opened,true)
    assert.doesNotMatch(await page.locator('body').innerText(),/private old|尚未打开旧 DAM 库|没有可显示的素材/)
    assert.ok(await button('关闭旧库').isEnabled())
    if(failure==='list'){
      await change({listFails:false})
      await button('重新读取状态').click()
      await page.getByText('旧海报',{exact:true}).waitFor()
      await change({listFails:true})
      await page.evaluate(()=>(window as any).legacyChanged())
      await page.getByRole('alert').waitFor()
      assert.equal(await page.getByText('旧海报',{exact:true}).count(),0)
      await change({listFails:false})
      await page.evaluate(()=>(window as any).legacyChanged())
      await page.getByText('旧海报',{exact:true}).waitFor()
      assert.equal(await page.getByRole('alert').count(),0)
    }
    await button('关闭旧库').click()
    await page.waitForFunction(()=>(window as any).fixture63.closed===1)
    assert.equal((await state()).opened,false)
    assert.equal(await button('取回原件副本').count(),0)
  }))
}

await test('offline model status cannot masquerade as unconfigured or authorize an action',()=>mount(async page=>{
  const {button,link,state,change}=controls(page)
  await button('AI 与模型').click()
  await link('本地模型与 OCR').click()
  const vision=page.getByRole('region',{name:'本地视觉模型管理'})
  const retrieval=page.getByRole('region',{name:'本地图文检索模型'})
  for(const panel of [vision,retrieval]){
    await panel.getByRole('alert').filter({hasText:/暂.*读取|暂.*不可读/}).waitFor()
    assert.doesNotMatch(await panel.innerText(),/private|尚未选择可信运行环境|尚未选择模型|cpu|模型已卸载/i)
  }
  assert.deepEqual((await state()).modelActions,[])
  await change({modelsFail:false})
  await button('重新读取模型状态').click()
  await button('重新读取检索状态').click()
  await vision.getByText(/尚未选择模型/).waitFor()
  await retrieval.getByText(/尚未选择可信运行环境/).waitFor()
  assert.doesNotMatch(await vision.innerText(),/旧模型的测量|4.00 GiB/)
  await page.getByText('DAM 发布签名目录（高级）',{exact:true}).click()
  await page.getByRole('region',{name:'本地 OCR 环境'}).getByText(/尚未就绪/).waitFor()
  assert.deepEqual((await state()).modelActions,[])
}))
