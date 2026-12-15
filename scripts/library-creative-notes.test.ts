import assert from 'node:assert/strict'
import type {Page} from 'playwright'
import {withLibraryRoute} from './test-support/library-route'
import {connect} from './test-support/assistant-route'
import {owner,waitFor} from './test-support/assistant'
import {validateCreativeDraft,validateCreativeRead,validateCreativeSave,type CreativeSave,type CreativeSnapshot} from '../src/shared/contracts/creative-notes.contract'

async function start(page:Page){
 const {f,update,question,panel,button}=await connect(page,true)
 let next:'ok'|'fail'|'lost'|'drop'|'conflict'='ok'
 const view:CreativeSnapshot={assetId:'fixture-blue',assetRevision:'rev:1',field:'prompt',
 sessionToken:f.client.sessionToken,schemaVersion:1,revision:0,sourceGeneration:'sha256:'+'d'.repeat(64),entry:null}
 const writes:CreativeSave[]=[],reads:string[]=[],receipts=new Map<string,number>()
 await page.exposeFunction('creativeRead',(input:unknown)=>{
  const r=validateCreativeRead(input)
  assert.equal(r.assetId,'fixture-blue')
  const requestId=r.requestId
  if(requestId)reads.push(requestId)
  if(r.field==='idea')return {success:true,value:{...view,field:r.field,revision:0,entry:null}}
  return {success:true,value:{...view,receipt:requestId&&receipts.has(requestId)?{requestId,revision:receipts.get(requestId)}:undefined}}
 })
 await page.exposeFunction('creativeSave',async(input:unknown)=>{
  const r=validateCreativeSave(input)
  writes.push(r)
  const action=next
  next='ok'
  if(action==='drop')throw Error('disconnected before commit')
  if(action==='fail')return {success:false,code:'LIBRARY_OPERATION_FAILED'}
  if(r.sessionToken!==view.sessionToken||r.assetId!==view.assetId||r.sourceGeneration!==view.sourceGeneration||r.expectedSchemaVersion!==view.schemaVersion||view.schemaVersion<21&&!r.allowUpgrade)
    return {success:false,code:'creative-conflict',error:'来源已变化'}
  let proof
  if(r.mode==='review'){
   try{proof=await f.sessions.authorizeReview(owner,r)}
   catch{return {success:false,code:'creative-revoked',error:'请重新送审。'}}
  }
  if(action==='conflict'&&view.entry){view.entry.text='另一端保留了金色文字';view.revision++}
  if(r.expectedRevision!==view.revision)return {success:false,code:'creative-conflict',error:'已变化，请核对'}
  view.schemaVersion=21
  view.entry={text:r.text,edited:r.text!==proof?.suggestedText,origin:proof?.origin??view.entry!.origin}
  view.revision++
  receipts.set(r.requestId,view.revision)
  if(action==='lost')throw Error('interrupted after commit')
  return {success:true,value:{...view,receipt:{requestId:r.requestId,revision:view.revision}}}
 })
 await page.evaluate(()=>{
    const w=window as any
    w.damClient.library.creativeNote=w.creativeRead
    w.damClient.library.saveCreativeNote=w.creativeSave
 })
 await question.fill('哪张适合做广告？私人问题不写入草稿')
 await button('发送问题').click()
 await waitFor(()=>f.read().phase==='complete')
 await update()
 await panel.getByText(/第二张是蓝色/).waitFor()
 await button('前移图 2').click()
 await waitFor(()=>f.read().attachments[0]?.assetId==='fixture-blue')
 const review=page.getByRole('region',{name:'推演提示词',exact:true})
 const input=review.getByRole('textbox',{name:'推演提示词草稿'})
 const confirm=button('确认保存推演提示词')
 const consent=review.getByRole('checkbox',{name:/备份.*v21/})
 const send=async()=>{
   if(!await panel.isVisible())await button('打开本机助手').click()
   const expected=f.navigations.length+1
   await button('送到检查器核对').click()
   await waitFor(()=>f.navigations.length===expected)
   await update()
   await panel.waitFor({state:'hidden'})
   await input.waitFor()
 }
 await send()
 return {f,send,review,input,confirm,consent,button,view,writes,reads,simulate:(action:typeof next)=>{next=action}}
}

await withLibraryRoute(async page=>{
 const {f,send,review,input,confirm,consent,button,view,writes,simulate,reads}=await start(page)
 assert.equal((await page.evaluate(()=>(window as any).__libraryQA.store.getState().selectedAsset?.id)),'fixture-blue')
 assert.match(await review.innerText(),/图 2/)
 assert.match(await review.innerText(),/Qwen4-35B-A3B/)
 assert.match(await review.innerText(),/当前.*未保存/s)
 assert.equal(await input.inputValue(),'深蓝色的海报')
 assert.equal(await consent.isChecked(),false)
 assert.ok(await confirm.isDisabled())
 assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
 await button('取消本次推演').click()
 await input.waitFor({state:'hidden'})
 assert.equal(writes.length,0)
 assert.equal(view.revision,0)
 await send()
 await input.fill('本端调整为午夜蓝')
 await consent.check()
 simulate('lost')
 await confirm.dblclick().catch(()=>{})
 await button('核对推演保存结果').waitFor()
 assert.equal(writes.length,1)
 assert.equal(writes[0].mode,'review')
 assert.equal(writes[0].assetId,'fixture-blue')
 assert.equal(await input.inputValue(),'本端调整为午夜蓝')
 assert.ok(await input.isDisabled()||await input.getAttribute('readonly')!==null)
 const drafts=await page.evaluate(()=>(window as any).__libraryQA.smart.drafts)
 assert.doesNotMatch(JSON.stringify(drafts),/私人问题|opaque-session|ticket|sessionToken|第一张是红色/)
 const pending=drafts.filter((d:any)=>d.kind==='creative-prompt').at(-1)
 assert.equal(validateCreativeDraft(pending.value).requestId,writes[0].requestId)
 await button('核对推演保存结果').click()
 await input.waitFor({state:'hidden'})
 assert.equal(reads.at(-1),writes[0].requestId)
 assert.equal(writes.length,1)
 assert.match(await review.innerText(),/本端调整为午夜蓝/)
 assert.match(await review.innerText(),/人工修订/)
 await button('修订推演提示词').click()
 await input.fill('保留蓝色和金色细线')
 simulate('conflict')
 await confirm.click()
 await review.getByText('另一端保留了金色文字',{exact:true}).waitFor()
 assert.match(await review.innerText(),/本端调整为午夜蓝/)
 assert.equal(await input.inputValue(),'保留蓝色和金色细线')
 assert.equal(view.revision,2)
 assert.ok(await confirm.isDisabled())
 await button('核对后采用当前版本为基准').click()
 await confirm.click()
 await input.waitFor({state:'hidden'})
 assert.equal(view.entry?.text,'保留蓝色和金色细线')
 assert.equal(view.revision,3)
 assert.equal(writes[2].expectedRevision,2)
 assert.equal(writes[2].mode,'revise')
 assert.equal('ticket' in writes[2],false)
 assert.equal(f.sent.length,1)
 await send()
 assert.equal(await consent.count(),0)
 await input.fill('我的草稿保留在此')
 await send()
 await button('沿用本端草稿核对新建议').waitFor()
 assert.equal(await input.inputValue(),'我的草稿保留在此')
 assert.ok(await confirm.isDisabled())
 await button('沿用本端草稿核对新建议').click()
 await f.sessions.suspendAndDrain()
 await confirm.click()
 await review.getByText(/重新送审/).first().waitFor()
 assert.equal(await input.inputValue(),'我的草稿保留在此')
 assert.ok(await confirm.isDisabled())
 assert.equal(view.revision,3)
},{withSmartFilters:true})

await withLibraryRoute(async page=>{
 const {review,input,confirm,consent,button,writes,reads,simulate,send}=await start(page)
 await input.fill('先保留我改过的文字')
 await consent.check()
 simulate('drop')
 await confirm.click()
 await button('核对推演保存结果').waitFor()
 await button('关闭素材详情').click()
 await review.waitFor({state:'hidden'})
 await button('查看 Blue poster').click()
 await button('核对推演保存结果').click()
 assert.equal(reads[0],writes[0].requestId)
 await button('确认未保存后继续编辑').click()
 assert.equal(await input.inputValue(),'先保留我改过的文字')
 assert.ok(await confirm.isDisabled())
 assert.equal(writes.length,1)
 await send()
 await button('沿用本端草稿核对新建议').click()
 assert.equal(await consent.isChecked(),false)
 await consent.check()
 simulate('fail')
 await confirm.click()
 await button('核对推演保存结果').click()
 await button('放弃本次推演').click()
 await input.waitFor({state:'hidden'})
 assert.equal(writes.length,2)
 assert.notEqual(writes[0].requestId,writes[1].requestId)
},{withSmartFilters:true})

await withLibraryRoute(async page=>{
 const {review,input,confirm,consent,writes}=await start(page)
 const idea=page.getByRole('region',{name:'修改建议',exact:true})
 await idea.locator('summary').click()
 await idea.getByText(/当前.*未保存/s).waitFor()
 await input.fill('断连前保留的提示词')
 await consent.check()
 assert.equal(await confirm.isDisabled(),false)
 await page.evaluate(()=>((window as any).__libraryQA.qa.listeners.connection({connected:false,reconciling:false})))
 await review.getByText(/重新送审/).first().waitFor()
 assert.equal(await input.inputValue(),'断连前保留的提示词')
 assert.equal(await consent.isChecked(),false)
 assert.ok(await confirm.isDisabled())
 assert.equal(writes.length,0)
 await page.evaluate(async()=>{
  const qa=(window as any).__libraryQA.qa
  qa.projection={state:'ready',identity:'qa-library-b',generation:'qa-generation-b'}
  await qa.listeners.workspace(qa.projection)
 })
 await input.waitFor({state:'hidden'})
 assert.equal(writes.length,0)
},{withSmartFilters:true})

await withLibraryRoute(async page=>{
 const {review,input,confirm,consent,button,view,writes,simulate}=await start(page)
 await input.fill('侧栏原草稿')
 await consent.check()
 assert.equal(await confirm.isDisabled(),false)
 // Unrelated workspace-recovered-draft event must not drop this field's ticket or consent
 await page.evaluate(()=>window.dispatchEvent(new Event('workspace-recovered-draft')))
 assert.equal(await input.inputValue(),'侧栏原草稿')
 assert.equal(await consent.isChecked(),true)
 assert.equal(await confirm.isDisabled(),false)
 // Opening focus view must stay strictly read-only and must not take over or suspend sidebar draft
 await button('专注查看').click()
 const focusDialog=page.getByRole('dialog',{name:'专注模式',exact:true})
 await focusDialog.waitFor()
 const focusDetails=focusDialog.getByLabel('专注素材信息',{exact:true})
 const focusPrompt=focusDetails.getByRole('region',{name:'推演提示词',exact:true})
 await focusPrompt.locator('summary').click()
 await focusPrompt.getByText(/当前.*未保存/s).waitFor()
 assert.equal(await focusPrompt.getByRole('textbox').count(),0)
 assert.equal(await focusPrompt.getByRole('button',{name:/确认保存|取消本次|修订/}).count(),0)
 await button('关闭专注模式').click()
 await focusDialog.waitFor({state:'hidden'})
 // Sidebar draft, ticket, consent and save ownership remain intact
 assert.equal(await input.inputValue(),'侧栏原草稿')
 assert.equal(await consent.isChecked(),true)
 assert.equal(await confirm.isDisabled(),false)
 await confirm.click()
 await input.waitFor({state:'hidden'})
 assert.equal(writes.length,1)
 assert.equal(view.revision,1)
 assert.equal(view.entry?.text,'侧栏原草稿')
 // Lock-loss recovery-required error shows Chinese guidance and keeps requestId intact
 await button('修订推演提示词').click()
 await input.fill('失锁后待核对内容')
 simulate('drop')
 await confirm.click()
 await button('核对推演保存结果').waitFor()
 await page.evaluate(()=>{
  const w=window as any
  const orig=w.damClient.library.creativeNote
  w.damClient.library.creativeNote=async()=>({success:false,code:'library-recovery-required',error:'The Active Library requires recovery.'})
  w.__restoreCreativeRead=()=>{w.damClient.library.creativeNote=orig}
 })
 await button('核对推演保存结果').click()
 await review.getByRole('alert').filter({hasText:/失锁|恢复/}).waitFor()
 assert.doesNotMatch(await review.innerText(),/The Active Library requires recovery/)
 assert.equal(await button('确认未保存后继续编辑').count(),0)
 assert.equal(await button('核对推演保存结果').isVisible(),true)
 await page.evaluate(()=>(window as any).__restoreCreativeRead())
 await button('核对推演保存结果').click()
 await button('确认未保存后继续编辑').waitFor()
},{withSmartFilters:true})
console.log('Assistant review, explicit consent, lost acknowledgements, draft rebinding, concurrent edits and cancellation passed.')
