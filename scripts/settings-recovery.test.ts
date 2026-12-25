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
      localInference:{read:async()=>({supported:true,state:'absent',inUse:false,connected:false,phase:null,doneBytes:0,totalBytes:3e9,error:null}),onChanged:()=>()=>{}},
      inferenceHost:{read:async()=>({configured:false,address:null,state:'unconfigured',models:[],checkedAt:null}),onChanged:()=>()=>{}},
      assistant:undefined,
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
},{withSettings:true,withSmartFilters:true})

const controls=(page:Page)=>({
  button:(name:string)=>page.getByRole('button',{name,exact:true}),
  link:(name:string)=>page.getByRole('link',{name,exact:true}),
  state:()=>page.evaluate(()=>(window as any).fixture63),
  change:(values:object)=>page.evaluate(v=>{Object.assign((window as any).fixture63,v)},values)
})

await test('new connection input survives a cancelled navigation on settings links and sections',()=>mount(async page=>{
  const {button,link}=controls(page)
  await button('AI').click()
  await button('连接本机服务').click()
  const input=page.getByRole('textbox',{name:'连接名称'})
  await input.fill('未完成的本机连接')
  for(const target of [button('资料库'),button('通用'),link('返回素材工作区')]){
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
  await button('通用').click()
  await page.getByRole('dialog').getByRole('button',{name:/放弃/}).click()
  await button('AI').click()
  assert.equal(await input.count(),0)
}))

await test('first successful resource read populates actual policy, a peer change blocks write until handled',()=>mount(async page=>{
  const {button,link,state,change}=controls(page)
  await button('AI').click()
  await page.getByText('高级',{exact:true}).click()
  await page.getByText('资源限制',{exact:true}).click()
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
  await area.getByText(/已检查.*当前策略/).waitFor()
  assert.ok(await save.isDisabled())
  assert.equal(await area.getByRole('alert').count(),0)
  await change({policy:{mode:'accelerated',reserveFraction:0.45}})
  await page.waitForFunction(()=>document.querySelector<HTMLSelectElement>('[aria-label="运行策略"]')?.value==='accelerated')
  assert.equal(await area.getByText(/已检查.*当前策略|资源策略已保存/).count(),0)
  assert.equal((await state()).writes.length,2)
}))

await test('diagnostics show unknown on failure and confirmed empty only after a successful read',()=>mount(async page=>{
  const {button,link,change}=controls(page)
  await button('AI').click()
  await page.getByText('高级',{exact:true}).click()
  await page.getByText('运行诊断',{exact:true}).click()
  const section=page.getByRole('region',{name:'实际任务阶段诊断'})
  await section.getByRole('alert').waitFor()
  assert.doesNotMatch(await section.innerText(),/尚无本次|暂无本地|private/)
  await change({diagnosticsFails:false})
  await button('刷新诊断').click()
  await section.getByText(/尚无本次/).waitFor()
  assert.match(await section.innerText(),/暂无本地/)
  assert.equal(await section.getByRole('alert').count(),0)
}))

for(const failure of ['list','inspect']){
  await test('confirmed read-only legacy library can still be closed after '+failure+' fails',()=>mount(async page=>{
    const {button,state,change}=controls(page)
    await button('资料库').click()
    await page.getByRole('link',{name:'找回旧素材'}).click()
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

await test('retired model controls stay absent and OCR settings remain available offline',()=>mount(async page=>{
  const {button,state}=controls(page)
  await button('AI').click()
  await page.getByText('高级',{exact:true}).click()
  assert.doesNotMatch(await page.locator('body').innerText(),/签名目录|本地视觉模型管理|本地图文检索模型/)
  await page.getByText('本机文字识别',{exact:true}).click()
  await page.getByRole('region',{name:'本地 OCR 环境'}).getByText(/尚未就绪/).waitFor()
  assert.deepEqual((await state()).modelActions,[])
}))

type OpenSettingsDraft = { page:Page; plan: ReturnType<Page['getByRole']> }
const openBackground=(exercise:(ctx:OpenSettingsDraft)=>Promise<void>)=>mount(async page=>{
  const {button,link,change}=controls(page)
  await change({unavailable:false})
  await page.evaluate(()=>{
    const w=window as any
    const policy={enabled:false,revision:0,dailyCallLimit:24,rules:[]}
    const view={sessionToken:'t',policy:{enabled:false,revision:0,capabilities:{tags:true,caption:true,ocr:true}},
      execution:{policy,budgetUsed:0,items:[]},canConfigure:true,resourceReasons:[],availableMemoryMiB:null,intents:[],counts:[]}
    w.damClient.visualAi={backends:async()=>({ok:true,value:[{id:'here',name:'合成服务',defaultModel:'given',location:'local'}]})}
    w.damClient.backgroundAnalysis={
      read:async()=>({ok:true,value:structuredClone(view)}),
      prepareExecution:async()=>({ok:true,value:{receipt:'one',notice:'标签 · 本机 · 已选模型与处理范围。'.repeat(6)}}),
      discard:async()=>({ok:true}),confirmExecution:async()=>({ok:false,error:'模型已变化，请再次核对。'}),
      prepare:async()=>({ok:true,value:{receipt:'two',notice:'只收集计划，处理范围不变。'}})
    }
  })
  await button('AI').click()
  await page.getByText('高级',{exact:true}).click()
  await page.getByText('后台记录与规则',{exact:true}).click()
  const plan=page.getByRole('region',{name:'后台基础分析计划'})
  await plan.getByRole('button',{name:'查看执行范围'}).waitFor()
  await exercise({page,plan})
})
const editAutomatic=async ({page,plan}:OpenSettingsDraft)=>{
  await plan.getByRole('checkbox',{name:'自动分析新入库素材'}).check()
  await plan.getByRole('checkbox',{name:'标签',exact:true}).check()
  await plan.getByRole('combobox',{name:'后台模型服务'}).selectOption('here')
  await page.getByRole('textbox',{name:'后台模型名称'}).fill('my-chosen-model')
}
await test('background rule review is reachable, fully readable and safe to cancel from the keyboard',()=>openBackground(async ctx=>{
  const {page,plan}=ctx
  const {button}=controls(page)
  await editAutomatic(ctx)
  const trigger=button('查看执行范围')
  for(const [width,height] of [[1280,832],[720,620],[560,600]]){
    await page.setViewportSize({width,height})
    await trigger.press('Enter')
    const confirm=plan.getByRole('region',{name:'确认后台持续执行'})
    await confirm.waitFor()
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    assert.ok(await confirm.evaluate(el=>{
      const r=el.getBoundingClientRect()
      if(r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth)return false
      for(const y of [r.top+6,r.top+r.height/2,r.bottom-6]){
        const top=document.elementFromPoint(r.left+20,y)
        if(!top||!el.contains(top))return false
      }
      return true
    }),width+'px: disclosure and controls must not sit beneath the other settings bars')
    assert.equal(await button('保存偏好').count(),0,'The path preference control belongs to the library page')
    assert.ok(await confirm.getByRole('button',{name:'取消',exact:true}).evaluate(el=>el===document.activeElement))
    await page.keyboard.press('Tab')
    assert.ok(await button('确认保存持续规则').evaluate(el=>el===document.activeElement))
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    await confirm.waitFor({state:'hidden'})
    assert.ok(await trigger.evaluate(el=>el===document.activeElement))
  }
  await trigger.press('Enter')
  await button('确认保存持续规则').click()
  await plan.getByRole('alert').waitFor()
  assert.ok(await trigger.evaluate(el=>el===document.activeElement))
  assert.equal(await plan.getByRole('textbox',{name:'后台模型名称'}).inputValue(),'my-chosen-model')
}))

await test('pending rule options and a collection decision cannot be lost on settings navigation or back',()=>openBackground(async ctx=>{
  const {page,plan}=ctx
  const {link,button}=controls(page)
  await editAutomatic(ctx)
  const leave=page.getByRole('dialog',{name:/未保存/})
  await link('返回素材工作区').click()
  await leave.waitFor()
  await page.keyboard.press('Escape')
  await leave.waitFor({state:'hidden'})
  assert.equal(await plan.getByRole('textbox',{name:'后台模型名称'}).inputValue(),'my-chosen-model')
  await button('通用').click()
  await leave.getByRole('button',{name:/放弃/}).click()
  await button('AI').click()
  await page.getByText('高级',{exact:true}).click()
  await page.getByText('后台记录与规则',{exact:true}).click()
  await plan.getByRole('checkbox',{name:'收集新素材分析计划'}).check()
  await button('保存新素材计划设置').click()
  const review=plan.getByRole('region',{name:'确认后台计划设置'})
  await review.waitFor()
  await page.goBack()
  await leave.waitFor()
  await page.keyboard.press('Escape')
  await leave.waitFor({state:'hidden'})
  assert.ok(await review.isVisible())
  assert.ok(await plan.getByRole('checkbox',{name:'收集新素材分析计划'}).isChecked())
}))

await test('one connection action, immediate owner-only automation, and explicit consent for a retained external rule',()=>mount(async page=>{
  await page.evaluate(()=>{
    const w=window as any,s=w.fixture63
    Object.assign(s,{events:[],own:true})
    const view:any={policy:{revision:0,enabled:false},execution:{policy:{enabled:false,revision:0,
      // What a new library really returns: every rule present and off.
      rules:['tags','caption','ocr'].map(capability=>({capability,enabled:false}))}},counts:[],sessionToken:'t',canConfigure:true}
    let changes:any
    const settings=w.damClient.settingsLoad
    Object.assign(w.damClient,{
      settingsLoad:async()=>({...await settings(),aiTaskModels:s.connected?{tags:{backendId:'dam-inference-host',model:'minicpm-v-4.7-1b'}}:{}}),
      retrieval:{coverage:async()=>null},
      inferenceHost:{
        read:async()=>({configured:Boolean(s.connected),state:s.connected?'online':'unconfigured',models:[]}),
        onChanged:()=>()=>{},
        review:async()=>{s.events.push('check');return {receipt:'once'}},
        confirm:async(receipt:string)=>{s.connected=true;s.events.push(receipt);return w.damClient.inferenceHost.read()}
      },
      backgroundAnalysis:{
        read:async()=>({ok:true,value:structuredClone(view)}),
        prepareExecution:async(input:any)=>{
          changes=input;s.events.push('prepare')
          return {ok:true,value:{ownerHostOnly:s.own,receipt:'rule',requiresUpgrade:false,notice:'将发送预览到云服务'}}
        },
        discard:async()=>{s.events.push('discard')},
        confirmExecution:async()=>{
          s.events.push('run')
          view.policy.enabled=changes.enabled
          view.policy.revision++
          view.execution.policy={...view.policy,rules:Object.entries(changes.capabilities).map(([capability,enabled])=>({capability,enabled}))}
          return {ok:true,value:structuredClone(view)}
        }
      }
    })
  })
  const {button,state,change}=controls(page)
  await button('AI').click()
  await page.getByLabel('主机地址').fill('127.0.0.1:18080')
  await page.getByLabel('访问密钥').fill('synthetic-input')
  await button('连接').click()
  const toggle=(name:string)=>page.getByRole('switch',{name,exact:true})
  const approve=page.getByRole('region',{name:'确认自动整理'})
  await toggle('自动整理素材').click()
  await toggle('画面文字').click()
  assert.ok(!await toggle('画面文字').isChecked())
  assert.deepEqual((await state()).events,['check','once','prepare','run','prepare','run'])
  await change({own:false})
  await toggle('画面文字').click()
  await approve.waitFor()
  assert.equal((await state()).events.at(-1),'prepare')
  await approve.getByRole('button',{name:'取消'}).click()
  assert.ok(!await toggle('画面文字').isChecked())
  assert.equal((await state()).events.at(-1),'discard')
  await toggle('画面文字').click()
  await approve.getByRole('button',{name:'开始自动整理'}).click()
  assert.deepEqual((await state()).events.slice(-4),['prepare','discard','prepare','run'])
  await toggle('自动整理素材').click()
  assert.ok(!await toggle('自动整理素材').isChecked())
  assert.equal(await approve.count(),0)
}))

await test('old addresses reach the current section without restoring tabs or the dashboard',()=>mount(async page=>{
  for (const [from,to] of [['/ai-console','/settings/ai'],['/settings/ai/connections','/settings/ai'],
    ['/settings/ai/task-models','/settings/ai?section=tasks'],['/ai/diagnostics','/settings/ai?section=diagnostics'],
    ['/model-library','/settings/ai?section=local'],['/dashboard','/library'],['/settings/overview','/library']]) {
    await page.evaluate(path=>{location.hash=path},from)
    await page.waitForFunction(path=>location.hash==='#'+path,to)
    if (to.includes('?')) {
      const target=page.locator('details[data-section="'+to.split('=')[1]+'"]')
      await target.locator('summary').first().waitFor()
      assert.ok(await target.evaluate(el=>el.hasAttribute('open')))
    }
    if (to==='/library') await page.getByRole('link',{name:'打开设置'}).waitFor()
    else await page.getByRole('region',{name:'推理主机'}).waitFor()
    assert.equal(await page.locator('.ai-section-tabs').count(),0)
  }
}))

await test('removing a cloud service can be cancelled or restored without its old credentials',()=>mount(async page=>{
  await page.evaluate(()=>{
    const w=window as any
    let backends=[{id:'cloud-1',name:'测试云服务',enabled:true,transport:'pi',type:'openai-compatible',providerKind:'openai-compatible',
      processingLocation:'external-service',baseUrl:'https://example.invalid/v1',defaultModel:'fixture',authMode:'api-key',capabilities:{vision:true},
      credentialRef:'fixture-ref',credentialRevision:1}]
    w.fixture63.removals=0
    Object.assign(w.damClient,{
      aiConnections:{credentialStatus:async()=>({configured:true})},
      aiBackendList:async()=>structuredClone(backends),
      aiBackendDelete:async()=>{w.fixture63.removals++;backends=[];return []},
      aiBackendSave:async(input:any)=>{w.fixture63.restored=input;backends=[input];return backends}
    })
  })
  const {button,state}=controls(page)
  await button('AI').click()
  await page.getByRole('button',{name:/测试云服务/}).click()
  page.once('dialog',d=>d.dismiss())
  await button('移除连接').click()
  assert.equal((await state()).removals,0)
  page.once('dialog',d=>d.accept())
  await button('移除连接').click()
  await button('恢复设置').click()
  assert.equal((await state()).removals,1)
  assert.equal(await page.getByLabel('API Key',{exact:true}).inputValue(),'')
  await button('保存连接').click()
  const restored=(await state()).restored
  assert.equal(restored.name,'测试云服务')
  assert.equal(restored.defaultModel,'fixture')
  assert.notEqual(restored.id,'cloud-1')
  assert.equal(restored.credentialRef,undefined)
  assert.equal(restored.credentialRevision,undefined)
}))
