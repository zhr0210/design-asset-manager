import {canStartOnClick} from '../../../shared/contracts/inference-host.contract'
import { getWorkspaceClient } from '../../workspace-client'
import React,{useEffect,useRef,useState} from 'react'
import type {TagIntentApi,TagIntentSummary} from '../../../shared/contracts/independent-tag-intent.contract'
import type {TagExecutionApi,TagRunReview,TagRunJob,TagExecutionSnapshot} from '../../../shared/contracts/tag-execution.contract'
import type {VisualAiScope} from '../../../shared/contracts/visual-ai.contract'

export default function IndependentTagIntentPanel({scope,assetId,onActivityChange,onCurrentTagSource,onPendingTags}:{
 scope:VisualAiScope;assetId:string
 onPendingTags?(tags:string[]|undefined):void;onActivityChange?(active:boolean):void;onCurrentTagSource?(source:string|null|undefined):void
}){
 const api=getWorkspaceClient()?.independentTags as TagIntentApi | undefined,execution=getWorkspaceClient()?.tagExecution as TagExecutionApi | undefined
 const identity=JSON.stringify([scope,assetId]),current=useRef(identity);current.current=identity
 const executionReceipt=useRef<string|null>(null)
 const pending=useRef(false),alive=useRef(true),lifecycle=useRef(0)
 const isCurrent=(version:number)=>alive.current&&current.current===identity&&lifecycle.current===version
 const [requests,setRequests]=useState<TagIntentSummary[]>([])
 const [runReview,setRunReview]=useState<TagRunReview|null>(null),[job,setJob]=useState<TagRunJob|null>(null),[snapshot,setSnapshot]=useState<TagExecutionSnapshot|null>(null)
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const running=job?.state==='queued'||job?.state==='running'
 const applySnapshot=(value:TagExecutionSnapshot)=>{setSnapshot(value);onPendingTags?.(value.schemaVersion>=10?value.current?.pendingTags??[]:undefined);onCurrentTagSource?.(value.schemaVersion>=10?value.current?.originalVisualEvidenceId??null:undefined);if(value.activeJobs?.length)setJob(value.activeJobs[0])}
 const refresh=async(fence?:()=>boolean)=>{
  const version=lifecycle.current,valid=()=>isCurrent(version)&&(!fence||fence())
  if(!api)return
  const saved=await api.read({...scope,assetId})
  if(!valid())return
  if(saved.ok)setRequests(saved.value.requests);else setError(saved.error)
  if(execution){const result=await execution.read({...scope,assetId});if(valid()){if(result.ok)applySnapshot(result.value);else setError(result.error)}}
 }
 useEffect(()=>{
  lifecycle.current++;const version=lifecycle.current,valid=()=>isCurrent(version)
  alive.current=true;pending.current=false;setRunReview(null);setJob(null);setSnapshot(null);setRequests([]);setBusy(false);setError('');onCurrentTagSource?.(undefined);onPendingTags?.(undefined)
  void refresh(valid).catch(()=>{if(valid())setError('标签任务读取失败，请重试。')})
  return()=>{lifecycle.current++;alive.current=false;if(executionReceipt.current){void execution?.discardReview(executionReceipt.current).catch(()=>{});executionReceipt.current=null}}
 },[api,execution,identity])
 useEffect(()=>execution?.onChanged(changed=>{if(!changed||typeof changed!=='object')return;const event=changed as {libraryIdentity?:string;generation?:string;assetId?:string};if(event.libraryIdentity===scope.libraryIdentity&&event.generation===scope.generation&&event.assetId===assetId)void refresh().catch(()=>{})}),[execution,identity])
 useEffect(()=>{onActivityChange?.(busy||running);return()=>onActivityChange?.(false)},[busy,running,onActivityChange])
 useEffect(()=>{
  if(!running||!job||!execution)return
  let disposed=false,timer:ReturnType<typeof setTimeout>
  const poll=async()=>{
   try{const result=await execution.inspect(job.id);if(disposed)return
    if(!result.ok){setError(result.error);setJob(null);return}
    setJob(result.value)
    if(!['queued','running'].includes(result.value.state)){await refresh();return}
   }catch{if(!disposed)setError('标签状态读取暂不可用，正在重试。')}
   if(!disposed)timer=setTimeout(poll,300)
  }
  timer=setTimeout(poll,100);return()=>{disposed=true;clearTimeout(timer)}
 },[running,job?.id,execution,identity])
 const operate=async(action:(valid:()=>boolean)=>Promise<void>)=>{
  if(pending.current)return
  const version=lifecycle.current,valid=()=>isCurrent(version)
  pending.current=true;setBusy(true);setError('')
  try{await action(valid)}catch{if(valid())setError('标签任务操作未完成，请重试。')}
  finally{if(valid()){pending.current=false;setBusy(false)}}
 }
 const start=async(plan:TagRunReview,valid:()=>boolean)=>{
  executionReceipt.current=null;setRunReview(null)
  const r=await execution!.run(plan.receipt)
  if(!valid())return
  if(r.ok){setJob(r.value);if(r.value.state==='succeeded')await refresh(valid)}else setError(r.error)
 }
 if(!api)return null
 const states=new Map(snapshot?.jobs.map(j=>[j.requestId,j.state])??[])
 const labels:Record<string,string>={'waiting-execution':'任务已保存，待运行',queued:'等待资源',running:'标签分析中',succeeded:'标签已保存',failed:'未完成，保留原结果',cancelled:'已取消','outcome-unknown':'执行结果不确定，不会自动重发',paused:'已暂停',superseded:'已被较新请求取代'}
 return <div className="visual-ai-intents" aria-label="独立标签任务">
  {runReview&&<div className="visual-ai-review" role="region" aria-label="确认标签分析">
   {runReview.destination==='external'&&<p>将把图片预览发送给 {runReview.backendName}，可能产生费用。</p>}
   {runReview.requiresUpgrade&&<p>需要备份并升级素材库，旧版应用将无法打开。</p>}
   <div className="visual-ai-actions"><button type="button" disabled={busy} onClick={()=>{const receipt=runReview.receipt;executionReceipt.current=null;setRunReview(null);void execution?.discardReview(receipt).catch(()=>{})}}>取消运行</button><button type="button" disabled={busy} onClick={()=>void operate(async valid=>{
    await start(runReview,valid)
   })}>{runReview.destination==='external'?'同意发送':'继续'}</button></div></div>}
  {busy&&<p role="status">正在处理标签任务…</p>}{error&&<p role="alert">{error}</p>}
  {job&&<div className="visual-ai-job" role="status"><span>{labels[job.state]}</span>{running&&<button type="button" disabled={busy} onClick={()=>void operate(async valid=>{const r=await execution!.cancel(job.id);if(valid()){if(r.ok)setJob(r.value);else setError(r.error)}})}>取消标签分析</button>}{job.error&&<p>{job.error}</p>}</div>}
  {requests.filter(r=>!["succeeded","superseded","running","queued"].includes(states.get(r.requestId)??r.state)).map(r=>{const state=job?.requestId===r.requestId?job.state:states.get(r.requestId)??r.state;return <div className="visual-ai-job" role="status" key={r.requestId}><span>{r.sourceMatches?labels[state]:'素材已变化，请重新确认'}</span>
   {execution&&r.sourceMatches&&!['running','queued','outcome-unknown','superseded','succeeded'].includes(state)&&<button type="button" disabled={busy||running} onClick={()=>void operate(async valid=>{
    const result=await execution.prepare({...scope,assetId,requestId:r.requestId});if(!valid()){if(result.ok)void execution.discardReview(result.value.receipt).catch(()=>{});return}
    if(result.ok){executionReceipt.current=result.value.receipt;if(canStartOnClick(result.value)||result.value.alreadySucceeded)await start(result.value,valid);else setRunReview(result.value)}else setError(result.error)
   })}>继续分析标签</button>}
  </div>})}
 </div>
}
