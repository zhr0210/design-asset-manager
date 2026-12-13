import React, { useEffect, useRef, useState } from 'react'
import type { WorkMediaScope, WorkHandoffKind, WorkHandoffReceipt, WorkImageTransform } from '../../../../shared/contracts/work-media.contract'
import { workspaceWorkMediaActions, type WorkMediaActions } from './work-media-api'
import './work-media.css'
import {DEFAULT_WORK_IMAGE_TRANSFORM, WorkImageTransformControls} from './WorkImageTransformControls'

interface HandoffProps {
  scope: WorkMediaScope
  sourceRevision?:string
  frameId?: string
  frameUnavailable?: boolean
  video?: boolean
  actions?: WorkMediaActions
  onReceipt?: (receipt: WorkHandoffReceipt | undefined) => void
  onKindChange?: () => void
}
const unknownCodes = new Set(['WORK_HANDOFF_OPEN_UNKNOWN','WORK_HANDOFF_OPEN_RECORD_UNKNOWN','WORK_HANDOFF_OPEN_SCOPE_CHANGED'])

export function WorkFileHandoffPanel(props:HandoffProps) {
  const {scope, frameId, frameUnavailable}=props
  const subject=JSON.stringify([scope.libraryIdentity,scope.generation,scope.setId,scope.assetId,props.sourceRevision])
  const previousFrame=useRef<string>()
  const [transform,setTransform]=useState(DEFAULT_WORK_IMAGE_TRANSFORM)
  useEffect(()=>{
    if(frameId || frameUnavailable)previousFrame.current=subject
    else if(previousFrame.current!==subject)previousFrame.current=undefined
  },[subject,frameId,frameUnavailable])
  const missing=!frameId && (frameUnavailable || previousFrame.current===subject)
  return <Delivery key={JSON.stringify([subject,frameId,Boolean(missing)])} {...props}
    initialKind={frameId?'reference-frame':missing?'':'original'}
    transform={transform} setTransform={setTransform}/>
}

function Delivery({scope,sourceRevision,frameId,video,actions=workspaceWorkMediaActions,onReceipt,onKindChange,
  initialKind,transform,setTransform}:HandoffProps & {
    initialKind:WorkHandoffKind|''
    transform:WorkImageTransform
    setTransform:(value:WorkImageTransform)=>void
  }) {
  const [kind,setKind]=useState(initialKind)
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
  const needsSelection=!kind||kind==='reference-frame'&&!frameId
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
  const prepare=(action:'prepare'|'open')=>{
    if(!kind||needsSelection||review||historical&&action==='prepare')return
    if(action==='open'&&(actions.downloadOnly||receipt?.unavailable||openUnknown||receipt&&!actions.open))return
    void run(async()=>{
      let replied=false
      try{
        const result=action==='open'&&receipt
          ? await actions.open!(receipt.id)
          : await actions.handoff({...scope,kind,action,...(sourceRevision?{expectedSources:[{assetId:scope.assetId,revision:sourceRevision}]}:{}),...(kind==='reference-frame'?{frameId}:{}),
              ...(kind==='processed-image'?{imageTransform:transform}:{})})
        if(!live.current)return
        if(result.success && action==='open' && receipt && result.value.id!==receipt.id)throw Error('打开回执不匹配。')
        replied=true
        if(!result.success){
          if(action==='open'&&unknownCodes.has(result.code??''))unknown.current.add(openingKey)
          throw Error(result.error)
        }
        setReceipt(result.value)
        setListVersion(n=>n+1)
      }catch(cause){
        if(replied)throw cause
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
      <select aria-label="交付内容" value={kind} disabled={busy} onChange={e=>{
        onKindChange?.()
        setKind(e.target.value as WorkHandoffKind)
        choose()
      }}>
        {!kind&&<option disabled value="">请重新选择交付内容</option>}
        {frameId&&<option value="reference-frame">所选参考帧 · PNG</option>}
        <option value="original">原件副本{video?' · MP4':''}</option>
        <option value="preview">预览副本 · 图片</option>
        {!video&&<>
          <option value="compatible-png">兼容导出 · PNG（保留图像尺寸）</option>
          <option value="processed-image">图像处理 · 缩放与格式转换</option>
        </>}
      </select>
    </label>
    {needsSelection&&<p role="alert">原选参考帧已不可用。请重新选择参考帧或明确选择其他交付内容。</p>}
    {kind==='processed-image'&&!historical&&<WorkImageTransformControls value={transform} disabled={busy}
      onChange={value=>{onKindChange?.();setTransform(value);choose()}}/>}
    {historical&&<p>正在核对历史副本。<button disabled={busy} onClick={()=>choose()}>返回当前交付内容</button></p>}
    <div className="ui-actions">
      <button disabled={busy||needsSelection||historical||Boolean(review)} onClick={()=>prepare('prepare')}>准备交付副本</button>
      {actions.downloadOnly?<span>请下载副本后在本机打开。</span>:<button disabled={busy||Boolean(receipt?.unavailable)||openUnknown||needsSelection||Boolean(review)||Boolean(receipt&&!actions.open)}
        onClick={()=>prepare('open')}>用默认应用打开副本</button>}
    </div>
    {receipt&&<div role="status">
      <p>{receipt.fileName} · {(receipt.bytes/1024).toFixed(1)} KiB</p>
      <p>{receipt.unavailable||receipt.message}</p>
      {receipt.image&&<p>{receipt.image.width} × {receipt.image.height} · {receipt.image.format.toUpperCase()} · {receipt.image.metadataPolicy==='stripped'?'元数据已删除':`实际保留元数据：${receipt.image.retainedMetadata.join('、')||'无'}`}{receipt.image.jpegAlphaFlattened?' · 透明区域已转白底':''}</p>}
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
        <button disabled={busy||needsSelection&&!item.unavailable} aria-pressed={receipt?.id===item.id} onClick={()=>choose(item)}>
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
