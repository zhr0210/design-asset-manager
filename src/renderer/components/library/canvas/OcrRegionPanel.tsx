import {canStartOnClick} from '../../../../shared/contracts/inference-host.contract'
import React, {useEffect, useRef, useState} from 'react'
import {
  effectiveTranscription, transcriptionId, type OcrApi, type OcrRegion, type OcrReview,
  type OcrScope, type OcrSnapshot, type OcrSupplement
} from '../../../../shared/contracts/asset-ocr.contract'

const halves: Record<string,OcrRegion> = {
  上半部: {left:0,top:0,width:100,height:50},
  下半部: {left:0,top:50,width:100,height:50},
  左半部: {left:0,top:0,width:50,height:100},
  右半部: {left:50,top:0,width:50,height:100}
}
const describe = (r:OcrRegion) => `横向 ${r.left}%–${r.left+r.width}% · 纵向 ${r.top}%–${r.top+r.height}%`
const fields = [['left','左边距'],['top','上边距'],['width','宽度'],['height','高度']] as const
const failed = '没有取得补读结果。全文和原文字框保持不变。'

export function OcrRegionPanel({api,scope,snapshot,preview,title,disabled,onOpenChange,onAppend}:{
  api:OcrApi
  scope:OcrScope
  snapshot:OcrSnapshot
  preview:string
  title:string
  disabled:boolean
  onOpenChange:(open:boolean)=>void
  onAppend:(value:string)=>void
}) {
  const [area,setArea]=useState<OcrRegion|null>(null)
  const [review,setReview]=useState<OcrReview|null>(null)
  const [proposal,setProposal]=useState<OcrSupplement|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const request=useRef(0),receipt=useRef<string>()
  const cancel=()=>{
    request.current++
    const id=receipt.current
    receipt.current=undefined
    if(id)void api.cancel(id).catch(()=>{})
  }
  useEffect(()=>cancel,[api])
  const open=area!==null
  useEffect(()=>{
    if(!open)return
    onOpenChange(true)
    return ()=>onOpenChange(false)
  },[open,onOpenChange])
  const close=()=>{cancel();setArea(null);setReview(null);setProposal(null);setError('');setBusy(false)}
  const adjust=(name:keyof OcrRegion,value:number)=>{
    if(!area)return
    const next={...area,[name]:value}
    next.width=Math.min(next.width,100-next.left)
    next.height=Math.min(next.height,100-next.top)
    setArea(next)
  }
  const prepare=async()=>{
    if(!area||busy)return
    const token=++request.current
    setBusy(true);setError('')
    try {
      const result=await api.prepare({libraryIdentity:scope.libraryIdentity,generation:scope.generation,
        assetIds:[scope.assetId],region:area})
      if(!result.ok)throw Error(result.error)
      const plan=result.value
      if(request.current!==token||!plan.region||describe(plan.region)!==describe(area)||
        plan.count!==1||plan.requiresUpgrade||plan.assetRevision!==snapshot.assetRevision){
        void api.cancel(plan.receipt).catch(()=>{})
        throw Error('补读范围或图片已变化，请重新检查。')
      }
      receipt.current=plan.receipt
      if(canStartOnClick(plan))await read(plan)
      else setReview(plan)
    } catch(e) {
      if(request.current===token)setError(e instanceof Error?e.message:failed)
    } finally {if(request.current===token)setBusy(false)}
  }
  const read=async(review:OcrReview)=>{
    if(!area)return
    const token=++request.current
    setBusy(true);setError('')
    try {
      const result=await api.run(review.receipt)
      if(request.current!==token)return
      if(!result.ok)throw Error(result.error)
      const job=result.value,s=job.supplement
      if(job.state!=='completed'||!s)throw Error(job.items[0]?.error??failed)
      if(job.items[0]?.assetId!==scope.assetId||s.revision!==snapshot.revision||s.assetRevision!==snapshot.assetRevision||
        s.evidenceId!==transcriptionId(snapshot)||describe(s.region)!==describe(area))
        throw Error('原文或补读对象已变化，请重新检查。')
      setProposal(s)
    } catch(e) {
      if(request.current===token)setError(e instanceof Error?e.message:failed)
    } finally {
      if(request.current===token){receipt.current=undefined;setBusy(false);setReview(null)}
    }
  }
  if(!area)return <div className="ocr-actions">
    <button disabled={disabled} onClick={()=>setArea(halves.上半部)}>补读局部</button>
  </div>
  const value=[effectiveTranscription(snapshot),proposal?.text].filter(Boolean).join('\n')
  return <section className="ocr-review ocr-region" aria-label={review?'确认局部补读':proposal?'局部补读结果':'选取补读范围'}>
    <strong>仅补读当前素材 · {title}</strong>
    <p>框选要识别的区域，不改写原有文字。</p>
    {preview&&<div className="ocr-region-preview">
      <img src={preview} alt="补读范围预览"/>
      <span aria-hidden="true" style={{left:area.left+'%',top:area.top+'%',width:area.width+'%',height:area.height+'%'}}/>
    </div>}
    <p>{describe(area)}</p>
    {!proposal&&!review&&<>
      <div>{Object.entries(halves).map(([label,r])=><button key={label} disabled={busy}
        aria-pressed={describe(r)===describe(area)} onClick={()=>setArea(r)}>{label}</button>)}</div>
      {fields.map(([key,label])=><label key={key}>{label}
        <input type="range" min={key==='width'||key==='height'?1:0}
          max={key==='width'?100-area.left:key==='height'?100-area.top:99}
          aria-label={'补读'+label} aria-valuetext={area[key]+'%'} disabled={busy}
          value={area[key]} onChange={e=>adjust(key,e.target.valueAsNumber)}/>
        <span>{area[key]}%</span>
      </label>)}
      {area.width*area.height===10000&&<p>整张图片请使用「识别文字」。</p>}
      <button disabled={disabled||busy||area.width*area.height===10000} onClick={()=>void prepare()}>开始补读</button>
    </>}
    {review&&<>
      <p>将把所选区域发送给 {review.serviceName}，可能产生费用。</p>
      <button disabled={disabled||busy} onClick={()=>void read(review)}>确认补读</button>
    </>}
    {busy&&<p role="status">正在补读局部…</p>}
    {proposal&&<>
      {proposal.text?<><p className="ocr-content">{proposal.text}</p>
        <p>请检查漏行、重复和顺序。追加后仍需手动保存修订。</p>
        {value.length<=16000?<button disabled={disabled} onClick={()=>onAppend(value)}>追加到修订草稿</button>
          :<p role="alert">追加后超过 16000 字。请选取所需内容并手动修订。</p>}
      </>:<p role="status">该区域未检出文字。不能据此判断整张图片无字，全文保持不变。</p>}
    </>}
    <button onClick={close}>{proposal?'关闭补读':'取消补读'}</button>
    {error&&<p role="alert">{error}</p>}
  </section>
}
