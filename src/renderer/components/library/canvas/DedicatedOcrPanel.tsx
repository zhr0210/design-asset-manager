import {OcrRegionPanel} from './OcrRegionPanel'
import { getWorkspaceClient } from '../../../workspace-client'
import {ocrDraftKey,getOcrDraft,holdOcrDraft,discardOcrDraft,restoreOcrDraft,updateOcrDraftMismatch,adoptOcrDraftBaseline} from './ocr-drafts'
import { recoveredWorkspaceDraft } from '../../../workspace-drafts'
import React,{useEffect,useRef,useState} from 'react'
import {Copy} from 'lucide-react'
import type {Asset} from '../../../stores/asset.store'
import {effectiveTranscription,transcriptionId,transcriptionSource,type OcrApi,type OcrScope,type OcrSnapshot,type OcrStatus,type OcrReview} from '../../../../shared/contracts/asset-ocr.contract'
export function DedicatedOcrPanel({asset,scope,assetIds,memberApi,preview}:{preview?:string;asset:Asset;scope:OcrScope;assetIds?:string[];memberApi?:OcrApi}){
 const api=memberApi??getWorkspaceClient()?.assetOcr as OcrApi | undefined
 const draftKey=ocrDraftKey(scope),retained=getOcrDraft(draftKey)
 const [snapshot,setSnapshot]=useState<OcrSnapshot|null>(retained?.snapshot??null),[status,setStatus]=useState<OcrStatus|null>(null),[review,setReview]=useState<OcrReview|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[statusError,setStatusError]=useState(''),[message,setMessage]=useState(''),[editing,setEditing]=useState(!!retained),[draft,setDraft]=useState(retained?.text??''),[recoveryMismatch,setRecoveryMismatch]=useState(retained?.mismatch??false)
 const life=useRef(0),readSequence=useRef(0),statusSequence=useRef(0),pending=useRef(false),snapshotRef=useRef(snapshot),dirtyRef=useRef(false),draftRef=useRef(draft);snapshotRef.current=snapshot;draftRef.current=draft
 const [peer,setPeer]=useState<OcrSnapshot|null>(null)
 const [allowUpgrade,setAllowUpgrade]=useState(false)
 const [selectingRegion,setSelectingRegion]=useState(false)
 const base=snapshot?effectiveTranscription(snapshot):''
 const canCorrect=Boolean(snapshot&&transcriptionId(snapshot))
 const needsUpgrade=Boolean(snapshot?.visual&&(snapshot.schemaVersion??0)<20)
 const resetReview=()=>{setPeer(null);setRecoveryMismatch(false);setAllowUpgrade(false)}
 dirtyRef.current=editing&&(recoveryMismatch||draft!==base)
 const running=status?.job?.state==='running',ids=assetIds?.length?assetIds:[asset.id]
 const read=async()=>{
  if(!api)return;const version=life.current,request=++readSequence.current
  try{
   const r=await api.read(scope);if(version!==life.current||request!==readSequence.current)return;if(!r.ok){setError(r.error);return}
   if(dirtyRef.current){
    const mismatch=getOcrDraft(draftKey)?updateOcrDraftMismatch(draftKey,r.value):snapshotRef.current?.revision!==r.value.revision||!snapshotRef.current||transcriptionId(snapshotRef.current)!==transcriptionId(r.value)
    setRecoveryMismatch(mismatch)
    setPeer(mismatch?r.value:null)
    if(mismatch)setAllowUpgrade(false)
    if(mismatch)setMessage('识别结果已更新，修订草稿已保留。请核对后明确采用当前版本。')
    return
   }
   const recovered=recoveredWorkspaceDraft({...scope,kind:'ocr',entityId:scope.assetId})
   if(recovered){
    const originalBase=recovered.base as {revision:number;evidenceId?:string}
    restoreOcrDraft(draftKey,r.value,String(recovered.value),originalBase)
    const mismatch=getOcrDraft(draftKey)!.mismatch
    setPeer(mismatch?r.value:null);setSnapshot(r.value);setDraft(String(recovered.value));setEditing(true);setRecoveryMismatch(mismatch)
    if(mismatch)setError('识别版本已变化，恢复文字仍保留。请核对当前文字，再明确采用新版本。')
   }else{setSnapshot(r.value);setDraft(effectiveTranscription(r.value))}
  }catch{if(version===life.current&&request===readSequence.current)setError('OCR 结果暂时无法读取，请重试。')}
 }
 const loadStatus=async()=>{if(!api)return;const version=life.current,request=++statusSequence.current;try{const r=await api.status();if(version!==life.current||request!==statusSequence.current)return;if(r.ok){setStatus(r.value);setStatusError('')}else setStatusError(r.error)}catch{if(version===life.current&&request===statusSequence.current)setStatusError('无法读取本地 OCR 状态。')}}
 useEffect(()=>{life.current++;void read();void loadStatus();const stop=api?.onChanged(event=>{if(event.libraryIdentity===scope.libraryIdentity&&event.generation===scope.generation&&event.assetId===scope.assetId)void read()}),stopRuntime=api?.onRuntimeChanged?.(()=>{void loadStatus()});return()=>{life.current++;statusSequence.current++;stop?.();stopRuntime?.()}},[api,scope.libraryIdentity,scope.generation,scope.assetId])
 useEffect(()=>{if(!running)return;let stopped=false;const poll=async()=>{await loadStatus();if(!stopped)timer=setTimeout(()=>void poll(),600)};let timer=setTimeout(()=>void poll(),600);return()=>{stopped=true;clearTimeout(timer)}},[running,api])
 const selected=JSON.stringify(ids)
 const reviewToken=useRef(0),reviewReceipt=useRef<string>()
 const releaseReview=()=>{
  reviewToken.current++
  const receipt=reviewReceipt.current
  reviewReceipt.current=undefined
  if(receipt)void api?.cancel(receipt).catch(()=>{})
 }
 useEffect(()=>{setReview(null);return releaseReview},[api,draftKey,selected])
 const act=async(operation:()=>Promise<void>)=>{if(pending.current)return;const version=life.current;pending.current=true;++readSequence.current;setBusy(true);setError('');setMessage('');try{await operation()}catch(e){if(version===life.current)setError(e instanceof Error?e.message:'OCR 操作未完成，请重试。')}finally{if(version===life.current){pending.current=false;setBusy(false)}}}
 const accept=<T,>(r:{ok:true;value:T}|{ok:false;error:string})=>{if(!r.ok)throw Error(r.error);return r.value}
 const prepareFull=async()=>{
  if(!api)return
  releaseReview()
  const request=reviewToken.current
  const value=accept(await api.prepare({libraryIdentity:scope.libraryIdentity,generation:scope.generation,assetIds:ids}))
  if(request!==reviewToken.current){void api.cancel(value.receipt).catch(()=>{});return}
  reviewReceipt.current=value.receipt
  setReview(value)
 }
 const confirmFull=async()=>{
  if(!api||!review)return
  const version=life.current
  reviewReceipt.current=undefined
  setReview(null)
  try{
   const job=accept(await api.run(review.receipt))
   if(version===life.current){++statusSequence.current;setStatus(v=>v?{...v,job}:null)}
  }catch(e){
   if(version===life.current)await loadStatus()
   throw e
  }
 }
 const currentText=snapshot?base:api?'':asset.ocr?.text??asset.aiOcrText??''
 const byModel=snapshot?.evidence?.observation.engine==='vision-model'
 const dedicated=snapshot?snapshot.evidence:api?null:asset.ocr
 const edited=snapshot?snapshot.editedText!==null:asset.ocr?.edited
 const adopt=async()=>{
  const version=life.current,request=++readSequence.current
  const latest=accept(await api!.read(scope))
  if(version!==life.current)return
  if(request!==readSequence.current)throw Error('读取期间识别结果有变化，文字仍保留。请重新核对当前版本。')
  if(!transcriptionId(latest))throw Error('当前没有可用识别结果，请先取消修订并重新识别。')
  if(peer&&(latest.assetRevision!==peer.assetRevision||latest.revision!==peer.revision||transcriptionId(latest)!==transcriptionId(peer))){
   setPeer(latest)
   throw Error('当前文字再次变化，请核对最新内容。')
  }
  ++readSequence.current
  snapshotRef.current=latest
  setSnapshot(latest)
  resetReview()
  adoptOcrDraftBaseline(draftKey,latest,draftRef.current)
  setMessage('已明确采用当前识别版本，请核对后保存修订。')
 }
 const correct=async(submitted:string|null)=>{
  if(!api||!snapshot||recoveryMismatch||!transcriptionId(snapshot)||needsUpgrade&&!allowUpgrade)return
  const version=life.current
  const result=await api.correct({...scope,sessionToken:snapshot.sessionToken,expectedRevision:snapshot.revision,
   evidenceId:transcriptionId(snapshot)!,text:submitted,
   ...(snapshot.assetRevision?{expectedAssetRevision:snapshot.assetRevision}:{}),
   ...(snapshot.visual?{expectedSchemaVersion:snapshot.schemaVersion,allowUpgrade:needsUpgrade&&allowUpgrade}:{})})
  if(version!==life.current)return
  if(!result.ok){await read();throw Error(result.error)}
  const next=result.value
  ++readSequence.current
  snapshotRef.current=next
  setSnapshot(next)
  resetReview()
  if(submitted===null){setMessage('已恢复识别结果');return}
  if(draftRef.current===submitted){
   discardOcrDraft(draftKey)
   dirtyRef.current=false
   setEditing(false)
   setMessage('识别文字已修订并保存')
  }else{
   adoptOcrDraftBaseline(draftKey,next,draftRef.current)
   dirtyRef.current=true
   setMessage('本次提交已保存，随后输入仍保留为未保存修订。')
  }
 }
 return <section className="detail-section dedicated-ocr" aria-label="专用文字识别">
  <h3>画面文字</h3>
  {!dedicated&&currentText&&<small className="subtle">来自看图模型的推测，尚未逐字核对</small>}
  {recoveryMismatch&&<strong>草稿基于此前的识别结果</strong>}
  {currentText?<p className="ocr-content">{currentText}</p>:<p className="subtle">{edited?'文字已修订为空。':dedicated?'当前预览未检出文字。':api&&!snapshot?(error?'暂时无法核对画面文字。':'正在读取画面文字…'):'尚无专用 OCR 结果。'}</p>}
  {api?<>
   <div className="ocr-actions"><button disabled={busy||running||!status?.configured||ids.length>8||editing||!!review||selectingRegion} onClick={()=>void act(prepareFull)}>{dedicated?'重新识别文字':`识别文字${ids.length>1?`（${ids.length} 份）`:''}`}</button></div>
   {!status?.configured&&<small className="subtle">连接推理主机后就能识别文字，也可以选择本机已安装且可信的 OCR 环境；识别时会运行其中的 Python，不会自动下载。</small>}
   {ids.length>8&&<p className="subtle">每批最多 8 份素材，请缩小选择范围。</p>}
   {review&&<div className="ocr-review" role="region" aria-label={review.remote?'确认识别文字':'确认本地 OCR'}><p>{review.runtimeLabel} · {review.count} 份素材，{review.remote?'会把最长边 1600 像素的预览发送到你的推理主机，原图留在本机。':'仅处理最长边 1600 像素的受控预览，不外发图片。'}</p>{review.requiresUpgrade&&<p>首次保存将当前素材库升级到 v8，旧版应用可能无法打开；取消不会升级。</p>}<button disabled={busy} onClick={()=>{releaseReview();setReview(null)}}>取消识别</button><button disabled={busy} onClick={()=>void act(confirmFull)}>确认识别并保存</button></div>}
   {status?.configured===false&&<div className="ocr-actions"><button disabled={busy||running||selectingRegion} onClick={()=>void act(async()=>{const version=life.current,request=++statusSequence.current;const value=accept(await api.configure());if(version===life.current&&request===statusSequence.current)setStatus(value)})}>选择本地 OCR 环境</button></div>}
   {status?.job&&(running||status.job.items.some(i=>i.assetId===asset.id))&&<div role="status" className="ocr-job"><span>{running?'OCR 识别中':({completed:'OCR 识别完成',partial:'OCR 部分完成',failed:'OCR 识别失败',cancelled:'OCR 已取消'} as const)[status.job.state as Exclude<typeof status.job.state,'running'>]} · {status.job.items.filter(i=>i.state==='completed').length}/{status.job.items.length}</span>{running&&<button disabled={busy} onClick={()=>void act(async()=>{accept(await api.cancel());await loadStatus()})}>取消 OCR 批次</button>}{status.job.items.filter(i=>i.error).map(i=><p key={i.assetId}>{i.error}</p>)}</div>}
   {snapshot&&canCorrect&&!editing&&<div className="ocr-actions">
    <button disabled={busy||running} onClick={()=>{setDraft(base);resetReview();setEditing(true)}}>修订识别文字</button>
    {currentText&&<button disabled={busy} onClick={()=>void act(async()=>{
      await navigator.clipboard.writeText(currentText)
      setMessage('已复制识别文字')
    })}><Copy size={12}/>复制文字</button>}
   </div>}
   {!editing&&!review&&snapshot&&canCorrect&&status?.configured&&!['svg','mp4'].includes(asset.fileType)&&
    <OcrRegionPanel key={JSON.stringify([draftKey,transcriptionId(snapshot),snapshot.revision,snapshot.assetRevision])}
      api={api} scope={scope} snapshot={snapshot} disabled={busy||running} title={asset.title||asset.fileName}
      preview={preview??asset.thumbnailPath} onOpenChange={setSelectingRegion} onAppend={text=>{
       draftRef.current=text
       dirtyRef.current=true
       holdOcrDraft(draftKey,snapshot,text)
       setDraft(text);resetReview();setEditing(true);setMessage('已追加局部文字，请核对全文后保存。')
      }}/>}
   {editing&&snapshot&&<div className="ocr-editor">
    <textarea aria-label="修订识别文字" maxLength={16000} value={draft} onChange={e=>{
      const text=e.target.value
      draftRef.current=text
      setDraft(text)
      if(text===base&&!recoveryMismatch)discardOcrDraft(draftKey)
      else holdOcrDraft(draftKey,snapshot,text)
    }}/>
    {recoveryMismatch&&<div className="ocr-review">
      <strong>当前库中的文字</strong>
      <p className="ocr-content">{peer&&transcriptionId(peer)?effectiveTranscription(peer)||'当前文字为空。':'未找到可核对的原文。'}</p>
      <button disabled={busy} onClick={()=>void act(adopt)}>核对后采用当前识别版本</button>
    </div>}
    {needsUpgrade&&!recoveryMismatch&&<label className="ocr-upgrade">
      <input type="checkbox" checked={allowUpgrade} disabled={busy} onChange={e=>setAllowUpgrade(e.target.checked)}/>
      同意备份数据库并升级到 v20，以单独保存视觉文字修订。旧版应用将无法打开。
      {(snapshot.schemaVersion??20)<16&&'旧工作集备注和用色将从当前库移除，请先另存所需内容。'}
    </label>}
    <div className="ocr-actions">
      <button disabled={busy} onClick={()=>{discardOcrDraft(draftKey);dirtyRef.current=false;setEditing(false);resetReview();void read()}}>取消修订</button>
      <button disabled={busy||!dirtyRef.current||recoveryMismatch||!canCorrect||needsUpgrade&&!allowUpgrade} onClick={()=>void act(()=>correct(draft))}>保存文字修订</button>
    </div>
   </div>}
   {snapshot&&canCorrect&&edited&&!editing&&<details>
    <summary>查看原识别文字</summary>
    <p className="ocr-content">{transcriptionSource(snapshot)||'原识别结果为空。'}</p>
    <button disabled={busy||running} onClick={()=>void act(()=>correct(null))}>恢复原识别文字</button>
   </details>}
  </>:<p className="subtle">当前窗口不提供专用 OCR 操作。</p>}
  {(error||statusError)&&<p role="alert">{error||statusError}<button onClick={()=>{setError('');setStatusError('');void read();void loadStatus()}}>重试读取 OCR</button></p>}{message&&<p role="status">{message}</p>}
  {(dedicated||snapshot?.visual||currentText)&&<details className="ocr-details"><summary>识别详情</summary>
  {dedicated&&byModel?<small className="subtle ai-provenance">推理主机识别{edited?' · 已修订':''}</small>:dedicated?<small className="subtle ai-provenance">专用 OCR · 受控预览 · {edited?'已修订':'识别结果'} · {'observation' in dedicated?dedicated.observation.blocks.length:dedicated.blockCount} 个文字区域</small>
    :snapshot?.visual||currentText?<small className="subtle ai-provenance">视觉模型文字推测 · 尚未经专用 OCR 核验{edited?' · 已修订':''}</small>:null}
  {snapshot?.visual&&<small className="subtle ai-provenance">{snapshot.visual.model} · {new Date(snapshot.visual.createdAt).toLocaleString()} · 整张受控预览。没有可靠文字框，需手动选择遮挡位置。</small>}
  {snapshot?.evidence&&<small className="subtle ai-provenance">{byModel?'':'RapidOCR '}{snapshot.evidence.observation.version} · {snapshot.evidence.observation.width} × {snapshot.evidence.observation.height} · {new Date(snapshot.evidence.createdAt).toLocaleString()} {byModel?'· 没有文字位置，遮挡需手动框选。':edited&&'· 修订没有改变原文字框。'}</small>}
  {api&&status?.configured&&<div className="ocr-actions"><button disabled={busy||running||selectingRegion} onClick={()=>void act(async()=>{const version=life.current,request=++statusSequence.current;const value=accept(await api.configure());if(version===life.current&&request===statusSequence.current)setStatus(value)})}>选择本地 OCR 环境</button></div>}
  </details>}
 </section>
}
