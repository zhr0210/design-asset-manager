import assert from 'node:assert/strict'
import {withLibraryRoute} from './test-support/library-route'

await withLibraryRoute(async page=>{
  page.setDefaultTimeout(3800)
  await page.locator('#asset-card-open-fixture-blue').waitFor()
  await page.evaluate(()=>{
    const state=(window as any).__usage={
      reads:[] as any[], writes:[] as any[], failure:'after', receipts:new Map(),
      blue:{assetId:'fixture-blue',assetRevision:'rev:1',schemaVersion:17,sessionToken:'session:usage',
        revision:0,entry:null,sourceGeneration:'sha256:'+'b'.repeat(64),
        evidence:{checked:true,exif:{author:'Studio 09',copyright:'Studio 09 ©'},xmp:{author:'Alice',source:'码头',terms:'仅样稿',version:'六月版'}}},
      red:{assetId:'fixture-red',assetRevision:'rev:1',schemaVersion:18,sessionToken:'session:usage',
        revision:1,entry:null,problem:'记录版本无法读取，请使用兼容的应用。',sourceGeneration:'sha256:'+'c'.repeat(64),
        evidence:{checked:false,problem:'无法核对当前原件。'}}
    }
    const api=(window as any).damClient.library
    api.assetUsage=async(input:any)=>{
      state.reads.push(input)
      if(state.failure==='read')return {success:false,error:'当前无法读取使用说明。'}
      const value=input.assetId==='fixture-blue'?state.blue:state.red
      return {success:true,value:structuredClone({...value,receipt:state.receipts.get(input.requestId)})}
    }
    api.saveAssetUsage=async(input:any)=>{
      state.writes.push(input)
      if(state.failure==='before'){state.failure='';throw Error('Interrupted')}
      if(input.expectedRevision!==state.blue.revision)return{success:false,code:'asset-usage-conflict',error:'使用说明已变化，请核对其他位置的修改。'}
      Object.assign(state.blue,{entry:input.entry,revision:state.blue.revision+1,schemaVersion:18})
      const receipt={requestId:input.requestId,revision:state.blue.revision}
      state.receipts.set(input.requestId,receipt)
      if(state.failure==='after'){state.failure='';throw Error('Interrupted')}
      return {success:true,value:structuredClone({...state.blue,receipt})}
    }
  })
  const panel=page.getByRole('region',{name:'素材详细分析'})
  const summary=panel.getByText('来源与使用条件',{exact:true})
  const button=(name:string)=>panel.getByRole('button',{name,exact:true})
  const field=(name:string)=>panel.getByRole('textbox',{name,exact:true})
  const open=async(color:string)=>{
    await page.locator('#asset-card-open-fixture-'+color).press('Enter')
    await panel.getByText('更多',{exact:true}).click()
    await summary.waitFor()
    if(!await summary.evaluate(s=>s.closest('details')?.open))await summary.click()
  }
  const writes=()=>page.evaluate(()=>(window as any).__usage.writes)
  const save=button('保存使用说明'),author=field('记录作者')
  await open('blue')
  await panel.getByText(/Studio 09/).first().waitFor()
  await panel.getByText(/仅样稿/).first().waitFor()
  await panel.getByText(/文件.*不一致|文件.*冲突/).first().waitFor()
  await panel.getByText(/待确认/).first().waitFor()
  assert.deepEqual(await writes(),[])
  await button('编辑使用说明').click()
  assert.equal(await author.inputValue(),'')
  await author.fill('Alice')
  await field('记录来源').fill('委托 07')
  await field('记录版本').fill('七月终稿')
  await field('使用范围').fill('仅限内部展示')
  await field('检查依据').fill('内部合同 07')
  await panel.getByLabel('有效期至',{exact:true}).fill('2024-02-29')
  await panel.getByRole('checkbox',{name:/已按依据确认/}).check()
  const upgrade=panel.getByRole('checkbox',{name:/备份并升级/})
  assert.equal(await upgrade.isChecked(),false)
  assert.equal(await save.isDisabled(),true)
  await upgrade.check()
  await save.click()
  await button('确认说明保存结果').waitFor()
  const [first]=await writes()
  assert.equal(first.assetId,'fixture-blue')
  assert.equal(first.assetRevision,'rev:1')
  assert.equal(first.expectedRevision,0)
  assert.equal(first.entry.basis,'内部合同 07')
  assert.equal(first.entry.checked,true)
  assert.doesNotMatch(JSON.stringify(first),/Studio 09|仅样稿/)
  assert.equal(await author.isDisabled(),true)
  await button('关闭素材详情').click()
  await open('red')
  await panel.getByText(/记录版本无法读取/).waitFor()
  assert.doesNotMatch(await panel.innerText(),/内部合同|Studio 09/)
  assert.equal(await button('编辑使用说明').isEnabled({timeout:200}).catch(()=>false),false)
  await button('关闭素材详情').click()
  await open('blue')
  await button('确认说明保存结果').click()
  await button('编辑使用说明').waitFor()
  await panel.getByText(/已过期/).first().waitFor()
  assert.equal((await writes()).length,1)
  assert.equal(await page.evaluate(()=> (window as any).__usage.reads.some((r:any)=>r.requestId===(window as any).__usage.writes[0].requestId)),true)
  await button('编辑使用说明').click()
  await author.fill('本地名称')
  assert.equal(await panel.getByRole('checkbox',{name:/已按依据确认/}).isChecked(),false)
  await page.evaluate(()=>{
    const item=(window as any).__usage.blue
    item.revision++
    item.entry={...item.entry,author:'另一端的作者',terms:'另一端新范围'}
  })
  await save.click()
  await panel.getByText(/另一端的作者/).first().waitFor()
  await panel.getByText(/另一端新范围/).first().waitFor()
  assert.equal(await author.inputValue(),'本地名称')
  assert.equal(await save.isDisabled(),true)
  assert.equal((await writes()).length,2)
  await button('保留我的修改并合并').click()
  assert.equal(await field('使用范围').inputValue(),'另一端新范围')
  assert.equal(await author.inputValue(),'本地名称')
  await page.evaluate(()=> (window as any).__usage.failure='before')
  await save.click()
  await button('确认说明保存结果').click()
  await button('确认未保存并返回编辑').click()
  assert.equal(await author.inputValue(),'本地名称')
  assert.equal((await writes()).length,3)
  await save.click()
  await button('编辑使用说明').waitFor()
  assert.equal((await writes()).length,4)
  assert.equal((await writes())[3].expectedRevision,2)
  assert.equal(await page.evaluate(()=> (window as any).__usage.blue.entry.author),'本地名称')
  assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
  await button('编辑使用说明').click()
  await author.fill('未提交')
  await page.evaluate(()=> (window as any).__usage.failure='read')
  await button('重新读取来源').click()
  await panel.getByText('当前无法读取使用说明。').waitFor()
  assert.equal(await button('保存使用说明').isDisabled(),true)
  assert.equal(await panel.getByText('Studio 09',{exact:true}).count(),0)
  assert.equal(await author.inputValue(),'未提交')
  await page.evaluate(()=>{const f=(window as any).__usage;f.failure='';f.blue.evidence={checked:false,problem:'原件暂时不可用。'}})
  await button('重新读取来源').click()
  await panel.getByText('原件暂时不可用。').waitFor()
  assert.equal(await panel.getByRole('checkbox',{name:/已按依据确认/}).isDisabled(),true)
  assert.equal(await save.isEnabled(),true,'allow retaining an unchecked note')
  assert.equal((await writes()).length,4)
}, {withSmartFilters:true})
