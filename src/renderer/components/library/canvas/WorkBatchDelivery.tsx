import React,{useLayoutEffect,useRef,useState} from 'react'
import type {BatchOutputKind,WorkHandoffReceipt} from '../../../../shared/contracts/work-media.contract'
import {AssetUsagePanel} from './AssetUsagePanel'
import {workspaceWorkMediaActions,type WorkMediaActions} from './work-media-api'
import {
  combinedName,deliveryRows,outputNames,planDeliveries,planIdentity,rowProblem,separateFiles,
  type DeliveryContext,type OutputPlan
} from './batch-delivery'
import {useBatchDelivery} from './useBatchDelivery'
import './work-batch-delivery.css'

interface Props extends DeliveryContext {actions?:WorkMediaActions;refresh?:()=>Promise<boolean>}
const formats:Record<BatchOutputKind,[string,string]>={
  original:['原件副本','每份保留原有字节和文件自带的信息，按顺序编号。'],
  'ocr-text':['识别文字','每份生成 UTF-8 文本，标明识别来源并优先使用人工修正稿。'],
  stitch:['拼接图','按顺序排列图片，透明处铺白，输出一份 PNG。'],
  pdf:['PDF','按名单顺序每图一页，透明处铺白。'],
  zip:['ZIP 压缩包','按顺序归档原件，保留随文件信息，重名项自动编号。']
}
function PreparedCopy({actions,receipt,position}:{actions:WorkMediaActions;receipt:WorkHandoffReceipt;position:number}) {
  const [status,setStatus]=useState('副本已准备，尚未请求接收。')
  const [requested,setRequested]=useState(false)
  const [sending,setSending]=useState(false)
  const locked=useRef(false)
  async function send(method:'open'|'drag') {
    if (locked.current) return
    locked.current=true
    setRequested(true)
    setSending(true)
    setStatus('正在发出请求…')
    try {
      if (method==='open') {
        const result=await actions.open!(receipt.id)
        if (!result.success || result.value.id!==receipt.id) throw Error()
        setStatus(result.value.status==='open-requested'?'已请求打开，请在接收应用核对。':result.value.message)
      } else {
        const result=await actions.drag!(receipt.id)
        if (!result.success) throw Error()
        setStatus('已请求拖出，接收结果待核对。')
      }
    } catch {setStatus(method==='open'?'打开结果未确认，请检查接收应用。':'拖出结果未确认，请检查接收应用。')}
    finally {setSending(false)}
  }
  return <div className="delivery-copy">
    <strong>{receipt.fileName}</strong><span>{receipt.bytes.toLocaleString()} 字节</span>
    <details><summary>核对内容摘要</summary>
      <p>SHA-256 · {receipt.sha256}</p>
      {receipt.archive?.items.map((entry,i)=><p key={i}>{i+1} · {entry.fileName} · {entry.bytes} 字节 · {entry.sha256}</p>)}
    </details>
    <div className="delivery-controls">
      {actions.downloadOnly?<a href={'/media/handoff/'+encodeURIComponent(receipt.id)} download={receipt.fileName}
        onClick={()=>setStatus('已请求下载，请在保存位置核对文件。')}>下载副本 {position}</a>
        :<>
          {actions.open&&<button disabled={requested} onClick={()=>void send('open')}>打开副本 {position}</button>}
          {actions.drag&&<span draggable={!requested} onDragStart={event=>{event.preventDefault();void send('drag')}}>拖出副本 {position}</span>}
          {requested&&!sending&&<button onClick={()=>{locked.current=false;setRequested(false)}}>已核对接收情况，允许再次请求</button>}
        </>}
    </div>
    <span role="status">{status}</span>
  </div>
}

function DeliveryReview(props:Props) {
  const {actions=workspaceWorkMediaActions,current,dirty,scope}=props
  const [selected,setSelected]=useState(()=>new Set(props.assetIds))
  const [kind,setKind]=useState<BatchOutputKind>('original')
  const [direction,setDirection]=useState<'horizontal'|'vertical'>('vertical')
  const [uniform,setUniform]=useState(false)
  const [gap,setGap]=useState('0')
  const [refreshing,setRefreshing]=useState(false)
  const [unverified,setUnverified]=useState(false)
  const [message,setMessage]=useState('')
  const [confirmReset,setConfirmReset]=useState(false)
  const liveRows=deliveryRows(props)
  const identity=planIdentity(props,liveRows,kind)
  const [reviewed,setReviewed]=useState(identity)
  const [refreshed,setRefreshed]=useState(false)
  const [submitted,setSubmitted]=useState<typeof liveRows>()
  const batch=useBatchDelivery(actions,identity)
  const changed=unverified||batch.changed||identity!==reviewed
  const started=batch.tasks.length>0
  const all=submitted??liveRows,rows=all.filter(row=>selected.has(row.id))
  const separate=separateFiles(kind)
  const locked=started||batch.running||refreshing||changed
  const titles=outputNames(rows,kind)
  const names=rows.map(r=>r.asset?.fileName?.normalize('NFC').toLowerCase())
  const hidden=rows.filter(r=>r.hidden).length
  const oversized=!separate&&rows.reduce((sum,row)=>sum+(row.asset?.fileSize??0),0)>96*1024**2
  const problems=rows.some(row=>rowProblem(row,kind))
  const invalidGap=kind==='stitch'&&(!/^\d+$/.test(gap)||Number(gap)>256)
  const blocked=changed||!current||dirty||batch.running||refreshing||!rows.length||rows.length>64||problems||oversized||invalidGap
  const missing=batch.tasks.some(t=>t.phase==='queued'||t.phase==='failed')
  const unknown=batch.tasks.filter(t=>t.phase==='unknown').length
  const ready=batch.tasks.filter(t=>t.phase==='ready')
  const plan:OutputPlan={kind,composition:{direction,gap:Number(gap),scale:uniform?'uniform':'original'}}
  useLayoutEffect(()=>{
    if (!refreshed) return
    const reselect=unverified||reviewed!==identity
    setReviewed(identity)
    setSelected(new Set(reselect?[]:props.assetIds))
    if (reselect) setMessage('已重新核对名单。请只勾选仍需交付的素材，已有副本保留在交付记录中。')
    setUnverified(false)
    setRefreshed(false)
  },[refreshed,identity,reviewed,props.assetIds,unverified])
  async function reset() {
    if (unknown&&!confirmReset) {setConfirmReset(true);return}
    setMessage('')
    setRefreshing(true)
    try {
      if (props.refresh && !await props.refresh()) throw Error('READBACK_FAILED')
      batch.reset()
      setSubmitted(undefined)
      setConfirmReset(false)
      setRefreshed(true)
    } catch {setUnverified(true);setMessage('名单刷新失败，已保留原选择和结果。')}
    finally {setRefreshing(false)}
  }
  async function copyManifest() {
    const entries=ready.map(t=>[t.position,t.receipt!.fileName,t.receipt!.bytes,t.receipt!.sha256].join('\t'))
    try {
      await navigator.clipboard.writeText(entries.join('\n'))
      setMessage('已复制已准备项的名称、大小和摘要。')
    } catch {setMessage('清单复制失败。请展开内容摘要手动复制。')}
  }
  return <section aria-label="批量交付核对" className="delivery-review">
    <div className="delivery-controls">
      <label>批量交付内容<select disabled={locked} value={kind} onChange={e=>{
        const format=e.target.value as BatchOutputKind
        setKind(format);setReviewed(planIdentity(props,all,format))
      }}>{Object.entries(formats).map(([key,[label]])=><option value={key} key={key}>{label}</option>)}</select></label>
      {!started&&<button disabled={locked} onClick={()=>setSelected(new Set(rows.length===all.length?[]:all.map(row=>row.id)))}>
        {rows.length===all.length?'取消全选':'选择全部'}</button>}
    </div>
    <p>{formats[kind][1]} 内部使用说明不会附加到副本。请在使用前核对来源和范围。</p>
    {kind==='stitch'&&<div className="delivery-controls">
      <label>拼接方向<select disabled={locked} value={direction} onChange={e=>setDirection(e.target.value as typeof direction)}>
        <option value="vertical">纵向</option><option value="horizontal">横向</option></select></label>
      <label>间距（像素）<input type="number" min="0" max="256" disabled={locked} value={gap} onChange={e=>setGap(e.target.value)}/></label>
      <label><input type="checkbox" disabled={locked} checked={uniform} onChange={e=>setUniform(e.target.checked)}/>统一{direction==='vertical'?'宽度':'高度'}</label>
    </div>}
    <strong>按工作集顺序 · 已选 {rows.length}/{all.length} · 画布当前未显示 {hidden} 份</strong>
    {rows.length>0&&!separate&&<p>生成一份{formats[kind][0]} · {combinedName(rows,kind)}</p>}
    <ol aria-label="交付名单">
      {all.map(row=>{
        const {asset,id}=row,index=rows.indexOf(row),chosen=index>=0,problem=rowProblem(row,kind)
        return <li key={id}>
          <div className="delivery-row">
            <label><input type="checkbox" checked={chosen} disabled={locked} onChange={e=>{
              const next=new Set(selected)
              if (e.target.checked) next.add(id);else next.delete(id)
              setSelected(next)
            }}/>{chosen?index+1+' · ':''}{asset?.fileName||'参考暂不可用'}</label>
            {row.hidden&&<span>画布当前未显示</span>}
            {chosen&&names[index]&&names.indexOf(names[index])!==names.lastIndexOf(names[index])&&<span>重名</span>}
          </div>
          {asset&&<p>{asset.aiCaption||asset.title} · {asset.fileSize.toLocaleString()} 字节</p>}
          {asset?.revision&&<details><summary>查看素材版本</summary><code>{asset.revision}</code></details>}
          {chosen&&!problem&&<p>{kind==='pdf'?'第 '+(index+1)+' 页':kind==='stitch'?'位置 '+(index+1):<span>{titles[index]}</span>}</p>}
          {chosen&&kind==='ocr-text'&&asset?.ocr&&<p>{asset.ocr.edited?'人工修正':'识别原文'} · {asset.ocr.text||'未识别到文字'}</p>}
          {problem&&<span className="delivery-warning">{problem}</span>}
          {asset?.revision&&!row.unavailable&&!changed&&<AssetUsagePanel key={asset.revision} scope={scope} assetId={id} revision={asset.revision} channel={asset.sourceSiteName} readOnly/>}
        </li>
      })}
    </ol>
    {dirty&&<p role="alert">请先核对并保存工作集，再按保存的顺序交付。</p>}
    {changed&&<p role="alert">工作集或素材版本已变化，已暂停交付。请按最新名单重新选择。</p>}
    {rows.length>64&&<p role="alert">每批最多 64 份。请取消部分勾选。</p>}
    {oversized&&<p role="alert">组合文件的输入上限为 96 MiB。请减少数量。</p>}
    {invalidGap&&<p role="alert">请输入 0 至 256 的整数间距。</p>}
    {started&&<section aria-label="逐项交付结果">
      <strong role="status">已准备 {ready.length}/{batch.tasks.length} 份副本 · 回执待核对 {unknown} 份</strong>
      <p>实际接收情况请到目标应用或保存位置核对。</p>
      <div className="delivery-results">{batch.tasks.map(task=><div key={task.request.batch!.requestId} className="delivery-result">
        <b>{task.position} · {({queued:'尚未准备',preparing:'正在准备',failed:'未完成',ready:'已准备',unknown:'回执待核对',unavailable:'暂不可用'})[task.phase]}</b>
        {task.message&&<p role="alert">{task.message}</p>}
        {task.phase==='unknown'&&<button disabled={batch.running||refreshing||task.request.libraryIdentity!==scope.libraryIdentity||
          task.request.generation!==scope.generation||task.request.setId!==current?.id} onClick={()=>void batch.run(batch.tasks,task)}>核对第 {task.position} 项回执</button>}
        {task.phase==='ready'&&task.receipt&&!changed&&!refreshing&&<PreparedCopy actions={actions} receipt={task.receipt} position={task.position}/>}
      </div>)}</div>
    </section>}
    {batch.notice&&<p role="status">{batch.notice}</p>}
    {message&&<p role="status">{message}</p>}
    <div className="delivery-controls">
      {!started&&<button className="primary" disabled={blocked} onClick={()=>{setSubmitted(all);void batch.run(planDeliveries(props,rows,plan))}}>按名单准备副本</button>}
      {batch.running&&<button onClick={batch.stop}>停止后续准备</button>}
      {started&&missing&&!batch.running&&<button disabled={blocked} onClick={()=>void batch.run(batch.tasks)}>只准备未完成项</button>}
      {ready.length>0&&!changed&&<button onClick={()=>void copyManifest()}>复制已准备清单</button>}
      {(started||changed)&&!batch.running&&<button disabled={refreshing} onClick={()=>void reset()}>
        {changed?'重新核对名单':'重新选择交付内容'}</button>}
    </div>
    {confirmReset&&<div role="alert">
      <p>还有未确认的副本。重新选择会保留历史记录，新建的任务可能重复生成文件。</p>
      <button onClick={()=>setConfirmReset(false)}>继续核对</button>
      <button disabled={batch.running||refreshing} onClick={()=>void reset()}>确认重新选择</button>
    </div>}
  </section>
}

export function WorkBatchDelivery(props:Props) {
  const [mounted,setMounted]=useState(false)
  return <details className="work-batch-delivery" onToggle={event=>{if (event.currentTarget.open) setMounted(true)}}>
    <summary>批量交付</summary>
    {mounted&&<DeliveryReview {...props}/>}
  </details>
}
