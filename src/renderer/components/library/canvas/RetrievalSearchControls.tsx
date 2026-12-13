import React,{useCallback,useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {requireWorkspaceClient} from '../../../workspace-client'
import {canSearchByImage,type RetrievalScope,type RetrievalCoverage,type QueryFileReview} from '../../../../shared/contracts/retrieval-workspace.contract'
import type {SearchOptions} from './useHostAssetSearch'
export default function RetrievalSearchControls(p:{assets:readonly {id:string}[];onStatus?:(status:{busy:boolean;error:string})=>void;scope:RetrievalScope;options:SearchOptions;setOptions:(v:SearchOptions)=>void;selectedIds:string[];selectedAsset?:{id:string;title:string;fileType?:string;revision?:string}|null;reload():void}) {
  const [coverage,setCoverage]=useState<RetrievalCoverage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[range,setRange]=useState<'selected'|'whole-library'>('selected'),[confirm,setConfirm]=useState(false),[file,setFile]=useState<QueryFileReview|null>(null)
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
  const read=useCallback(async()=>{
    const sequence=++readSequence.current
    const value=await client.coverage(p.scope).catch(()=>null)
    if(active.current&&sequence===readSequence.current)setCoverage(value)
  },[key,client])
  useEffect(()=>{
    active.current=true
    const refresh=()=>void read()
    refresh()
    const timer=setInterval(refresh,3000)
    return()=>{active.current=false;readSequence.current++;clearInterval(timer)}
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
  const act=async(action:()=>Promise<RetrievalCoverage>)=>{
    setBusy(true);setError('')
    try{
      const value=await action()
      if(active.current){readSequence.current++;setCoverage(value);setConfirm(false);current.current.reload()}
    }catch(e){if(active.current)setError(controlError(e))}
    finally{if(active.current)setBusy(false)}
  }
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
      setError('当前以图检索支持图片。MP4 可用文字搜索找回，视频与参考帧在工作模式使用。')
      return
    }
    if(!asset.revision){setError('无法确认这张图片的版本，请重新选择。');return}
    setError('')
    setFile(null)
    p.setOptions({...p.options,example:{assetId:asset.id,revision:asset.revision}})
  }
  const selected=[...new Set(p.selectedIds.length?p.selectedIds:p.selectedAsset?[p.selectedAsset.id]:[])]
  return <section aria-label="图文检索与覆盖" className="retrieval-search-controls">
    <div className="retrieval-search-row">
      <label>查找方式 <select aria-label="素材查找方式" value={p.options.mode} onChange={e=>{setFile(null);p.setOptions({...p.options,mode:e.target.value as SearchOptions['mode'],example:undefined})}}>
        <option value="lexical">文字与标签</option><option value="semantic">画面含义 · 中英文</option><option value="hybrid">文字＋画面含义</option></select></label>
      <button disabled={!available||!p.selectedAsset||busy} onClick={useSelected}>查找当前素材的相似图</button>
      <button disabled={!available||busy} onClick={()=>void chooseFile()}>选择一张图找相似</button>
      {!available&&<p>以图查找不可用。请先验证本机图文模型，并为要查找的图片准备向量。原查询和筛选保持不变。</p>}
      {p.options.example&&<><span>{p.options.example.assetId?'使用当前库内素材作为示例':file&&file.grant===p.options.example.grant?`示例图：${file.name}`:'请重新选择外部例图'} · 本机临时查询</span><button onClick={clearExample}>清除示例图</button></>}
    </div>
    <details><summary>图文覆盖与恢复{coverage?` · ${coverage.indexed}/${coverage.total}`:''}</summary>
      <p>按明确范围生成当前受控预览的持久图像向量；名称、标签、描述及 OCR 继续由文字检索覆盖。已保存向量不随模型卸载清除，重建索引会复用它们。</p>
      <p>MP4不参与整图语义索引与以图示例，准备范围会排除视频；视频名称与人工文字仍可搜索。</p>
      <p>中文、英文或混合文字可在底部搜索框描述画面。外部示例限单帧 PNG/JPEG/WebP、4 MiB 内；只使用所选这一文件，不收录、不外发、不写查询历史。</p>
      {!coverage?.selectedSpaceId&&<p><Link to="/ai/local-models">先准备并验证本地图文检索模型</Link></p>}
      {coverage?.spaceId&&<p>当前空间 {coverage.spaceId.slice(0,12)} · {coverage.state==='ready'?'覆盖完整':'覆盖仍在准备或范围有限'}{coverage.error?` · ${coverage.error}`:''}</p>}
      <div className="retrieval-search-row"><label>准备范围 <select aria-label="图文向量准备范围" value={range} onChange={e=>{setRange(e.target.value as typeof range);setConfirm(false)}}>
        <option value="selected">所选 {selected.length} 份素材</option><option value="whole-library">当前库全部 {coverage?.total??'已入库'} 份素材</option></select></label>
        <button disabled={busy||!coverage?.selectedSpaceId||range==='selected'&&!selected.length||coverage?.jobs.some(j=>j.state==='running')} onClick={()=>setConfirm(true)}>准备图文检索覆盖</button>
        <button disabled={busy||coverage?.jobs.some(j=>j.state==='running')} onClick={()=>void act(()=>requireWorkspaceClient().retrieval.rebuild(p.scope))}>仅重建向量索引</button><button disabled={busy} onClick={()=>void read().catch(e=>setError(controlError(e)))}>刷新图文覆盖</button>
      </div>
      {confirm&&<div role="group" aria-label="图文范围确认"><p>确认准备{range==='selected'?`所选 ${selected.length} 份`:'当前库全部'}素材的受控预览。兼容的已有向量会复用；文字和人工内容保持，CPU 推理可暂停并明确恢复。</p><button disabled={busy} onClick={()=>void act(()=>requireWorkspaceClient().retrieval.start({...p.scope,selection:range,...(range==='selected'?{assetIds:selected}:{})}))}>确认范围并准备向量</button><button disabled={busy} onClick={()=>setConfirm(false)}>取消范围确认</button></div>}
      {coverage?.jobs.map(job=><article key={job.id} className="retrieval-job"><p>图文覆盖 · {({running:'执行中',paused:'已暂停',interrupted:'中断，等待明确恢复',failed:'未完成',complete:'已完成所选范围'})[job.state]} · {job.completed}/{job.total}{job.failed?` · 失败 ${job.failed}`:''} · {job.spaceId.slice(0,12)}</p>
        {job.error&&<p>{controlError(job.error)} · {job.error}</p>}
        {job.state==='running'?<button onClick={()=>void act(()=>requireWorkspaceClient().retrieval.pause(p.scope,job.id))}>暂停向量准备</button>:['paused','failed','interrupted'].includes(job.state)&&<button disabled={busy} onClick={()=>void act(()=>requireWorkspaceClient().retrieval.resume(p.scope,job.id))}>明确恢复向量准备</button>}
        {job.state==='complete'&&job.spaceId!==coverage.spaceId&&<button disabled={busy} onClick={()=>void act(()=>requireWorkspaceClient().retrieval.switchSpace(p.scope,job.spaceId))}>切换到此已准备空间</button>}
      </article>)}
    </details>
  </section>
}
const controlError=(e:unknown)=>{const value=e instanceof Error?e.message:String(e);const reasons:Record<string,string>={RETRIEVAL_IMAGE_UNSUPPORTED:'请选择不超过 5000 万像素的单帧 PNG、JPEG 或 WebP 图片。',RETRIEVAL_NOT_QUALIFIED:'先在 AI 与模型中完成真实图文验证。',RETRIEVAL_QUERY_FILE_TOO_LARGE:'所选查询图片超过4 MiB，没有读取部分内容替代。请另选符合范围的图片。',RETRIEVAL_ITEMS_FAILED:'范围内有素材未生成向量，已完成结果保留。',RETRIEVAL_GENERATION_INTERRUPTED:'应用中断后保留已完成向量，请明确恢复余下范围。',AI_MEMORY_WAIT:'当前资源不足，已完成内容保留，稍后可明确恢复。',RETRIEVAL_SPACE_CHANGED:'当前运行空间不匹配，原空间与向量保留。',LOCAL_MODEL_CHANGED:'检索模型或环境变化，需要重新验证。'}
  return Object.entries(reasons).find(([code])=>value.includes(code))?.[1]??'操作未完成，素材、文字检索与已保存向量保留，请核对状态后重试。'}
