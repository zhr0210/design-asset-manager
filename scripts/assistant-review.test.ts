import {test} from 'node:test'
import assert from 'node:assert/strict'
import {assistantFixture,owner,request,waitFor,scope} from './test-support/assistant'
import {validateCreativeSave,validateCreativeDraft} from '../src/shared/contracts/creative-notes.contract'

async function reviewing(){
 const f=await assistantFixture()
 const initial=await f.sessions.open(owner,request)
 await f.act(initial,{kind:'send',question:'比较明暗。'})
 await waitFor(()=>f.read().phase==='complete')
 const replyId=f.read().reply!.id
 await f.act(f.read(),{kind:'move',assetId:'fixture-blue',by:-1})
 const review=async()=>{
   await f.act(f.read(),{kind:'suggest',tool:2,replyId})
   return f.navigations.at(-1)!.value.suggestion!
 }
 const suggestion=await review()
 const input=validateCreativeSave({...scope,assetId:'fixture-blue',assetRevision:'rev:1',field:'prompt',expectedRevision:0,expectedSchemaVersion:1,allowUpgrade:true,
   sourceGeneration:'sha256:'+'c'.repeat(64),sessionToken:f.client.sessionToken,requestId:'request:once',mode:'review',ticket:suggestion.ticket,text:'人工删改后的蓝海报'})
 return {...f,suggestion,input,review,approve:()=>f.sessions.authorizeReview(owner,input)}
}
await test('the owner picks the sent image, not the new order, and cannot manufacture origin or choose a different field',async()=>{
 const f=await reviewing()
 assert.equal(f.suggestion.assetId,'fixture-blue')
 if(f.input.mode!=='review')assert.fail()
 const result=await f.approve()
 assert.equal(result.origin.index,2)
 assert.equal(result.origin.quant,'UD-IQ3_XXS')
 assert.equal(result.origin.fingerprint,f.runtime.fingerprint)
 assert.equal(result.origin.controlled,true)
 assert.equal(result.suggestedText,'深蓝色的海报')
 assert.deepEqual(result.sources.map(s=>s.assetId),['fixture-red','fixture-blue'])
 assert.equal(result.current(),true)
 assert.doesNotMatch(JSON.stringify(result),/private|another model|secret-name|第一张是红色|opaque-lease/)
 await assert.rejects(f.sessions.authorizeReview('other',f.input))
 for(const change of [{ticket:'ticket:foreign'},{assetId:'fixture-red'},{field:'idea' as const},{generation:'new'},{libraryIdentity:'wrong'},{assetRevision:'v2'},{sessionToken:'wrong'}])
    await assert.rejects(f.sessions.authorizeReview(owner,{...f.input,...change}))
 for(const change of [{origin:result.origin},{images:[]},{expectedRevision:-1},{engine:'Strata'},{mode:'manual'},{text:' '},{text:'x'.repeat(8001)},{text:'a\0b'},{allowUpgrade:1},{field:'description'},{ticket:undefined}])
   assert.throws(()=>validateCreativeSave({...f.input,...change}))
 const next=await f.review()
 assert.notEqual(next.ticket,f.suggestion.ticket)
 assert.equal(result.current(),false)
 await assert.rejects(f.approve())
})
await test('a change to any sent image, model binding, lease, tool capability, or client revokes the review',async()=>{
 for(const why of ['picture','target','peer','session','lease','model','tool','clear','remove','disconnect','new-answer']){
  const f=await reviewing()
  const proof=await f.approve()
  if(why==='picture')f.pictures.set('fixture-blue',f.pictures.get('fixture-red')!)
  if(why==='target')f.rows[1].revision='replacement'
  if(why==='peer')f.rows.splice(0,1)
  if(why==='session')f.client.sessionToken='replacement'
  if(why==='lease')f.client.leaseIdentity='new:lease'
  if(why==='model')f.authority.enabled=false
  if(why==='tool')Object.assign(f.runtime,{tools:false})
  if(why==='clear')await f.act(f.read(),{kind:'clear',replyId:f.read().reply!.id})
  if(why==='remove')await f.act(f.read(),{kind:'remove',assetId:'fixture-red'})
  if(why==='disconnect')f.sessions.release(owner)
  if(why==='new-answer')await f.act(f.read(),{kind:'send',question:'重新分析。'})
  await assert.rejects(f.approve(),why)
  if(['model','tool','clear','remove','disconnect','new-answer'].includes(why))assert.equal(proof.current(),false,why)
  await f.sessions.suspendAndDrain()
 }
})
await test('a local draft stores the chosen field and baseline, never carries the authority to write',async()=>{
 const {input,suggestion}=await reviewing()
 const draft={mode:'review',assetRevision:input.assetRevision,expectedRevision:input.expectedRevision,
   sourceGeneration:input.sourceGeneration,base:null,proposal:{text:suggestion.text,origin:suggestion.origin},text:input.text}
 assert.deepEqual(validateCreativeDraft(draft),draft)
 for(const patch of [{ticket:suggestion.ticket},{sessionToken:input.sessionToken},{proposal:suggestion},{text:'x'.repeat(8001)},{mode:'revise'},{base:23}]){
  assert.throws(()=>validateCreativeDraft({...draft,...patch}))
 }
})
