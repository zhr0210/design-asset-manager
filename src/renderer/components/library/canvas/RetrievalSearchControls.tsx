import { whileWorkspaceReady } from '../../../workspace-background-reads'
import React,{useCallback,useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {RetrievalSpaces} from './RetrievalSpaces'
import {requireWorkspaceClient} from '../../../workspace-client'
import {canSearchByImage,type RetrievalScope,type RetrievalCoverage,type QueryFileReview} from '../../../../shared/contracts/retrieval-workspace.contract'
import type {SearchOptions} from './useHostAssetSearch'
export default function RetrievalSearchControls(p:{observeCoverage:(coverage:RetrievalCoverage)=>void;assets:readonly {id:string;title:string}[];onStatus?:(status:{busy:boolean;error:string})=>void;scope:RetrievalScope;options:SearchOptions;setOptions:(v:SearchOptions)=>void;selectedIds:string[];selectedAsset?:{id:string;title:string;fileType?:string;revision?:string}|null}) {
  const [coverage,setCoverage]=useState<RetrievalCoverage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[range,setRange]=useState<'selected'|'whole-library'>('selected'),[confirm,setConfirm]=useState(''),[file,setFile]=useState<QueryFileReview|null>(null)
  useEffect(()=>{p.onStatus?.({busy,error})},[busy,error,p.onStatus])
  const key=JSON.stringify(p.scope)
  const client=requireWorkspaceClient().retrieval
  const current=useRef(p)
  current.current=p
  const [target,setTarget]=useState('')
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
        setConfirm('')
        return
      }
      recheckScope.current=false
    }
    const value=await client.coverage(p.scope).catch(()=>null)
    if(active.current&&sequence===readSequence.current){
      setCoverage(value)
      setReadFailed(!value)
      if(!value)setConfirm('')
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
  const act=async(action:()=>Promise<RetrievalCoverage>)=>{
    setBusy(true);setError('')
    try{
      const value=await action()
      if(active.current&&polling.current&&JSON.stringify(current.current.scope)===key){
        readSequence.current++
        setReadFailed(false)
        setCoverage(value)
        setConfirm('')
        current.current.observeCoverage(value)
        clearTimeout(refreshTimer.current)
        refreshTimer.current=setTimeout(read,3000)
      }
    }catch(e){if(active.current){setError(controlError(e));setConfirm('');void read()}}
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
      setError('当前以图检索支持图片。MP4 可用文字搜索找回，在素材详情中播放。')
      return
    }
    if(!asset.revision){setError('无法确认这张图片的版本，请重新选择。');return}
    setError('')
    setFile(null)
    p.setOptions({...p.options,example:{assetId:asset.id,revision:asset.revision}})
  }
  const selected=[...new Set(p.selectedIds.length?p.selectedIds:p.selectedAsset?[p.selectedAsset.id]:[])]
  const targetId=target||coverage?.selectedSpaceId||coverage?.spaceId
  const space=coverage?.spaces?.find(item=>item.spaceId===targetId)
  const blocked=!coverage||busy||coverage?.verifyingSwitch||coverage?.state==='recovering'||coverage?.jobs.some(job=>job.state==='running')
  const preparation=JSON.stringify([range,range==='selected'?selected:[],targetId,space?.reviewId])
  const canStart=!!targetId&&(!coverage?.spaces||space?.runnerAvailable)&&!blocked&&(range==='whole-library'||!!selected.length)
  return <section aria-label="图文检索与覆盖" className="retrieval-search-controls">
    <div className="retrieval-search-row">
      <label>查找方式 <select aria-label="素材查找方式" value={p.options.mode} onChange={e=>{setFile(null);p.setOptions({...p.options,mode:e.target.value as SearchOptions['mode'],example:undefined})}}>
        <option value="auto">自动</option><option value="lexical">文字与标签</option><option value="semantic">画面含义 · 中英文</option><option value="hybrid">文字＋画面含义</option></select></label>
      <button disabled={!available||!p.selectedAsset||busy} onClick={useSelected}>查找当前素材的相似图</button>
      <button disabled={!available||busy} onClick={()=>void chooseFile()}>选择一张图找相似</button>
      {!available&&!readFailed&&<p>以图查找不可用。请先在“AI 与模型”里接入搜索模型，并等图片整理完成。原查询和筛选保持不变。</p>}
      {p.options.example&&<><span>{p.options.example.assetId?'使用当前库内素材作为示例':file&&file.grant===p.options.example.grant?`示例图：${file.name}`:'请重新选择外部例图'} · 本机临时查询</span><button onClick={clearExample}>清除示例图</button></>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {readFailed&&<p role="alert">暂时无法读取图文覆盖，以图查找不可用。请刷新图文覆盖，重新核对后操作。</p>}
    <details><summary>图文覆盖与恢复{coverage?` · ${coverage.indexed}/${coverage.total}`:''}</summary>
      <p>按明确范围生成当前受控预览的持久图像向量；名称、标签、描述及 OCR 继续由文字检索覆盖。已保存向量不随模型卸载清除，重建索引会复用它们。</p>
      <p>MP4不参与整图语义索引与以图示例，准备范围会排除视频；视频名称与人工文字仍可搜索。</p>
      <p>中文、英文或混合文字可在底部搜索框描述画面。外部示例限单帧 PNG/JPEG/WebP、4 MiB 内；只使用所选这一文件，不收录、不外发、不写查询历史。</p>
      {coverage&&!coverage.selectedSpaceId&&!available&&<p><Link to="/ai/local-models">先准备并验证本地图文检索模型</Link></p>}
      {coverage&&<RetrievalSpaces coverage={coverage} busy={Boolean(blocked)}
        onSwitch={row=>void act(()=>client.switchSpace(p.scope,row.spaceId,row.reviewId))}/>}
      {coverage?.spaceId&&!coverage.spaces?.length&&<p>当前空间 {coverage.spaceId.slice(0,12)} · {coverage.state==='ready'?'覆盖完整':'覆盖仍在准备或范围有限'}{coverage.error?` · ${coverage.error}`:''}</p>}
      {coverage?.spaces?.length&&coverage.error?<p role="alert">{coverage.error}</p>:null}
      <div className="retrieval-search-row">
        {coverage?.spaces?.length?<label>准备目标空间 <select value={targetId??''} onChange={event=>{setTarget(event.target.value);setConfirm('')}}>
          {!space&&<option value={targetId??''}>请重新选择</option>}
          {coverage.spaces.map(item=><option key={item.spaceId} value={item.spaceId} disabled={!item.runnerAvailable}>
            {item.spaceId===coverage.spaceId?'当前':'候选'} · {item.spaceId.slice(0,12)}
          </option>)}
        </select></label>:null}
        <label>准备范围 <select aria-label="图文向量准备范围" value={range} onChange={e=>{setRange(e.target.value as typeof range);setConfirm('')}}>
        <option value="selected">所选 {selected.length} 份素材</option><option value="whole-library">当前库全部 {coverage?.total??'已入库'} 份素材</option></select></label>
        <button disabled={!canStart} onClick={()=>setConfirm(preparation)}>准备图文检索覆盖</button>
        <button disabled={blocked} onClick={()=>void act(()=>client.rebuild(p.scope))}>仅重建向量索引</button><button disabled={busy} onClick={()=>void read().catch(e=>setError(controlError(e)))}>刷新图文覆盖</button>
      </div>
      {confirm===preparation&&targetId&&<div role="group" aria-label="图文范围确认" className="retrieval-confirm">
        <p>为 {targetId.slice(0,12)} 准备{range==='selected'?`所选 ${selected.length} 份素材`:`本库全部 ${coverage?.total} 份图片`}的向量。已保存的有效向量会复用。可以暂停，恢复时只处理原范围。</p>
        <button disabled={!canStart} onClick={()=>void act(()=>client.start({...p.scope,selection:range,targetSpaceId:targetId,
          ...(space&&{reviewId:space.reviewId}),...(range==='selected'?{assetIds:selected}:{})}))}>确认范围并准备向量</button>
        <button disabled={busy} onClick={()=>setConfirm('')}>取消范围确认</button>
      </div>}
      {coverage?.jobs.map(job=><article key={job.id} className="retrieval-job"><p>图文覆盖 · {({running:'执行中',paused:'已暂停',interrupted:'中断，等待明确恢复',failed:'未完成',complete:'已完成所选范围'})[job.state]} · {job.completed}/{job.total}{job.skipped?` · 已跳过 ${job.skipped} 份不可用素材`:''}{job.failed?` · 失败 ${job.failed}`:''} · {job.spaceId.slice(0,12)}</p>
        {job.error&&<p title={job.error}>{controlError(job.error)}</p>}
        {job.state==='running'?<button onClick={()=>void act(()=>requireWorkspaceClient().retrieval.pause(p.scope,job.id))}>暂停向量准备</button>:['paused','failed','interrupted'].includes(job.state)&&<button disabled={busy} onClick={()=>void act(()=>requireWorkspaceClient().retrieval.resume(p.scope,job.id))}>明确恢复向量准备</button>}
        {job.failures?.map(failure=><p key={failure.id}>{p.assets.find(asset=>asset.id===failure.id)?.title||failure.id} · {controlError(failure.code)}</p>)}
        {job.failures&&job.failed>job.failures.length&&<p>已列出前 {job.failures.length} 份失败，恢复时核对全部未完成项。</p>}
      </article>)}
    </details>
  </section>
}
const controlError=(e:unknown)=>{const value=e instanceof Error?e.message:String(e);const reasons:Record<string,string>={RETRIEVAL_CAPABILITY_FAILED:'图文配对复验未通过，已保留原空间。请重新验证模型。',RETRIEVAL_PROBE_CHANGED:'验证样本已变化，已保留原空间。请检查安装。',RETRIEVAL_SPACE_INCOMPLETE:'当前图片尚未在两个空间中全部覆盖，请先核对缺项。',RETRIEVAL_INDEX_INVALID:'索引与已保存向量不一致，请先重建向量索引。',RETRIEVAL_STORAGE_FULL:'磁盘空间不足。已有向量已保留，腾出空间后可继续。',RETRIEVAL_IMAGE_UNSUPPORTED:'请选择不超过 5000 万像素的单帧 PNG、JPEG 或 WebP 图片。',RETRIEVAL_NOT_QUALIFIED:'先在 AI 与模型中完成真实图文验证。',RETRIEVAL_QUERY_FILE_TOO_LARGE:'所选查询图片超过4 MiB，没有读取部分内容替代。请另选符合范围的图片。',RETRIEVAL_ITEMS_FAILED:'范围内有素材未生成向量，已完成结果保留。',RETRIEVAL_GENERATION_INTERRUPTED:'应用中断后保留已完成向量，请明确恢复余下范围。',AI_MEMORY_WAIT:'当前资源不足，已完成内容保留，稍后可明确恢复。',RETRIEVAL_SPACE_CHANGED:'当前运行空间不匹配，原空间与向量保留。',LOCAL_MODEL_CHANGED:'检索模型或环境变化，需要重新验证。'}
  return Object.entries(reasons).find(([code])=>value.includes(code))?.[1]??'操作未完成，素材、文字检索与已保存向量保留，请核对状态后重试。'}
