import assert from 'node:assert/strict'
import {test} from 'node:test'
import {withLibraryRoute} from './test-support/library-route'

for(const reason of ['freeze','offline','expired'] as const){
  await test('background reads stop during '+reason+' and resume on confirmation',()=>withLibraryRoute(async page=>{
    page.setDefaultTimeout(5000)
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    await button('查看 Blue poster').waitFor()
    await page.evaluate(()=>{
      const w=window as any
      const client=w.damClient
      const read=client.retrieval.coverage
      const calls=w.reads={auth:0,drafts:0,coverage:0,expired:false}
      client.aiConnections={activeLogins:async()=>{calls.auth++;return []}}
      client.drafts.list=async()=>{calls.drafts++;return []}
      client.retrieval.coverage=async()=>{
        calls.coverage++
        if(calls.expired)throw Error('RETRIEVAL_SCOPE_EXPIRED')
        return read()
      }
    })
    await button('查找方式与检索筛选').click()
    await page.locator('.retrieval-search-controls summary').click()
    const read=()=>page.evaluate(()=>({...((window as any).reads)}))
    if(reason==='expired'){
      await page.evaluate(()=>{(window as any).reads.expired=true})
      await button('刷新图文覆盖').click()
      await page.locator('.retrieval-search-controls [role="alert"]').waitFor()
    }else{
      await page.evaluate(async reason=>{
        const events=(window as any).__libraryQA.qa.listeners
        await events.drafts()
        if(reason==='freeze')await events.flush({id:'pause',freeze:true})
        else await events.connection({connected:false,reconciling:true})
      },reason)
    }
    const before=await read()
    await page.waitForTimeout(3250)
    if(reason==='expired'){
      assert.equal((await read()).coverage,before.coverage)
      await page.evaluate(()=>{(window as any).reads.expired=false})
      await button('刷新图文覆盖').click()
      await page.locator('.retrieval-search-controls [role="alert"]').waitFor({state:'hidden'})
      assert.equal((await read()).coverage,before.coverage+1)
    }else{
      assert.deepEqual(await read(),before)
      await page.evaluate(reason=>{
        const events=(window as any).__libraryQA.qa.listeners
        return reason==='freeze'?events.transition({frozen:false}):events.connection({connected:true,reconciling:false})
      },reason)
      await page.waitForFunction(before=>{
        const {auth,drafts,coverage}=(window as any).reads
        return auth>before.auth && drafts>before.drafts && coverage>before.coverage
      },before,{timeout:4000})
    }
  },{withSmartFilters:true}))
}

for(const next of [{state:'closed'}, {state:'ready', identity:'qa-library', generation:'reopened'}]){
  await test('thaw before React navigation skips old coverage when library is '+next.state,()=>withLibraryRoute(async page=>{
    await page.getByRole('button',{name:'查看 Blue poster'}).waitFor()
    const calls=await page.evaluate(async projection=>{
      const w=window as any
      const qa=w.__libraryQA.qa
      await qa.listeners.flush({id:'close',freeze:true})
      qa.projection=projection
      let coverage=0
      const read=w.damClient.retrieval.coverage
      w.damClient.retrieval.coverage=async()=>{coverage++;return read()}
      await qa.listeners.transition({frozen:false})
      await new Promise(resolve=>setTimeout(resolve,0))
      return coverage
    },next)
    assert.equal(calls,0)
  },{withSmartFilters:true}))
}
