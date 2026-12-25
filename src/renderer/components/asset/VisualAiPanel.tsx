import {canStartOnClick} from '../../../shared/contracts/inference-host.contract'
import { getWorkspaceClient } from '../../workspace-client'
import React, { useEffect, useRef, useState } from 'react'
import { Sparkles, Copy } from 'lucide-react'
import type { VisualAiApi, VisualAiBackendChoice, VisualAiEvidence, VisualAiJob, VisualAiReview, VisualAiScope } from '../../../shared/contracts/visual-ai.contract'
import { workspaceMutationErrorMessage } from '../../../shared/client/workspace-connection-error'

export default function VisualAiPanel({ scope, assetIds, target, inspectedId, promptDraft = '', onUsePrompt, onChanged, onConfigure,children,memberApi }: {
  children?:React.ReactNode;inspectedId?:string;target?:{id:string;revision?:string;title:string;aiPrompt?:string}
  memberApi?:VisualAiApi;scope: VisualAiScope; assetIds: string[]; promptDraft?: string; onUsePrompt?(prompt: string): void; onChanged?(): void; onConfigure(): void
}) {
  const api = memberApi??(getWorkspaceClient()?.visualAi as VisualAiApi | undefined)
  const [backends, setBackends] = useState<VisualAiBackendChoice[]>([])
  const [backendId, setBackendId] = useState(''); const [model, setModel] = useState('')
  const reviewReceipt=useRef<string|null>(null)
  const [review, setReview] = useState<VisualAiReview | null>(null); const [job, setJob] = useState<VisualAiJob | null>(null)
  const [results, setResults] = useState<VisualAiEvidence[]>([]); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const requestScope = { libraryIdentity: scope.libraryIdentity, generation: scope.generation }
  const single=assetIds.length===1 && assetIds[0]===target?.id ? target : undefined
  const identity = JSON.stringify([requestScope,assetIds,single?.revision]); const alive = useRef(true); const activeIdentity = useRef(identity); activeIdentity.current = identity
  const exceedsBatchLimit = assetIds.length > 8
  const running = job?.state === 'queued' || job?.state === 'running'
  useEffect(() => {
    alive.current = true
    if(reviewReceipt.current){void api?.discardReview(reviewReceipt.current).catch(()=>{});reviewReceipt.current=null}
    setBusy(false); setReview(null); setJob(null); setResults([]); setError('')
    setBackends([]); setBackendId(''); setModel('');
    if (!api) return
    let disposed=false
    const current = identity
    void api.backends().then(response => {
      if (disposed || !alive.current || activeIdentity.current !== current) return
      if (!response.ok) { setError(response.error); return }
      const assigned=response.value.find(b=>b.taskModels?.reverse)??response.value.find(b=>b.taskModels?.analyze)??(response.value.length===1&&response.value[0].location==='local'?response.value[0]:undefined)
      setBackends(response.value)
      setBackendId(assigned?.id??''); setModel(assigned?.taskModels?.reverse??assigned?.taskModels?.analyze??assigned?.defaultModel??'')
    }).catch(() => { if (alive.current && activeIdentity.current === current) setError('AI 服务配置读取失败。') })
    if (assetIds.length === 1) void api.results({ ...requestScope, assetId: assetIds[0] }).then(response => {
      if (!disposed && activeIdentity.current===current && response.ok) setResults(response.value)
    }).catch(() => {})
    return () => { disposed=true;alive.current = false;if(reviewReceipt.current){void api?.discardReview(reviewReceipt.current).catch(()=>{});reviewReceipt.current=null} }
  }, [api, identity])
  useEffect(() => {
    if (!running || !api || !job) return
    let disposed = false; let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const response = await api.inspect(job.id)
        if (disposed || activeIdentity.current!==identity) return
        if (!response.ok) { setError(response.error); setJob(null); return }
        setJob(response.value)
        if (!['running', 'queued'].includes(response.value.state)) {
          const fresh=response.value.items.flatMap(item => item.evidence ? [item.evidence] : []); if(fresh.length)setResults(fresh); onChanged?.(); return
        }
      } catch { if (!disposed) setError('任务状态暂时不可用，正在重试。') }
      if (!disposed) timer = setTimeout(poll, 500)
    }
    timer = setTimeout(poll, 100)
    return () => { disposed = true; clearTimeout(timer) }
  }, [api, running, job?.id,identity])
  const operate = async (action: () => Promise<void>) => {
    if (busy) return
    const current = identity; setBusy(true); setError('')
    try { await action() } catch (error) { if (alive.current && activeIdentity.current === current) setError(workspaceMutationErrorMessage(error, '操作未完成，请重试。')) }
    finally { if (alive.current && activeIdentity.current === current) setBusy(false) }
  }
  const currentResults=results.filter(item=>assetIds.length===1
    ? single?.revision && item.assetId===single.id && item.assetRevision===single.revision
    : assetIds.includes(item.assetId))
  const [copied,setCopied]=useState(false)
  const [editing,setEditing]=useState(false)
  const start=async(plan:VisualAiReview)=>{
    reviewReceipt.current=null
    setReview(null)
    const response=await api!.run(plan.receipt)
    if(!alive.current||activeIdentity.current!==identity)return
    if(response.ok)setJob(response.value)
    else setError(response.error)
  }
  const prepare=()=>void operate(async()=>{
    const response=await api!.prepare({...requestScope,assetIds,backendId,model,purpose:'reverse'})
    if(!alive.current||activeIdentity.current!==identity){
      if(response.ok)void api!.discardReview(response.value.receipt).catch(()=>{})
      return
    }
    if(!response.ok){setError(response.error);return}
    const plan=response.value
    reviewReceipt.current=plan.receipt
    if(canStartOnClick(plan))await start(plan)
    else setReview(plan)
  })
  const prompt=currentResults.find(r=>r.purpose==='reverse')?.output.prompt||single?.aiPrompt||currentResults[0]?.output.prompt
  const ready=api&&model&&backendId&&backends.length
  return <section aria-label="提示词反推" className="detail-section">
    <h3>提示词反推
      {ready?<button className="quiet" disabled={busy||running||!!review||exceedsBatchLimit} onClick={prepare}>
        <Sparkles size={13}/>{assetIds.length>1?'反推所选 '+assetIds.length+' 张':prompt?'重新反推':'反推提示词'}
      </button>:<button className="quiet" onClick={onConfigure}>设置模型</button>}
    </h3>
    {single&&single.id!==inspectedId&&<p className="subtle">已选中 {single.title}</p>}
    {currentResults.length!==results.length&&<p role="alert">图片已变化，请重新反推。</p>}
    {exceedsBatchLimit&&<p>每次最多选择 8 张图片。</p>}
    {review&&<div className="visual-ai-review" role="region" aria-label="确认发送">
      {review.destination!=='own-host'&&review.destination!=='local'&&<p>将把图片预览发送给 {review.backendName}，可能产生费用。</p>}
      {review.requiresUpgrade&&<p>需要升级素材库，旧版应用将无法打开。</p>}
      <button disabled={busy} onClick={()=>{reviewReceipt.current=null;setReview(null);void api?.discardReview(review.receipt).catch(()=>{})}}>取消</button>
      <button disabled={busy} onClick={()=>void operate(()=>start(review))}>{review.destination==='external'?'同意发送':'继续'}</button>
    </div>}
    {busy&&<p role="status">正在准备…</p>}
    {error&&<p role="alert">{error}</p>}
    {job&&<div role="status">{running?'正在反推…':job.state==='cancelled'?'已停止':job.state==='failed'?'未完成':'反推完成'}
      {job.items.length>1&&' '+job.items.filter(i=>i.state==='completed').length+'/'+job.items.length}
      {running&&<button onClick={()=>void operate(async()=>{
        const response=await api!.cancel(job.id)
        if(!alive.current||activeIdentity.current!==identity)return
        if(response.ok)setJob(response.value)
        else setError(response.error)
      })}>停止反推</button>}
      {job.items.map(item=>item.error&&<p key={item.assetId}>{item.error}</p>)}
    </div>}
    {single&&prompt&&<>
      <p className="caption-text">{prompt}</p>
      <div className="section-actions">
        <button onClick={async()=>{try{await navigator.clipboard.writeText(prompt);setCopied(true);setTimeout(()=>setCopied(false),1600)}catch{setError('复制失败，请重试。')}}}><Copy/>{copied?'已复制':'复制提示词'}</button>
        {onUsePrompt&&<PromptAction draft={promptDraft} suggestion={prompt} apply={onUsePrompt}/>}
      </div>
    </>}
    {!single&&currentResults.map(result=><article key={result.id}><h4>第 {assetIds.indexOf(result.assetId)+1} 张</h4><p className="caption-text">{result.output.prompt}</p></article>)}
    {single&&onUsePrompt&&(editing||promptDraft)&&<textarea rows={4} aria-label="提示词草稿" value={promptDraft} maxLength={32000}
      onFocus={()=>setEditing(true)} onBlur={()=>setEditing(false)} onChange={event=>onUsePrompt(event.target.value)}/>}
    {children}
  </section>
}

function PromptAction({draft,suggestion,apply}:{draft:string;suggestion:string;apply:(value:string)=>void}) {
  const next=draft.trim()?[draft,suggestion].join('\n\n'):suggestion
  if (next.length>32000) return <p role="alert">追加后的提示词超过 32,000 字符上限。请先整理现有草稿。</p>
  return <button type="button" onClick={()=>apply(next)}>{draft.trim()?'追加到现有草稿':'采用为提示词草稿'}</button>
}
