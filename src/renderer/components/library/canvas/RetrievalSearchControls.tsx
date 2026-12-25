import { whileWorkspaceReady } from '../../../workspace-background-reads'
import React,{useCallback,useEffect,useRef,useState} from 'react'
import {requireWorkspaceClient} from '../../../workspace-client'
import {canSearchByImage,type RetrievalScope,type RetrievalCoverage,type QueryFileReview} from '../../../../shared/contracts/retrieval-workspace.contract'
import type {SearchOptions} from './useHostAssetSearch'
export default function RetrievalSearchControls(p:{observeCoverage:(coverage:RetrievalCoverage)=>void;assets:readonly {id:string;title:string}[];onStatus?:(status:{busy:boolean;error:string})=>void;scope:RetrievalScope;options:SearchOptions;setOptions:(v:SearchOptions)=>void;selectedIds:string[];selectedAsset?:{id:string;title:string;fileType?:string;revision?:string}|null}) {
  const [coverage,setCoverage]=useState<RetrievalCoverage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[file,setFile]=useState<QueryFileReview|null>(null)
  useEffect(()=>{p.onStatus?.({busy,error})},[busy,error,p.onStatus])
  const key=JSON.stringify(p.scope)
  const client=requireWorkspaceClient().retrieval
  const current=useRef(p)
  current.current=p
  const active=useRef(false)
  const pickerId=useRef<string|null>(null)
  const cancelPicker=useCallback(()=>{
    const id=pickerId.current
    pickerId.current=null
    if(id)void client.cancelSelection(id).catch(()=>{})
  },[client])
  useEffect(()=>()=>cancelPicker(),[cancelPicker,p.options])
  useEffect(()=>requireWorkspaceClient().onConnectionChanged?.(state=>{
    if(!state.connected)cancelPicker()
  }),[cancelPicker])
  const readSequence=useRef(0)
  const polling=useRef(false)
  const refreshTimer=useRef<ReturnType<typeof setTimeout>>()
  const [readFailed,setReadFailed]=useState(false)
  const recheckScope=useRef(false)
  const read=useCallback(async()=>{
    if(!polling.current)return
    clearTimeout(refreshTimer.current)
    const sequence=++readSequence.current
    if(recheckScope.current){
      const projection=await requireWorkspaceClient().library.inspect().catch(()=>null)
      if(sequence!==readSequence.current)return
      if(projection?.state!=='ready'||projection.identity!==p.scope.libraryIdentity||projection.generation!==p.scope.generation){
        setReadFailed(true)
        setCoverage(null)
        return
      }
      recheckScope.current=false
    }
    const value=await client.coverage(p.scope).catch(()=>null)
    if(active.current&&sequence===readSequence.current){
      setCoverage(value)
      setReadFailed(!value)
      if(value){
        current.current.observeCoverage(value)
        refreshTimer.current=setTimeout(read,3000)
      }
    }
  },[key,client])
  useEffect(()=>{
    active.current=true
    const stop=whileWorkspaceReady(resuming=>{
      if(resuming)recheckScope.current=true
      polling.current=true
      void read()
      return()=>{polling.current=false;readSequence.current++;clearTimeout(refreshTimer.current)}
    })
    return()=>{active.current=false;stop()}
  },[read,p.assets])
  useEffect(()=>{
    if(!file)return
    const timer=setTimeout(()=>{
      const {options,setOptions}=current.current
      if(options.example?.grant===file.grant)setOptions({...options,example:{}})
    },Math.max(0,file.expiresAt-Date.now()))
    return()=>{clearTimeout(timer);void client.releaseFile(file.grant).catch(()=>{})}
  },[file,client])
  useEffect(()=>{
    if(file&&p.options.example?.grant!==file.grant)setFile(null)
  },[file,p.options.example?.grant])
  const chooseFile=async()=>{
    const attempt=crypto.randomUUID()
    pickerId.current=attempt
    setBusy(true);setError('')
    try{
      const value=await client.selectFile(p.scope,attempt)
      if(!value)return
      if(!active.current||pickerId.current!==attempt||current.current.options!==p.options||value.expiresAt<=Date.now()){
        void client.releaseFile(value.grant).catch(()=>{})
        if(active.current)setError('查找条件已变化或授权已到期，请重新选择。')
        return
      }
      setFile(value)
      p.setOptions({...p.options,example:{grant:value.grant}})
    }catch(e){if(active.current&&pickerId.current===attempt)setError(controlError(e))}
    finally{
      if(pickerId.current===attempt)pickerId.current=null
      if(active.current)setBusy(false)
    }
  }
  const clearExample=()=>{p.setOptions({...p.options,example:undefined});setFile(null);setError('')}
  const available=canSearchByImage(coverage)
  const useSelected=()=>{
    const asset=p.selectedAsset
    if(!asset)return
    if(asset.fileType?.toLowerCase()==='mp4'){
      setError('当前以图检索支持图片。MP4 可用文字搜索找回，在素材详情中播放。')
      return
    }
    if(!asset.revision){setError('无法确认这张图片的版本，请重新选择。');return}
    setError('')
    setFile(null)
    p.setOptions({...p.options,example:{assetId:asset.id,revision:asset.revision}})
  }
  return <section aria-label="以图查找与搜索方式" className="retrieval-search-controls">
    <h3>以图查找</h3>
    <div className="retrieval-search-row">
      <button disabled={!available||!p.selectedAsset||busy} onClick={useSelected}>查找当前素材的相似图</button>
      <button disabled={!available||busy} onClick={()=>void chooseFile()}>选择一张图找相似</button>
      {!available&&!readFailed&&<p>以图查找不可用。到“设置 → AI”安装或连接 AI 后，图片会自动准备。</p>}
      {p.options.example&&<><span>{p.options.example.assetId?'已选库内图片':file&&file.grant===p.options.example.grant?file.name:'请重新选择外部图片'}</span><button onClick={clearExample}>清除示例图</button></>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {readFailed&&<p role="alert">暂时无法以图查找。<button onClick={()=>void read()}>重试</button></p>}
    <h3>搜索方式</h3>
    <div className="retrieval-search-row">
      <label>查找方式 <select aria-label="素材查找方式" value={p.options.mode} onChange={e=>{setFile(null);p.setOptions({...p.options,mode:e.target.value as SearchOptions['mode'],example:undefined})}}>
        <option value="auto">自动</option><option value="lexical">文字与标签</option><option value="semantic">画面含义 · 中英文</option><option value="hybrid">文字＋画面含义</option></select></label>
    </div>
  </section>
}

function controlError(error: unknown) {
  if (String(error).includes('RETRIEVAL_QUERY_FILE_TOO_LARGE')) return '请选择小于 4 MB 的图片。'
  if (String(error).includes('RETRIEVAL_IMAGE_UNSUPPORTED')) return '请选择单帧 PNG、JPEG 或 WebP 图片。'
  return '未能读取图片，请重新选择。'
}
