import assert from 'node:assert/strict'
import {withLibraryRoute} from './test-support/library-route'
import {nearestP95} from './test-support/retrieval-experiment'

const delays={text:24,warm:224,cold:680}
type Arm='A'|'B'
type Trigger='enter'|'wait'
type Sample={dispatch:number;first:number;final:number;postDispatch:number;firstId:string;finalId:string}
const queries=Array.from({length:31},(_,i)=>(['潮汐','Pier','七月 poster'][i%3])+'-'+String(i).padStart(2,'0'))
const assets=queries.flatMap((query,i)=>['exact','related'].map((kind,j)=>({
  id:kind+'-'+i+'-card',title:j===0?query:'海边 '+i,file_name:kind+'-'+i+'.svg',
  thumbnail_path:'/media/active/'+kind+'-'+i+'.svg',width:320,height:200,file_type:'SVG',ai_caption:''
})))
function summarize(rows:Sample[]){
  const p95=(field:'first'|'dispatch'|'final'|'postDispatch')=>Math.round(nearestP95(rows.map(row=>row[field])))
  return {n:rows.length,dispatch:p95('dispatch'),first:p95('first'),final:p95('final'),postDispatch:p95('postDispatch'),
    topChanged:rows.filter(row=>row.firstId!==row.finalId).length}
}
async function run(arm:Arm,trigger:Trigger){
  const rows:Sample[]=[]
  await withLibraryRoute(async page=>{
    page.setDefaultTimeout(6500)
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    await button('查看 '+queries[0]).waitFor()
    await button('查找方式与检索筛选').click()
    await page.getByRole('combobox',{name:'素材查找方式'}).selectOption('hybrid')
    await button('收起检索设置').click()
    await page.evaluate(({arm,queries,delays})=>{
      const w=window as any,api=w.damClient,run=api.retrieval.query,text=api.searchAssetsPage
      const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
      w.__libraryQA.textFirst=arm==='B'
      document.addEventListener('input',event=>{
        if(!(event.target instanceof HTMLInputElement))return
        const input=event.target.value,i=queries.indexOf(input)
        if(i<0)return
        const start=performance.now()
        const state=w.trial={input,start,lexical:0,hybrid:0} as any
        const frame=()=>{
          if(w.trial!==state)return
          const button=document.querySelector<HTMLButtonElement>('article button.lc-card-open')
          const image=button?.querySelector('img')
          const status=document.querySelector('.library-search-status')?.textContent??''
          const id=button?.closest('article')?.getAttribute('data-asset-id')
          if(state.dispatch&&button&&!button.disabled&&image?.complete&&image.naturalWidth&&
            (id==='exact-'+i+'-card'||id==='related-'+i+'-card')){
            const box=button.getBoundingClientRect()
            const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)
            if(button.contains(hit)){
              const now=performance.now()-start
              state.first??=now
              state.firstId??=id
              if(status.includes('已显示 2/2')&&id==='related-'+i+'-card'){
                state.final=now
                state.finalId=id
                state.postDispatch=now-state.dispatch
                return
              }
            }
          }
          requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      },true)
      const explain=(match:any,exact:boolean)=>({...match,explanation:{lane:exact?'lexical':'hybrid',evidence:[exact?
        {kind:'title',match:'exact',label:'标题：'+match.asset.title}:
        {kind:'semantic',match:'vector',label:'画面含义 · 合成样本'}]}})
      api.searchAssetsPage=async(request:any)=>{
        if(!request.query)return text(request)
        w.trial.lexical++
        await pause(delays.text)
        const page=await text(request)
        return {...page,matches:page.matches.map((match:any)=>explain(match,true))}
      }
      api.retrieval.query=async(request:any)=>{
        const trial=w.trial
        if(request.mode!=='hybrid'||trial.input!==request.query)throw Error('Unexpected delivery request')
        trial.hybrid++
        trial.dispatch=performance.now()-trial.start
        const i=queries.indexOf(request.query)
        await pause(i===0?delays.cold:delays.warm)
        const page=await run(request)
        const matches=[explain(page.matches[2*i+1],false),explain(page.matches[2*i],true)]
        return {...page,matches,total:2,notice:'合成图文结果'}
      }
    },{arm,queries,delays})
    const search=page.getByRole('textbox',{name:'搜索素材'})
    for(const query of queries){
      await search.fill(query)
      if(trigger==='enter')await search.press('Enter')
      await page.waitForFunction(input=>{
        const trial=(window as any).trial
        return trial?.input===input&&trial.final!==undefined
      },query).catch(async error=>{
        console.error(await page.evaluate(()=>({trial:(window as any).trial,status:document.querySelector('.library-search-status')?.textContent,
          first:document.querySelector('article .lc-card-open')?.outerHTML.slice(0,400)})))
        throw error
      })
      const row=await page.evaluate(()=>(window as any).trial)
      assert.equal(row.hybrid,1)
      assert.equal(row.lexical,arm==='B'?1:0)
      assert.equal(row.firstId,(arm==='A'?'related':'exact')+'-'+rows.length+'-card')
      assert.equal(row.finalId,'related-'+rows.length+'-card')
      assert.deepEqual(await page.getByRole('article').evaluateAll(items=>items.map(x=>x.getAttribute('data-asset-id'))),
        ['related-'+rows.length+'-card','exact-'+rows.length+'-card'])
      rows.push(row)
    }
  },{withSmartFilters:true,assets,compareDelivery:true,media:async route=>{
    const name=new URL(route.request().url()).pathname.split('/').pop()!
    assert.match(name,/^(exact|related)-[0-9]+\.svg$/)
    await route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#d4ecfd"/><text x="18" y="60" font-size="28">'+name+'</text></svg>'})
  }})
  assert.equal(rows.length,31)
  return {arm,trigger,cold:summarize(rows.slice(0,1)),warm:summarize(rows.slice(1))}
}

console.log(JSON.stringify({trial:'07',controlled:true,delays}))
const orders=['A','A','A','AB','BA','AB','BA','AB','BA']
for(const trigger of ['enter','wait'] as const){
  const series=[]
  for(const [index,order] of orders.entries()){
    for(const arm of order){
      const result=await run(arm as Arm,trigger)
      console.log(JSON.stringify({round:index+1,...result}))
      series.push(result)
    }
  }
  const baseline=series.slice(0,3).map(r=>r.warm.first)
  console.log(JSON.stringify({trigger,baselineSpread:Math.max(...baseline)-Math.min(...baseline)}))
}
