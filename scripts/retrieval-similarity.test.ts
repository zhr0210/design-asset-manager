import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {check,gate,old,next} from './test-support/retrieval-library'

type Fixture=Parameters<Parameters<typeof check>[0]>[0]
const request=(f:Fixture)=>({...f.scope(),query:'red',mode:'hybrid' as const,tagScope:'confirmed-only' as const,limit:80,queryId:randomUUID()})
async function context(f:Fixture,search=request(f)){
  const page=await f.host().searchSemanticPage(search,'desktop')
  assert.ok(page.similarityPageId,'the Host must bind this first page for explicit review')
  return {page,input:{search,pageId:page.similarityPageId,requestId:randomUUID()}}
}

await test('recommendations use only scoped, versioned first-page images in the serving space and never rerun the encoder',()=>check(async f=>{
  const all=await f.add('green','other one')
  await f.fill(undefined,old.spaceId)
  const allowed=all.filter(a=>['green','blue'].includes(a.title))
  const org=await f.host().readOrganization(f.scope())
  const folder=await f.host().writeOrganization({...f.scope(),sessionToken:org.sessionToken,expectedRevision:org.revision,
    allowUpgrade:true,command:{kind:'create',name:'组',folderKind:'assets',parentId:null,assetIds:allowed.map(a=>a.id)}})
  const search={...request(f),folderId:folder.folders[0].id}
  const {input,page}=await context(f,search)
  const ids=page.matches.map(m=>m.asset.id)
  assert.deepEqual(new Set(ids),new Set(allowed.map(a=>a.id)))
  const before=structuredClone(f.state)
  const review=await f.host().reviewSimilarAssets(input,'desktop')
  assert.equal(review.spaceId,old.spaceId)
  assert.equal(review.compared,2)
  assert.deepEqual(review.recommendations,ids.map((id,i)=>({id,relatedId:ids[1-i],similarity:1})))
  assert.deepEqual(review.groups,[ids])
  assert.doesNotMatch(JSON.stringify(review),/input_sha|query-file:|\.png|vector\b|\.sqlite|新库/)
  assert.deepEqual(f.state,before)
  assert.deepEqual(await f.host().readOrganization(f.scope()),folder)
  assert.equal((await f.host().listAssets()).length,4)
  await f.host().writeOrganization({...f.scope(),sessionToken:folder.sessionToken,expectedRevision:folder.revision,
    allowUpgrade:false,command:{kind:'remove-assets',folderId:search.folderId,assetIds:[ids[0]]}})
  await assert.rejects(f.host().reviewSimilarAssets(input,'desktop'),/RETRIEVAL_REVIEW_SOURCE_CHANGED/)
}))

await test('a receipt cannot move between clients, queries, grants, cursors, revoked owners, or spaces',()=>check(async f=>{
  const {input}=await context(f)
  const review=(extra:object={},owner='desktop')=>f.host().reviewSimilarAssets({...input,...extra},owner)
  await assert.rejects(review({},'browser'),/EXPIRED/)
  for(const change of [{query:'blue'},{mode:'semantic'},{queryId:randomUUID()},{tagQueries:['tag:other']},
    {cursor:'anything'},{imageAssetId:f.assets[0].id},{limit:100},{color:{hex:'#223344',minimumPercentage:25,tolerance:15}}]){
    await assert.rejects(review({search:{...input.search,...change}}))
  }
  for(const invalid of [{extra:true},{pageId:'untrusted'},{requestId:'?'},{assets:f.assets},{search:{}}])await assert.rejects(review(invalid))
  f.host().cancelSemanticOwner('desktop')
  await assert.rejects(review(),/EXPIRED/)
  const current=await context(f)
  await f.fill(undefined,next.spaceId)
  await f.switchTo(next.spaceId)
  await assert.rejects(f.host().reviewSimilarAssets(current.input,'desktop'))
  await f.switchTo(old.spaceId)
  await assert.rejects(f.host().reviewSimilarAssets(current.input,'desktop'))
}))

await test('a missing lexical-only view cannot manufacture matches, and an unavailable runner cannot serve old groups',()=>check(async f=>{
  const rows=await f.add('red proof')
  const {input,page}=await context(f)
  const missing=rows.find(a=>a.title==='red proof')!
  assert.equal(page.matches.length,3)
  const review=await f.host().reviewSimilarAssets(input,'desktop')
  assert.equal(review.compared,2)
  assert.ok(!JSON.stringify(review).includes(missing.id))
  assert.deepEqual(review.groups,[],'zero similarity is not a group')
  assert.equal(review.recommendations.length,0)
  f.models.delete(old.spaceId)
  await assert.rejects(f.host().reviewSimilarAssets(input,'desktop'))
  assert.equal((await f.host().searchSemanticPage(request(f))).similarityPageId,undefined)
}))

await test('checking groups again after recycle or expiration cannot reuse stale memberships',()=>check(async f=>{
  const {input}=await context(f)
  const now=Date.now
  try{
    Date.now=()=>now()+300001
    await assert.rejects(f.host().reviewSimilarAssets(input,'desktop'),/EXPIRED/)
  }finally{Date.now=now}
  const fresh=await context(f)
  await f.trash(f.assets[0].id)
  await assert.rejects(f.host().reviewSimilarAssets(fresh.input,'desktop'),/RETRIEVAL_REVIEW_SOURCE_CHANGED/)
}))

await test('in-flight review respects cancellation and releases only its own read budget',()=>check(async f=>{
  const {input}=await context(f)
  const entered=gate(),prior=f.admission.reserveLocalWork
  f.admission.reserveLocalWork=async(kind,bytes,signal,priority)=>{
    if(bytes!==8*1024**2)return prior(kind,bytes,signal,priority)
    entered.finish()
    await new Promise<void>((_,reject)=>signal.addEventListener('abort',()=>reject(Error('RETRIEVAL_CANCELLED')),{once:true}))
    throw Error('unreachable')
  }
  const pending=f.host().reviewSimilarAssets(input,'desktop')
  try{
    await Promise.race([entered.wait,pending.then(()=>assert.fail('review missed admission'))])
    await f.host().cancelSemanticQuery(f.scope(),input.requestId,'desktop')
    await assert.rejects(pending,/CANCEL/)
  }finally{f.admission.reserveLocalWork=prior}
  assert.equal((await f.host().reviewSimilarAssets({...input,requestId:randomUUID()},'desktop')).compared,2)
}))

await test('an external example remains tied to the current grant without another image encoding',()=>check(async f=>{
  const search={...request(f),mode:'image' as const,query:'',externalGrant:'query-file:'+randomUUID()}
  const grant=new AbortController()
  const bytes=await (await import('sharp')).default({create:{width:40,height:56,channels:3,background:'red'}}).jpeg().toBuffer()
  const page=await f.host().searchSemanticPage(search,'browser',bytes,grant.signal)
  assert.ok(page.similarityPageId)
  const input={search,pageId:page.similarityPageId,requestId:randomUUID()}
  const before=f.state.encodes.length
  await assert.rejects(f.host().reviewSimilarAssets(input,'browser'),/EXPIRED/)
  const review=await f.host().reviewSimilarAssets(input,'browser',grant.signal)
  assert.equal(review.compared,2)
  assert.equal(f.state.encodes.length,before)
  grant.abort()
  await assert.rejects(f.host().reviewSimilarAssets(input,'browser',grant.signal),/EXPIRED/)
  await assert.rejects(f.host().reviewSimilarAssets(input,'browser',new AbortController().signal),/EXPIRED/)
}))
await test('colour membership and the saved search revision are rechecked on explicit review',()=>check(async f=>{
  const more=await f.add('green','cloud blue')
  await f.fill(undefined,old.spaceId)
  const color={hex:'#22AAEE',minimumPercentage:95,tolerance:15}
  const {sessionToken}=await f.host().readSmartFilters(f.scope())
  const criteria={mode:'hybrid' as const,query:'red',sort:'relevance' as const,color,tagScope:'confirmed-only' as const,spaceId:old.spaceId}
  const write={...f.scope(),sessionToken,allowUpgrade:true,requestId:randomUUID()}
  const saved=await f.host().writeSmartFilter({...write,command:{kind:'create',criteria,name:'Blue'}})
  const {id,revision}=saved.filters[0]
  const search={...request(f),smartFilter:{id,revision},color}
  const {input}=await context(f,search)
  const review=await f.host().reviewSimilarAssets(input,'desktop')
  assert.equal(review.compared,2)
  assert.deepEqual(new Set(review.groups.flat()),new Set(more.filter(a=>['green','cloud blue'].includes(a.title)).map(a=>a.id)))
  await f.host().writeSmartFilter({...write,sessionToken:saved.sessionToken,requestId:randomUUID(),command:{
    kind:'save',id,expectedRevision:revision,name:'Blue revised',criteria}})
  await assert.rejects(f.host().reviewSimilarAssets(input,'desktop'),/已变化/)
}))
