import {canStartOnClick} from '../../../shared/contracts/inference-host.contract'
import { getWorkspaceClient } from '../../workspace-client'
import type {TagRecoveryApi,TagRecoveryBatch} from '../../../shared/contracts/tag-recovery.contract'
import React,{useEffect,useRef,useState} from 'react'
import type {TagBatchApi,TagBatchScope,TagBatchReview,TagBatchJob} from '../../../shared/contracts/tag-batch.contract'
export default function TagBatchPanel({scope,assetIds,onActivityChange,onChanged}:{scope:TagBatchScope;assetIds:string[];onActivityChange?(busy:boolean):void;onChanged?():void}){
 const api=getWorkspaceClient()?.tagBatches as TagBatchApi|undefined
 const recovery=getWorkspaceClient()?.tagRecovery as TagRecoveryApi|undefined
 const identity=JSON.stringify([scope,[...assetIds].sort()]),epoch=useRef(0),receipt=useRef<string|null>(null),pending=useRef(false)
 const [review,setReview]=useState<TagBatchReview|null>(null),[job,setJob]=useState<TagBatchJob|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const [saved,setSaved]=useState<TagRecoveryBatch[]>([]),[receiptMessage,setReceiptMessage]=useState('')
 const refreshRecovery=async()=>{if(!recovery||assetIds.length<1||assetIds.length>8)return;const version=epoch.current,r=await recovery.list({...scope,assetIds});if(version===epoch.current&&r.ok)setSaved(r.value)}
 const running=job&&['queued','running'].includes(job.state)
 useEffect(()=>{epoch.current++;pending.current=false;setReview(null);setJob(null);setBusy(false);setError('');setSaved([]);setReceiptMessage('');void refreshRecovery().catch(()=>{});return()=>{epoch.current++;if(receipt.current){void api?.discard(receipt.current).catch(()=>{});receipt.current=null}}},[identity,api,recovery])
 useEffect(()=>{onActivityChange?.(Boolean(busy||running));return()=>onActivityChange?.(false)},[busy,running,onActivityChange])
 useEffect(()=>{
  if(!api||!job||!running)return
  let stopped=false,timer:ReturnType<typeof setTimeout>
  const poll=async()=>{try{const r=await api.inspect(job.id);if(stopped)return;if(!r.ok){setError(r.error);setJob(null);return}setJob(r.value);if(!['queued','running'].includes(r.value.state)){onChanged?.();void refreshRecovery().catch(()=>{});return}}catch{if(!stopped)setError('批次状态读取暂不可用。')}if(!stopped)timer=setTimeout(poll,200)}
  timer=setTimeout(poll,50);return()=>{stopped=true;clearTimeout(timer)}
 },[api,job?.id,running,identity])
 const operate=async(action:(valid:()=>boolean)=>Promise<void>)=>{if(pending.current)return;const version=epoch.current,valid=()=>version===epoch.current;pending.current=true;setBusy(true);setError('');try{await action(valid)}catch{if(valid())setError('标签批次未完成，请重新检查。')}finally{if(valid()){pending.current=false;setBusy(false)}}}
 const start=async(plan:TagBatchReview,valid:()=>boolean)=>{
  receipt.current=null;setReview(null)
  const r=await api!.run(plan.receipt)
  if(!valid())return
  if(r.ok)setJob(r.value);else setError(r.error)
 }
 if(!api)return null
 const labels:Record<string,string>={'waiting-execution':'等待',queued:'等待资源',running:'分析中',succeeded:'已保存',failed:'失败，保留原结果',cancelled:'已取消','outcome-unknown':'远端状态未知，待检查',superseded:'已被新请求取代',paused:'已暂停'}
 return <section aria-label="批量标签分析">
 {review&&<div className="visual-ai-review" role="region" aria-label="确认批量标签分析">
 {review.destination==='external'&&<p>将把图片预览发送给 {review.backendName}，可能产生费用。</p>}
 {review.requiresUpgrade&&<p>需要备份并升级素材库，旧版应用将无法打开。</p>}
 <div className="visual-ai-actions"><button disabled={busy} onClick={()=>{const id=review.receipt;receipt.current=null;setReview(null);void api.discard(id).catch(()=>{})}}>取消批次</button><button disabled={busy} onClick={()=>void operate(async valid=>{await start(review,valid)})}>{review.destination==='external'?'同意发送':'继续'}</button></div></div>}
 {job&&<div className="visual-ai-result" aria-label="标签批次进度" role="status"><span>{running?'批次处理中':job.state==='completed'?'批次完成':job.state==='partial'?'批次部分完成':job.state==='cancelled'?'批次已取消':'批次未完成'} · {job.items.filter(i=>i.state==='succeeded').length}/{job.items.length}</span>{running&&<button disabled={busy} onClick={()=>void operate(async valid=>{const r=await api.cancel(job.id);if(valid()){if(r.ok)setJob(r.value);else setError(r.error)}})}>取消标签批次</button>}{job.items.map(item=><p key={item.assetId}>{item.title} · {labels[item.state]}{item.error&&` · ${item.error}`}</p>)}{job.error&&<p>{job.error}</p>}</div>}
 {recovery&&saved.length>0&&<details aria-label="已保存标签任务"><summary>已保存标签任务 · {saved.length} 批</summary><button disabled={busy||Boolean(running)} onClick={()=>void operate(async()=>{await refreshRecovery()})}>刷新已保存任务</button>
  {saved.map(batch=><article key={batch.requestId} className="visual-ai-result"><small>{batch.items.length} 个素材</small>{batch.items.map(item=><p key={item.assetId}>{item.title} · {labels[item.state]}{!item.sourceMatches&&' · 素材已变化'}{item.hasReceipt&&<button disabled={busy} aria-label={`检查已保存结果 ${item.title}`} onClick={()=>void operate(async valid=>{const r=await recovery.receipt({...scope,assetId:item.assetId,requestId:batch.requestId});if(valid())setReceiptMessage(r.ok&&r.value.receipt?(r.value.isCurrent?'已核验当前已保存结果。':'已核验历史保存记录，当前结果来自其他任务。'):'保存记录暂不可用，请刷新检查。')})}>检查结果</button>}</p>)}
   <button disabled={busy||Boolean(running)||batch.items.some(i=>!i.sourceMatches)||!batch.items.some(i=>i.isLatest&&['waiting-execution','paused','failed','cancelled'].includes(i.state))} onClick={()=>void operate(async valid=>{const r=await recovery.prepare({...scope,assetIds,requestId:batch.requestId});if(!valid()){if(r.ok)void api.discard(r.value.receipt).catch(()=>{});return}if(r.ok){receipt.current=r.value.receipt;if(canStartOnClick(r.value))await start(r.value,valid);else setReview(r.value)}else setError(r.error)})}>继续未完成任务</button>
  </article>)}{receiptMessage&&<p role="status">{receiptMessage}</p>}
 </details>}
 {error&&<p role="alert">{error}</p>}
 </section>
}
