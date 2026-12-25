import {useEffect,useRef,useState} from 'react'
import {creativeText,validateCreativeDraft,type CreativeDraft,type CreativeSave,type CreativeSnapshot,type CreativeTarget} from '../../../shared/contracts/creative-notes.contract'
import type {AssistantSuggestion} from '../../../shared/contracts/assistant.contract'
import {currentWorkspaceDraft,holdWorkspaceDraft,onWorkspaceDraftRecovered,removeWorkspaceDraft,suspendRecoveredWorkspaceDraft,flushWorkspaceDrafts} from '../../workspace-drafts'
import {requireWorkspaceClient} from '../../workspace-client'

export function creativeScope({libraryIdentity,generation,assetId,field}:CreativeTarget){
 return {libraryIdentity,generation,entityId:assetId,kind:field==='prompt'?'creative-prompt' as const:'creative-idea' as const}
}
function loadDraft(target:CreativeTarget){
 const saved=currentWorkspaceDraft(creativeScope(target))
 if(saved)try{return validateCreativeDraft(saved.value)}catch{return null}
}
export function useCreativeNote(target:CreativeTarget,open:boolean,readOnly:boolean,suggestion?:AssistantSuggestion,onConsumed?:()=>void){
 const scope=creativeScope(target)
 const [view,setView]=useState<CreativeSnapshot>()
 const [previous,setPrevious]=useState<{text:string;revision:number}>()
 const [draft,setDraft]=useState(()=>readOnly?undefined:loadDraft(target))
 const [incoming,setIncoming]=useState<AssistantSuggestion>()
 const [ticket,setTicket]=useState<string>()
 const [working,setWorking]=useState(false)
 const [upgrade,setUpgrade]=useState(false)
 const [error,setError]=useState('')
 const [status,setStatus]=useState('')
 const [missing,setMissing]=useState(false)
 const busy=useRef(false),live=useRef(true)
 const waiting=!!draft?.requestId
 const conflict=!!view&&!!draft&&(view.revision!==draft.expectedRevision||(view.entry?.text??null)!==draft.base)
 const changed=!!draft&&(draft.assetRevision!==target.assetRevision||!!view&&view.sourceGeneration!==draft.sourceGeneration)
 const needsConsent=!!view&&view.schemaVersion<21
 const detached=draft?.mode==='review'&&!ticket
 const canSave=!!view&&!view.problem&&!!draft&&!!draft.text.trim()&&!incoming&&!detached&&!waiting&&!working&&!changed&&!conflict&&(!needsConsent||upgrade)

 function edit(next:CreativeDraft){
  if(readOnly||!live.current)return
  holdWorkspaceDraft(scope,next,null)
  setDraft(next)
  setStatus('')
  setError('')
  setMissing(false)
 }
 function finish(message:string){
  if(currentWorkspaceDraft(scope)){
   removeWorkspaceDraft(scope)
   void flushWorkspaceDrafts().catch(()=>{})
  }
  setTicket(undefined)
  setDraft(undefined)
  setUpgrade(false)
  setMissing(false)
  setError('')
  setStatus(message)
 }
 function accept(current:CreativeSnapshot){
  if(current.assetId!==target.assetId||current.assetRevision!==target.assetRevision||current.field!==target.field)
    throw Error('推演与当前图片或字段不匹配，请重新打开。')
  setView(current)
 }
 async function read(requestId?:string){
   let value:CreativeSnapshot
   try{
    const result=await requireWorkspaceClient().library.creativeNote({...target,...(requestId&&{requestId})})
    if(!live.current)return
    if(!result?.success){
     if(result?.code==='library-recovery-required'||result?.code==='library-lock-invalid')
       throw Error('资料库需要恢复。请保留草稿，重新打开原库后再查看保存结果。')
     throw Error(result?.error||'创作推演暂不可读，请重试。')
    }
    value=result.value
    accept(value)
   }catch(e){
    if(live.current){setView(undefined);setUpgrade(false)}
    throw e
   }
   if(requestId&&draft){
    if(value.receipt?.requestId===requestId&&value.receipt.revision===draft.expectedRevision+1){
      finish(value.revision===value.receipt.revision?'已确认保存。':'本次保存已确认。当前显示另一端修订后的内容。')
    }else{
      setMissing(!value.receipt&&!value.problem)
      setError('未找到这次的保存记录，请先查看库中当前内容。')
    }
   }
 }
 async function run(action:()=>Promise<void>){
  if(busy.current||!live.current)return
  busy.current=true
  setWorking(true)
  setMissing(false)
  setError('')
  setStatus('')
  try{await action()}
  catch(reason){if(live.current)setError(reason instanceof Error?reason.message:'创作推演暂不可读，请重试。')}
  finally{busy.current=false;if(live.current)setWorking(false)}
 }
 useEffect(()=>{
  live.current=true
  if(readOnly)return ()=>{live.current=false}
  function recover(){
   if(busy.current)return
   const local=loadDraft(target)
   if(local!==undefined){setDraft(local);setTicket(undefined);setUpgrade(false)}
  }
  const stopRecovery=onWorkspaceDraftRecovered(scope,recover)
  const unsub=requireWorkspaceClient().onConnectionChanged?.(s=>{
   if(!s.connected){setTicket(undefined);setUpgrade(false);setIncoming(undefined)}
  })
  return ()=>{
   live.current=false
   unsub?.()
   stopRecovery()
   if(currentWorkspaceDraft(scope)){
    suspendRecoveredWorkspaceDraft(scope)
    void flushWorkspaceDrafts().catch(()=>{})
   }
  }
 },[])
 useEffect(()=>{if(open)void run(()=>read())},[open])
 useEffect(()=>{
  if(suggestion&&suggestion.assetId===target.assetId&&suggestion.revision===target.assetRevision&&suggestion.field===target.field){
   setIncoming(suggestion)
   setStatus('')
   setUpgrade(false)
   setTicket(undefined)
  }
 },[suggestion])
 function baseline(current:CreativeSnapshot){
  return {assetRevision:current.assetRevision,sourceGeneration:current.sourceGeneration,base:current.entry?.text??null,expectedRevision:current.revision}
 }
 function bind(){
  if(!view||!incoming||waiting||changed||working||draft===null||view.problem)return
  const {text,origin,ticket}=incoming
  const start=draft??baseline(view)
  edit({...start,mode:'review',proposal:{text,origin},text:draft?.text??text})
  setTicket(ticket)
  setUpgrade(false)
  setIncoming(undefined)
  onConsumed?.()
 }
 useEffect(()=>{if(draft===undefined&&incoming&&view&&!working)bind()},[draft,incoming,view,working])
 function revise(text?:string){
  if(view?.entry&&!view.problem&&draft===undefined&&!working&&!incoming)
    edit({...baseline(view),mode:'revise',text:text??view.entry.text})
 }
 const save=()=>run(async()=>{
  if(!view||!draft||!canSave)return
  const requestId='creative:'+crypto.randomUUID()
  const approval=draft.mode==='review'?{mode:'review' as const,ticket:ticket!}:{mode:'revise' as const}
  const request:CreativeSave={...target,...approval,sessionToken:view.sessionToken,requestId,text:creativeText(draft.text),
    expectedRevision:draft.expectedRevision,sourceGeneration:draft.sourceGeneration,
    expectedSchemaVersion:view.schemaVersion,allowUpgrade:needsConsent&&upgrade}
  edit({...draft,requestId})
  try{await flushWorkspaceDrafts()}
  catch{
   if(live.current)edit(draft)
   throw Error('草稿暂存失败，尚未提交。请检查连接后重试。')
  }
  if(!live.current)return
  const result=await requireWorkspaceClient().library.saveCreativeNote(request).catch(()=>undefined)
  if(!live.current)return
  if(result?.success&&result.value.receipt?.requestId===requestId&&result.value.receipt.revision===draft.expectedRevision+1){
    accept(result.value)
    if(draft.base)setPrevious({text:draft.base,revision:result.value.revision})
    finish('已保存')
    return
  }
  if(result&&!result.success&&['creative-conflict','creative-revoked','creative-upgrade-required','library-generation-conflict'].includes(result.code??'')){
    edit(draft)
    setUpgrade(false)
    if(result.code==='creative-revoked')setTicket(undefined)
    setError(result.error)
    await read()
    return
  }
  setError('保存结果未确认，已保留本端草稿。请先查看保存结果。')
 })
 return {view,draft,incoming,working,error,status,missing,waiting,conflict,changed,needsConsent,detached,upgrade,setUpgrade,canSave,
  bind,revise,save,previous:previous&&view?.revision===previous.revision?previous.text:undefined,
  refresh:()=>run(()=>read(draft?.requestId)),
  change:(text:string)=>{if(draft&&!waiting&&!working)edit({...draft,text})},
  rebase:()=>{if(view&&draft&&!view.problem&&!waiting&&!working&&!changed){edit({...draft,...baseline(view)});setUpgrade(false)}},
  cancel:()=>{if(!working&&(!waiting||missing)){setIncoming(undefined);onConsumed?.();finish('本次推演已取消。')}},
  resume:()=>{if(draft&&missing&&!working){edit({...draft,requestId:undefined});setUpgrade(false)}},
 }
}
