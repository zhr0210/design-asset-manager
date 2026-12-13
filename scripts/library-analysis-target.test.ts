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
    w.damClient.assetCard.updateDraft=async(input:unknown)=>{qa.writes.push(input);return {ok:true,state:null}}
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
  await page.getByText('AI 分析与提示词反推',{exact:true}).click()
  const panel=page.getByRole('region',{name:'AI 分析与反推'})
  const apply=panel.getByRole('button',{name:/追加到现有草稿|采用为提示词草稿/})
  await panel.getByText('fixture-red caption',{exact:true}).waitFor()
  await apply.click()
  const first=await drafts()
  assert.deepEqual(first.prompts,{'fixture-blue':'A private note','fixture-red':'B existing draft\n\nfixture-red idea'},
    'The selected asset owns both the existing text and the generated prompt')
  assert.deepEqual(first.writes.map((w:any)=>w.assetId),['fixture-red'])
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
  assert.ok(!(await panel.innerText()).includes('fixture-red caption'))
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
  await panel.getByText('fixture-blue caption',{exact:true}).waitFor()
  await page.evaluate(()=>(window as any).__libraryQA.release())
  await apply.click()
  const final=await drafts()
  assert.deepEqual(final.prompts,{'fixture-blue':'A private note\n\nfixture-blue idea','fixture-red':'B existing draft\n\nfixture-red idea'})
  assert.deepEqual(final.writes.map((w:any)=>w.assetId),['fixture-red','fixture-blue'])
  assert.ok(!JSON.stringify(final.writes[1]).includes('B existing draft'))
  await page.evaluate(()=>{(window as any).__libraryQA.view.setState({prompts:{'fixture-blue':'A'.repeat(31999)}})})
  await panel.getByRole('alert').filter({hasText:/上限|过长/}).waitFor()
  assert.ok(await apply.count()===0 || await apply.isDisabled())
  assert.equal((await drafts()).writes.length,2)
  console.log('PASS single prompt stays with selected asset and revision across selection and late replies')
})
