import assert from 'node:assert/strict'
import {test} from 'node:test'
import {check,gate} from './test-support/retrieval-library'

await test('runtime qualification lost after dispatch falls back to a frozen lexical page with the original hard filters',()=>check(async f=>{
  const tag=await f.host().createTag({name:'版本'})
  for(const asset of f.assets)await f.host().addTagToAsset(asset.id,tag.id)
  await f.add('版本未标注')
  const input={...f.scope(),query:'版本',tagQueries:['tag:版本'],mode:'hybrid' as const,
    tagScope:'confirmed-only' as const,fields:['tags' as const],limit:1,queryId:'fallback:one'}
  f.state.beforeQuery=async()=>{throw Error('LOCAL_MODEL_CHANGED')}
  const first=await f.host().searchSemanticPage(input,'A')
  assert.equal(first.mode,'lexical-only')
  assert.equal(first.total,2)
  assert.ok(first.nextCursor)
  assert.match(first.notice!,/仅文字|仅按文字/)
  assert.match(first.notice!,/模型|运行器/)
  assert.ok(first.matches[0].explanation?.evidence.some(e=>e.kind==='tag'&&e.match==='exact'))
  f.state.beforeQuery=undefined
  const next={...input,cursor:first.nextCursor}
  await assert.rejects(f.host().searchSemanticPage(next,'B'),/CURSOR_EXPIRED/)
  await assert.rejects(f.host().searchSemanticPage({...next,query:'别的'},'A'),/CURSOR_EXPIRED/)
  const second=await f.host().searchSemanticPage(next,'A')
  assert.equal(second.mode,'lexical-only')
  assert.equal(second.nextCursor,null)
  assert.notEqual(second.matches[0].asset.id,first.matches[0].asset.id)
  assert.equal(f.state.probes.length,1)
  assert.equal((await f.host().searchSemanticPage(input,'A')).mode,'hybrid')
}))

await test('partial coverage retains exact lexical-only assets and their measured colour, with no invented vector evidence',()=>check(async f=>{
  await f.add('July')
  const input={...f.scope(),query:'July',mode:'hybrid' as const,tagScope:'confirmed-only' as const,limit:10}
  const partial=await f.host().searchSemanticPage(input)
  assert.equal(partial.coverage.indexed,2)
  assert.equal(partial.coverage.total,3)
  const exact=partial.matches.find(match=>match.asset.title==='July')
  assert.equal(exact?.explanation?.lane,'lexical')
  assert.ok(exact?.explanation?.evidence.some(e=>e.match==='exact'))
  assert.ok(!exact?.explanation?.evidence.some(e=>e.match==='vector'))
  assert.match(partial.notice!,/还有 \d+ 份图片正在整理/)
  const color={hex:'#22AAEE',minimumPercentage:95,tolerance:15}
  const filtered=await f.host().searchSemanticPage({...input,color})
  assert.deepEqual(filtered.matches.map(m=>m.asset.title),['July'])
  assert.ok(filtered.matches[0].explanation?.evidence.some(e=>e.kind==='color'))
  f.state.beforeQuery=async()=>{throw Error('RETRIEVAL_RUNTIME_BUSY')}
  const result=await f.host().searchSemanticPage({...input,color})
  assert.equal(result.mode,'lexical-only')
  assert.deepEqual(result.matches.map(m=>m.asset.title),['July'])
  assert.ok(result.matches[0].explanation?.evidence.some(e=>e.kind==='color'))
}))

await test('only hybrid ranking claims text matches, even if an image query retained a coincidental title',()=>check(async f=>{
  const red=f.assets.find(a=>a.title==='red')!
  for(const mode of ['semantic','image','hybrid'] as const){
    const result=await f.host().searchSemanticPage({...f.scope(),query:'red',mode,
      ...(mode==='image'&&{imageAssetId:red.id,imageRevision:red.revision}),tagScope:'confirmed-only',limit:2})
    const match=result.matches.find(m=>m.asset.id===red.id)!
    assert.equal(match.explanation?.lane,mode==='hybrid'?'hybrid':'semantic')
    assert.ok(match.explanation?.evidence.some(e=>e.match==='vector'))
    assert.equal(match.explanation?.evidence.some(e=>e.match==='exact'),mode==='hybrid')
    if(mode!=='hybrid')assert.doesNotMatch(result.notice??'',/精确文字命中另行保留/)
  }
}))

await test('missing model at first page keeps the lexical cursor after the runner returns',()=>check(async f=>{
  const input={...f.scope(),query:'e',mode:'semantic' as const,tagScope:'confirmed-only' as const,limit:1}
  const models=new Map(f.models)
  f.models.clear()
  const first=await f.host().searchSemanticPage(input)
  assert.equal(first.mode,'lexical-only')
  assert.equal(first.total,2)
  assert.ok(first.nextCursor)
  for(const [id,model] of models)f.models.set(id,model)
  const second=await f.host().searchSemanticPage({...input,cursor:first.nextCursor})
  assert.equal(second.mode,'lexical-only')
  assert.notEqual(second.matches[0].asset.id,first.matches[0].asset.id)
  assert.equal(f.state.probes.length,0)
}))

await test('cancellation takes priority over fallback, and a mismatched encoder never substitutes a text answer',()=>check(async f=>{
  const entered=gate(),hold=gate()
  f.state.beforeQuery=async()=>{entered.finish();await hold.wait;throw Error('RETRIEVAL_NOT_QUALIFIED')}
  const input={...f.scope(),query:'red',mode:'hybrid' as const,tagScope:'confirmed-only' as const,limit:1,queryId:'cancel:one'}
  const pending=f.host().searchSemanticPage(input)
  await entered.wait
  await f.host().cancelSemanticQuery(f.scope(),input.queryId)
  hold.finish()
  await assert.rejects(pending)
  f.state.beforeQuery=undefined
  f.state.spoof=true
  await assert.rejects(f.host().searchSemanticPage(input),/SPACE_CHANGED/)
}))

await test('a host that goes away mid-query is recoverable, malformed inputs and cancellation are not retried',()=>check(async f=>{
  for(const code of ['RETRIEVAL_HOST_UNREACHABLE','LOCAL_MODEL_CHANGED','RETRIEVAL_RUNTIME_BUSY','AI_MEMORY_WAIT']){
    f.state.beforeQuery=async()=>{throw Error(code)}
    const page=await f.query(undefined,'red')
    assert.equal(page.mode,'lexical-only')
    assert.equal(page.matches[0].asset.title,'red')
  }
  for(const code of ['RETRIEVAL_CANCELLED','RETRIEVAL_INPUT_INVALID','RETRIEVAL_SPACE_CHANGED']){
    f.state.beforeQuery=async()=>{throw Error(code)}
    await assert.rejects(f.query(undefined,'red'),new RegExp(code))
  }
}))

await test('a confirmed alias with no vector is still explained and accessible through all hybrid pages',()=>check(async f=>{
  const added=await f.add('Blue Sea 09')
  const target=added.find(asset=>asset.title==='Blue Sea 09')!
  const tag=await f.host().createTag({name:'Blue Sea poster'})
  await f.host().createTagAlias(tag.id,'Blue Sea')
  await f.host().addTagToAsset(target.id,tag.id)
  const input={...f.scope(),query:'blue sea',mode:'hybrid' as const,tagScope:'confirmed-only' as const,limit:1}
  const ids:string[]=[]
  let cursor:string|undefined
  do{
    const page=await f.host().searchSemanticPage({...input,cursor})
    for(const match of page.matches){
      ids.push(match.asset.id)
      if(match.asset.id===target.id){
        const lead=match.explanation?.evidence[0]
        assert.equal(lead?.match,'exact')
        assert.match(lead!.label,/标签别名/)
        assert.equal(match.explanation?.lane,'lexical')
      }
    }
    cursor=page.nextCursor??undefined
  }while(cursor)
  assert.equal(ids.length,3)
  assert.deepEqual(new Set(ids),new Set(added.map(asset=>asset.id)))
}))
