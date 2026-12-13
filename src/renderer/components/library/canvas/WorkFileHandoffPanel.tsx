import React, { useEffect, useRef, useState } from 'react'
import type { WorkMediaScope, WorkHandoffKind, WorkHandoffReceipt, WorkHandoffRequest, WorkImageReview, WorkImageTransform } from '../../../../shared/contracts/work-media.contract'
import { workspaceWorkMediaActions, type WorkMediaActions } from './work-media-api'
import './work-media.css'
import {ProcessingRecord,WorkImageReviewControls} from './WorkImageReviewControls'
import {DEFAULT_WORK_IMAGE_TRANSFORM, WorkImageTransformControls} from './WorkImageTransformControls'

interface HandoffProps {
  scope: WorkMediaScope
  sourceRevision?:string
  previewRef?:string
  frameId?: string
  frameUnavailable?: boolean
  video?: boolean
  actions?: WorkMediaActions
  onReceipt?: (receipt: WorkHandoffReceipt | undefined) => void
  onKindChange?: () => void
}
async function decodePreview(png:string,width:number,height:number){
  const image=new Image()
  image.src='data:image/png;base64,'+png
  try{await image.decode()}catch{throw Error('无法显示图像预览，请重新核对。')}
  const scale=Math.min(1,1600/width,1600/height)
  if(!Number.isFinite(scale)||width<=0||height<=0||Math.abs(image.naturalWidth-width*scale)>1||
    Math.abs(image.naturalHeight-height*scale)>1)throw Error('预览尺寸与源图或副本不一致，请重新核对。')
}
const unknownCodes = new Set(['WORK_HANDOFF_OPEN_UNKNOWN','WORK_HANDOFF_OPEN_RECORD_UNKNOWN','WORK_HANDOFF_OPEN_SCOPE_CHANGED'])

export function WorkFileHandoffPanel(props:HandoffProps) {
  const {scope, frameId, frameUnavailable}=props
  const subject=JSON.stringify([scope.libraryIdentity,scope.generation,scope.setId,scope.assetId,props.sourceRevision,props.previewRef])
  const previousFrame=useRef<string>()
  const [preferences,setPreferences]=useState(DEFAULT_WORK_IMAGE_TRANSFORM)
  const editing=useRef(false)
  useEffect(()=>{
    if(frameId || frameUnavailable)previousFrame.current=subject
    else if(previousFrame.current!==subject)previousFrame.current=undefined
  },[subject,frameId,frameUnavailable])
  const missing=!frameId && (frameUnavailable || previousFrame.current===subject)
  return <Delivery key={JSON.stringify([subject,frameId,Boolean(missing)])} {...props}
    initialKind={editing.current?'':frameId?'reference-frame':missing?'':'original'}
    startingTransform={preferences} setPreferences={setPreferences}
    setEditing={value=>{editing.current=value}}/>
}

function Delivery({scope,sourceRevision,frameId,video,actions=workspaceWorkMediaActions,onReceipt,onKindChange,
  initialKind,startingTransform,setPreferences,setEditing}:HandoffProps & {
    initialKind:WorkHandoffKind|''
    startingTransform:WorkImageTransform
    setPreferences:(value:WorkImageTransform)=>void
    setEditing:(value:boolean)=>void
  }) {
  const [kind,setKind]=useState(initialKind)
  const [transform,setTransform]=useState(startingTransform)
  const [steps,setSteps]=useState<WorkImageTransform[]>([])
  const [source,setSource]=useState<WorkImageReview>()
  const [proof,setProof]=useState<WorkImageReview>()
  const [reviewing,setReviewing]=useState(false)
  const cancelled=useRef(false)
  const [cancelling,setCancelling]=useState(false)
  const [uncertain,setUncertain]=useState(false)
  const [reconciled,setReconciled]=useState(false)
  const submitted=useRef<WorkHandoffRequest>()
  const [blockedReceipt,setBlockedReceipt]=useState<string>()
  const [receipt,setReceipt]=useState<WorkHandoffReceipt>()
  const [historical,setHistorical]=useState(false)
  const [retained,setRetained]=useState<WorkHandoffReceipt[]>([])
  const [review,setReview]=useState<string>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [listError,setListError]=useState('')
  const [notice,setNotice]=useState('')
  const [listVersion,setListVersion]=useState(0)
  const live=useRef(true),pending=useRef(false),unknown=useRef(new Set<string>())
  const openingKey=receipt?.id??JSON.stringify([kind,transform])
  const openUnknown=unknown.current.has(openingKey)
  const processing=kind==='processed-image'
  const needsSelection=!kind||kind==='reference-frame'&&!frameId||processing&&video&&!frameId
  const needsPreview=processing&&!!actions.reviewImage&&(!proof||!sourceRevision)
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  useEffect(()=>{onReceipt?.(receipt)},[receipt,onReceipt])
  useEffect(()=>{
    if(!actions.list)return
    let active=true
    const load=async()=>{
      try{
        const result=await actions.list!(scope)
        if(!active)return
        if(!result.success)throw Error(result.error)
        setRetained(result.value)
        setListError('')
      }catch{
        if(active)setListError('交付历史读取失败，请重新核对已有副本。')
      }
    }
    void load()
    return()=>{active=false}
  },[scope.libraryIdentity,scope.generation,scope.setId,scope.assetId,actions.list,listVersion])

  function choose(next?:WorkHandoffReceipt) {
    setReceipt(next)
    setHistorical(Boolean(next))
    setReview(undefined)
    setNotice('')
    setError('')
  }
  async function run(task:()=>Promise<void>) {
    if(pending.current)return
    pending.current=true
    setBusy(true)
    setNotice('')
    setError('')
    try{await task()}
    catch(e){if(live.current)setError(e instanceof Error?e.message:'交付操作失败。')}
    finally{
      pending.current=false
      if(live.current)setBusy(false)
    }
  }
  function changeTransform(next:WorkImageTransform,undo=false){
    setSteps(old=>undo?old.slice(0,-1):[...old.slice(-99),transform])
    const {format,quality,resize,stripMetadata}=next
    setPreferences({format,quality,...(resize?{resize}:{}),stripMetadata})
    setTransform(next)
    setProof(undefined)
    choose()
    onKindChange?.()
  }
  function request(action:'prepare'|'open'):WorkHandoffRequest{
    if(!kind)throw Error('请选择交付内容。')
    const expectedSources=sourceRevision?[{assetId:scope.assetId,revision:sourceRevision}]:undefined
    return {...scope,kind,action,...(expectedSources?{expectedSources}:{}),
      ...(kind==='reference-frame'||processing&&video?{frameId}:{}),
      ...(processing?{imageTransform:transform}:{})}
  }
  function preview(){
    if(!actions.reviewImage||!processing||busy||uncertain||cancelling)return
    cancelled.current=false
    void run(async()=>{
      setProof(undefined)
      setReviewing(true)
      choose()
      try{
        if(!sourceRevision)throw Error('来源版本不可用，请重新读取工作集。')
        const result=await actions.reviewImage!(request('prepare'))
        if(!live.current)return
        if(!result.success)throw Error(result.error)
        const next=result.value
        if(typeof next.digest!=='string'||!/^[a-f0-9]{64}$/.test(next.digest)||!next.sourcePng||!next.outputPng ||
           Boolean(frameId)!==(next.frameTicks!==undefined))throw Error('处理结果不完整，请重新预览。')
        await Promise.all([decodePreview(next.sourcePng,next.sourceWidth,next.sourceHeight),
          decodePreview(next.outputPng,next.image.width,next.image.height)])
        if(cancelled.current||!live.current)return
        if(source && source.sourceSha256!==next.sourceSha256)throw Error('来源已变化，请重新打开此素材核对。')
        setSource(next)
        setProof(next)
      }catch(e){
        if(live.current)setSource(undefined)
        throw e
      }finally{if(live.current)setReviewing(false)}
    })
  }
  async function cancelImage(){
    if(cancelling)return
    cancelled.current=true
    setCancelling(true)
    try{
      const result=await actions.cancel()
      if(!live.current)return
      if(!result.success)throw Error(result.error)
      setNotice(result.value.message)
    }catch{
      if(live.current)setError('取消结果未确认，请先核对交付历史。')
    }finally{if(live.current)setCancelling(false)}
  }
  function flagUnknown(){
    setUncertain(true)
    setReconciled(false)
    setProof(undefined)
    setListVersion(n=>n+1)
  }
  function checkDelivery(){
    if(!actions.list)return
    void run(async()=>{
      const latest=await actions.list!(scope)
      if(!live.current)return
      if(!latest.success)throw Error(latest.error)
      setRetained(latest.value)
      setListError('')
      setNotice(latest.value.length?'已读回保留记录，请按名称与摘要核对。':'当前没有已保留的交付副本。')
      setReconciled(true)
    })
  }
  const prepare=(action:'prepare'|'open')=>{
    if(!kind||needsSelection||review||historical&&action==='prepare')return
    if(!(action==='open'&&receipt)&&(needsPreview||uncertain))return
    if(action==='open'&&(actions.downloadOnly||receipt?.unavailable||openUnknown||receipt&&!actions.open))return
    void run(async()=>{
      let replied=false
      try{
        const opening=action==='open'&&receipt
        if(!opening)submitted.current={...request(action),...(processing&&proof?{reviewDigest:proof.digest}:{})}
        const result=opening?await actions.open!(opening.id):await actions.handoff(submitted.current!)
        if(!live.current)return
        if(result.success && action==='open' && receipt && result.value.id!==receipt.id)throw Error('打开回执不匹配。')
        replied=true
        if(!result.success){
          if(!opening){
            if(processing)setProof(undefined)
            if(unknownCodes.has(result.code??'')||result.code==='WORK_HANDOFF_UNKNOWN'||result.code==='LIBRARY_OPERATION_FAILED')flagUnknown()
          }
          if(action==='open'&&unknownCodes.has(result.code??''))unknown.current.add(openingKey)
          throw Error(result.error)
        }
        if(processing&&proof&&!(action==='open'&&receipt)&&
          (result.value.kind!=='processed-image'||result.value.sha256!==proof.sha256)){
          setBlockedReceipt(result.value.id)
          flagUnknown()
          throw Error('副本与预览不一致，已暂停交付。请核对保留记录。')
        }
        setReceipt(result.value)
        setListVersion(n=>n+1)
      }catch(cause){
        if(replied)throw cause
        if(!(action==='open'&&receipt))flagUnknown()
        setListVersion(n=>n+1)
        if(action==='open'){
          unknown.current.add(openingKey)
          throw Error('打开结果未确认。请核对接收应用，暂不重复打开。')
        }
        throw Error('副本准备结果未确认，请先核对交付历史。')
      }
    })
  }
  const clear=()=>{
    if(!review||!actions.clear||receipt?.id!==review)return
    void run(async()=>{
      const result=await actions.clear!(review)
      if(!live.current)return
      if(!result.success)throw Error(result.error)
      setRetained(items=>items.filter(item=>item.id!==review))
      choose()
      setNotice(result.value.message)
      setListVersion(n=>n+1)
    })
  }
  return <section className="work-file-handoff" aria-label="交付文件">
    <h3>交付文件</h3>
    <p>只交付独立副本。请在接收应用核对内容，读完后再清理。</p>
    <label>交付内容
      <select aria-label="交付内容" value={kind} disabled={busy||uncertain} onChange={e=>{
        onKindChange?.()
        setEditing(e.target.value==='processed-image')
        setKind(e.target.value as WorkHandoffKind)
        setProof(undefined)
        setSource(undefined)
        choose()
      }}>
        {!kind&&<option disabled value="">请重新选择交付内容</option>}
        {frameId&&<option value="reference-frame">所选参考帧 · PNG</option>}
        <option value="original">原件副本{video?' · MP4':''}</option>
        <option value="preview">预览副本 · 图片</option>
        {!video&&<>
          <option value="compatible-png">兼容导出 · PNG（保留图像尺寸）</option>
        </>}
        {(!video||frameId)&&<option value="processed-image">{video?'处理所选参考帧':'图像处理'} · 裁剪、标记与格式</option>}
      </select>
    </label>
    {needsSelection&&<p role="alert">{video?'原选参考帧已不可用或已变化。请重新选择参考帧或明确选择其他交付内容。':'素材版本已变化。请核对当前素材并重新选择交付内容。'}</p>}
    {processing&&!historical&&<>
      <WorkImageTransformControls value={transform} disabled={busy||uncertain} onChange={changeTransform}/>
      {actions.reviewImage&&<WorkImageReviewControls transform={transform} disabled={busy||uncertain||cancelling} change={changeTransform}
        source={source} proof={proof} preview={preview} working={reviewing}
        undo={steps.length?()=>changeTransform(steps[steps.length-1],true):undefined}/>}
    </>}
    {processing&&busy&&!historical&&<button disabled={cancelling} onClick={()=>void cancelImage()}>取消本窗图像处理</button>}
    {uncertain&&<div>
      <p>上次交付尚未核实。请先查看已保留的副本，避免重复生成。</p>
      {actions.list&&<button disabled={busy} onClick={checkDelivery}>核对交付记录</button>}
      {reconciled&&<button disabled={busy} onClick={()=>{
        if(submitted.current)actions.acknowledgeUnknown?.(submitted.current)
        submitted.current=undefined
        setUncertain(false)
        choose()
      }}>已核对记录，返回编辑</button>}
    </div>}
    {historical&&<p>正在核对历史副本。<button disabled={busy} onClick={()=>choose()}>返回当前交付内容</button></p>}
    <div className="ui-actions">
      <button disabled={busy||needsSelection||needsPreview||uncertain||historical||Boolean(review)} onClick={()=>prepare('prepare')}>准备交付副本</button>
      {actions.downloadOnly?<span>请下载副本后在本机打开。</span>:<button disabled={busy||Boolean(receipt?.unavailable)||openUnknown||needsSelection||(!receipt&&(needsPreview||uncertain))||Boolean(review)||Boolean(receipt&&!actions.open)}
        onClick={()=>prepare('open')}>用默认应用打开副本</button>}
    </div>
    {receipt&&<div role="status">
      <p>{receipt.fileName} · {(receipt.bytes/1024).toFixed(1)} KiB</p>
      <p>{receipt.unavailable||receipt.message}</p>
      {receipt.image&&<p>{receipt.image.width} × {receipt.image.height} · {receipt.image.format.toUpperCase()} · {receipt.image.metadataPolicy==='stripped'?'元数据已删除':`实际保留元数据：${receipt.image.retainedMetadata.join('、')||'无'}`}{receipt.image.jpegAlphaFlattened?' · 透明区域已转白底':''}</p>}
      {receipt.processing&&<ProcessingRecord record={receipt.processing} sha256={receipt.sha256}/>}
      {!receipt.unavailable&&!actions.drag&&<a href={'/media/handoff/'+encodeURIComponent(receipt.id)} download={receipt.fileName}>下载交付副本</a>}
      {!receipt.unavailable&&actions.drag&&<button disabled={busy||Boolean(review)} draggable onDragStart={e=>{
        e.preventDefault()
        void run(async()=>{
          const reply=await actions.drag!(receipt.id)
          if(!reply.success)throw Error(reply.error)
          if(live.current)setNotice(reply.value.message)
        })
      }}>拖动此副本到创作应用</button>}
      {actions.clear&&<button disabled={busy||Boolean(review)} onClick={()=>setReview(receipt.id)}>清理这份交付副本</button>}
    </div>}
    {retained.length>0&&<details><summary>已保留的交付副本 · {retained.length}</summary>
      <ul>{retained.map(item=><li key={item.id}>
        <button disabled={busy||item.id===blockedReceipt||needsSelection&&!item.unavailable} aria-pressed={receipt?.id===item.id} onClick={()=>choose(item)}>
          {item.fileName} · {item.unavailable?'暂停交付':item.status==='open-rejected'?'接收被拒绝':'副本已保留'}
        </button>
        {item.unavailable&&<p>{item.unavailable}</p>}
      </li>)}</ul>
    </details>}
    {review&&receipt?.id===review&&<div role="alertdialog" aria-label="清理交付副本">
      <p>确认接收应用已经读完「{receipt.fileName}」。副本将移至系统回收站，库中原件和参考帧保持。</p>
      <button disabled={busy} onClick={()=>setReview(undefined)}>继续保留</button>
      <button disabled={busy} onClick={clear}>接收应用已读完，清理副本</button>
    </div>}
    {notice&&<p role="status">{notice}</p>}
    {listError&&<p role="alert">{listError} <button onClick={()=>setListVersion(n=>n+1)}>重试读取</button></p>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
