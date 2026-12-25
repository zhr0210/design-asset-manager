import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Sparkles,Pencil,X} from 'lucide-react'
import { getWorkspaceClient } from '../../workspace-client'
import type {TagIntentScope} from '../../../shared/contracts/independent-tag-intent.contract'
import type {TagCurrentSummary,TagExecutionSnapshot} from '../../../shared/contracts/tag-execution.contract'
import {normalizeDecisionLabel,type TagDecisionApi,type TagDecisionReview,type TagDecision} from '../../../shared/contracts/tag-decision.contract'

type Props={scope:TagIntentScope;summary:Pick<TagCurrentSummary,'evidenceId'|'pendingTags'>;onUpdated?(snapshot:TagExecutionSnapshot):void}
type Correction={tag:string;value:string}

export default function TagDecisionControls({scope,summary,onUpdated}:Props){
  const api=getWorkspaceClient()?.tagDecisions as TagDecisionApi | undefined
  const identity=JSON.stringify([scope,summary.evidenceId])
  const current=useRef(identity)
  current.current=identity
  const [shown,setShown]=useState(summary)
  const [review,setReview]=useState<(TagDecisionReview&{all?:boolean})|null>(null)
  const [edit,setEdit]=useState<Correction|null>(null)
  const [busy,setBusy]=useState(false)
  const [undo,setUndo]=useState<string[]>([])
  const [message,setMessage]=useState('')
  const operation=useRef(0),pending=useRef(false),receipt=useRef<string|null>(null),alive=useRef(true)
  const field=useRef<HTMLInputElement>(null),cancel=useRef<HTMLButtonElement>(null)
  const trigger=useRef<HTMLButtonElement|null>(null)

  useEffect(()=>{
    alive.current=true
    pending.current=false
    setBusy(false)
    setShown(summary)
    setUndo([])
    setReview(null)
    setEdit(null)
    setMessage('')
    return()=>{
      operation.current++
      alive.current=false
      if(receipt.current){
        void api?.discard(receipt.current).catch(()=>{})
        receipt.current=null
      }
    }
  },[identity,api])
  useEffect(()=>setShown(summary),[summary])
  useLayoutEffect(()=>{
    if(busy)return
    if(review){
      cancel.current?.closest('[role="region"]')?.scrollIntoView({block:'center'})
      cancel.current?.focus()
    }else if(edit){
      field.current?.form?.scrollIntoView({block:'nearest'})
      field.current?.focus({preventScroll:true})
    }
  },[busy,edit?.tag,review])

  const consume=async(r:TagDecisionReview&{all?:boolean},valid:()=>boolean)=>{
    const result=await api!.confirm(r.receipt)
    if(!valid())return
    if(receipt.current===r.receipt)receipt.current=null
    setReview(null)
    if(!result.ok){setMessage(result.error);return}
    setUndo([r.receipt])
    if(result.value.current)setShown(result.value.current)
    setEdit(null)
    setMessage(r.decision==='correct'?`已保存人工标签“${r.replacement}”，原建议已隐藏。`:
      r.decision==='confirm'?'标签已确认。':'该内容的同类建议已隐藏。')
    onUpdated?.(result.value)
    if(r.all)await acceptRemaining(valid,shown.pendingTags.slice(1),[r.receipt])
  }
  const operate=async(action:(valid:()=>boolean)=>Promise<void>)=>{
    if(pending.current)return
    const version=++operation.current
    const valid=()=>alive.current&&current.current===identity&&operation.current===version
    pending.current=true
    setBusy(true)
    setMessage('')
    try {await action(valid)}
    catch {
      if(valid()){
        setReview(null)
        setMessage('标签选择结果尚未确认，请刷新。')
      }
    }finally{
      if(valid()){pending.current=false;setBusy(false)}
    }
  }
  const choose=(tag:string,decision:TagDecision,replacement?:string)=>void operate(async valid=>{
    const r=await api!.prepare({...scope,evidenceId:shown.evidenceId,tag,decision,...(replacement?{replacement}:{})})
    if(!valid()){if(r.ok)void api!.discard(r.value.receipt).catch(()=>{});return}
    if(!r.ok){setMessage(r.error);return}
    receipt.current=r.value.receipt
    if(r.value.requiresUpgrade)setReview(r.value)
    else await consume(r.value,valid)
  })
  const acceptRemaining=async(valid:()=>boolean,tags:string[],accepted:string[])=>{
    let evidence=shown
    for(const tag of tags){
      const r=await api!.prepare({...scope,evidenceId:evidence.evidenceId,tag,decision:'confirm'})
      if(!valid()){if(r.ok)void api!.discard(r.value.receipt).catch(()=>{});return}
      if(!r.ok){setMessage(r.error);return}
      if(r.value.requiresUpgrade){receipt.current=r.value.receipt;setReview({...r.value,all:true});return}
      const result=await api!.confirm(r.value.receipt)
      if(!valid())return
      if(!result.ok){setMessage(result.error);return}
      accepted.push(r.value.receipt);setUndo([...accepted])
      if(result.value.current){evidence=result.value.current;setShown(evidence)}
      onUpdated?.(result.value)
    }
    setMessage('建议标签已全部采用。')
  }
  const adoptAll=()=>void operate(valid=>acceptRemaining(valid,shown.pendingTags,[]))
  const undoLast=()=>void operate(async valid=>{
    for(const id of undo){
      const result=await api!.undo(id)
      if(!valid())return
      setUndo(list=>list.filter(key=>key!==id))
      if(!result.ok){setMessage(result.error);return}
      if(result.value.current)setShown(result.value.current)
      onUpdated?.(result.value)
    }
    setMessage('已撤销')
  })
  const cancelReview=()=>{
    if(!review||busy)return
    receipt.current=null
    setReview(null)
    void api?.discard(review.receipt).catch(()=>{})
    if(!edit)requestAnimationFrame(()=>trigger.current?.focus())
  }
  if(!api)return <div className="tags">{shown.pendingTags.map(tag=><span className="detail-tag" key={tag}>{tag}</span>)}</div>
  const ready=edit&&edit.value.trim()&&normalizeDecisionLabel(edit.value)!==normalizeDecisionLabel(edit.tag)
  const frozen=busy||!!review||!!edit
  return <div className="tag-decisions" aria-label="AI 标签选择">
    {shown.pendingTags.length>0&&<div className="tag-decisions-head"><span>AI 建议</span>{shown.pendingTags.length>1&&<button className="quiet" disabled={frozen} onClick={adoptAll}>全部采用</button>}</div>}
    <div className="tags">{shown.pendingTags.map(tag=><span className="tag-chip suggested tag-decision-row" key={tag}>
      <button disabled={frozen} title="采用这个标签" aria-label={`确认 AI 标签 ${tag}`} onClick={()=>choose(tag,'confirm')}><Sparkles size={10} aria-hidden/>{tag}</button>
      <button className="tag-chip-part" disabled={frozen} title="修正标签" aria-label={`修正 AI 标签 ${tag}`} onClick={e=>{
        trigger.current=e.currentTarget;setMessage('');setEdit({tag,value:tag})
      }}><Pencil size={13}/></button>
      <button className="tag-chip-part" disabled={frozen} title="拒绝建议" aria-label={`拒绝 AI 标签 ${tag}`} onClick={e=>{
        trigger.current=e.currentTarget;choose(tag,'reject')
      }}><X size={13}/></button>
    </span>)}</div>
    {edit&&!review&&<form onSubmit={event=>{
      event.preventDefault()
      if(ready)choose(edit.tag,'correct',edit.value.trim())
    }}>
      <label>修正后的标签<input ref={field} value={edit.value} maxLength={80} disabled={busy}
        onChange={e=>setEdit({...edit,value:e.target.value})}/></label>
      <div className="visual-ai-actions">
        <button type="button" disabled={busy} onClick={()=>{setEdit(null);setMessage('');requestAnimationFrame(()=>trigger.current?.focus())}}>取消修正</button>
        <button disabled={busy||!ready}>保存修正</button>
      </div>
    </form>}
    {review&&<div className="visual-ai-review" role="region" aria-label="确认保存标签选择">
      <strong>{review.all?'全部采用':review.decision==='confirm'?'采用“'+review.tag+'”':'隐藏“'+review.tag+'”'}</strong>
      {review.decision==='correct'&&<p>保存人工标签“{review.replacement}”。同一内容、同类分析重跑后仍会隐藏原建议。</p>}
      <p>保存前需要备份并升级素材库，旧版应用将无法打开。</p>
      <div className="visual-ai-actions">
        <button ref={cancel} disabled={busy} onClick={cancelReview}>取消选择</button>
        <button disabled={busy} onClick={()=>void operate(valid=>consume(review,valid))}>升级并继续</button>
      </div>
    </div>}
    {(message||undo.length>0)&&<div className="section-actions">
      <small role="status">{message}</small>
      {undo.length>0&&<button className="quiet" disabled={frozen} onClick={undoLast}>撤销标签操作</button>}
    </div>}
  </div>
}
