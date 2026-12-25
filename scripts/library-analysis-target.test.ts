import assert from 'node:assert/strict'
import {withLibraryRoute} from './test-support/library-route'

await withLibraryRoute(async page=>{
  page.setDefaultTimeout(4100)
  const inspect=page.getByRole('button',{name:'查看 Blue poster',exact:true})
  const red=page.getByRole('checkbox',{name:'选择 Red cover',exact:true})
  const blue=page.getByRole('checkbox',{name:'选择 Blue poster',exact:true})
  await inspect.waitFor()
  await page.evaluate(()=>{
    const w=window as any
    const qa=w.__libraryQA
    qa.writes=[]
    qa.view.setState({prompts:{'fixture-blue':'A private note','fixture-red':'B existing draft'}})
    qa.mode='current'
    w.damClient.visualAi.results=async({assetId}:any)=>{
      const mode=qa.mode
      if (mode==='delay') await new Promise(r=>{qa.release=r})
      const owner=mode==='wrong-id'?'fixture-red':assetId
      const result={assetId:owner,id:'tip-'+owner,assetRevision:mode==='stale'?'rev:old':'rev:1',
        model:'Test',purpose:'reverse',createdAt:'2026-12-11T00:00:00.000Z',
        output:{caption:owner+' caption',prompt:owner+' idea',tags:[],ocrText:''}}
      return {ok:true,value:[result]}
    }
  })
  const drafts=()=>page.evaluate(()=>{const {view,writes}=(window as any).__libraryQA
    return {prompts:view.getState().prompts,writes}})
  await red.check()
  await inspect.click()
  const panel=page.getByRole('region',{name:'提示词反推'})
  const apply=panel.getByRole('button',{name:/追加到现有草稿|采用为提示词草稿/})
  await panel.getByText('fixture-red idea',{exact:true}).waitFor()
  await apply.click()
  const first=await drafts()
  assert.deepEqual(first.prompts,{'fixture-blue':'A private note','fixture-red':'B existing draft\n\nfixture-red idea'},
    'The selected asset owns both the existing text and the generated prompt')
  assert.ok(!JSON.stringify(first.writes).includes('A private note'))
  assert.match(await panel.innerText(),/Red cover/)
  await blue.check()
  await apply.waitFor({state:'hidden'})
  assert.deepEqual(await drafts(),first)
  const mode=(value:string)=>page.evaluate(v=>{(window as any).__libraryQA.mode=v},value)
  await mode('wrong-id')
  await red.uncheck()
  await panel.getByRole('alert').filter({hasText:/核对|不匹配|变化/}).waitFor()
  assert.equal(await apply.count(),0)
  assert.ok(!(await panel.innerText()).includes('fixture-red idea'))
  await red.check()
  await mode('stale')
  await red.uncheck()
  await panel.getByRole('alert').filter({hasText:/核对|不匹配|变化/}).waitFor()
  assert.equal(await apply.count(),0)
  await red.check()
  await mode('delay')
  await blue.uncheck()
  await page.waitForFunction(()=>!!(window as any).__libraryQA.release)
  await mode('current')
  await red.uncheck()
  await panel.getByText('fixture-blue idea',{exact:true}).waitFor()
  await page.evaluate(()=>(window as any).__libraryQA.release())
  await apply.click()
  const final=await drafts()
  assert.deepEqual(final.prompts,{'fixture-blue':'A private note\n\nfixture-blue idea','fixture-red':'B existing draft\n\nfixture-red idea'})
  await page.evaluate(()=>{(window as any).__libraryQA.view.setState({prompts:{'fixture-blue':'A'.repeat(31999)}})})
  await panel.getByRole('alert').filter({hasText:/上限|过长/}).waitFor()
  assert.ok(await apply.count()===0 || await apply.isDisabled())
  console.log('PASS single prompt stays with selected asset and revision across selection and late replies')
})

await withLibraryRoute(async page=>{
  page.setDefaultTimeout(4500)
  const panel=page.getByRole('region',{name:'画面描述',exact:true})
  await page.getByRole('button',{name:'查看 Blue poster',exact:true}).click()
  await page.evaluate(()=>{
    const w=window as any
    const q=w.__libraryQA
    q.changes=[]
    w.damClient.updateAssetCaption=async(id:string,text:string,expected:string)=>{
      const row=q.qa.rows.find((item:any)=>item.id===id)
      q.changes.push({id,text,expected})
      if(q.changes.length===1)row.ai_caption='Other client'
      if(expected!==row.ai_caption)return {success:false,error:'描述已变化'}
      row.ai_caption=text
      return {success:true}
    }
  })
  await panel.getByRole('button',{name:'编辑描述'}).click()
  const field=panel.getByRole('textbox',{name:'素材描述'})
  await field.fill('Local draft')
  await field.press('Tab')
  await panel.getByText('描述已在另一界面变化。你的输入仍保留。').waitFor()
  assert.equal(await field.inputValue(),'Local draft')
  await field.press('Meta+Enter')
  const state=()=>page.evaluate(()=>{
    const q=(window as any).__libraryQA
    return {writes:q.changes,caption:q.qa.rows.find((r:any)=>r.id==='fixture-blue').ai_caption}
  })
  assert.deepEqual(await state(),{caption:'Other client',writes:[
    {id:'fixture-blue',text:'Local draft',expected:'Blue fixture caption'}
  ]})
  await panel.getByRole('button',{name:'保留我的输入，继续编辑'}).click()
  await field.press('Meta+Enter')
  await panel.getByText('已保存',{exact:true}).waitFor()
  assert.equal((await state()).caption,'Local draft')
  await panel.getByRole('button',{name:'撤销',exact:true}).click()
  await panel.getByText('Other client',{exact:true}).waitFor()
  assert.deepEqual((await state()).writes.slice(1),[
    {id:'fixture-blue',text:'Local draft',expected:'Other client'},
    {id:'fixture-blue',text:'Other client',expected:'Local draft'}
  ])
  console.log('PASS caption conflict retains both texts and undo restores the acknowledged peer edit')
})
