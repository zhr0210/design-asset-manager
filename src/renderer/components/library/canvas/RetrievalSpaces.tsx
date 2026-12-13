import React,{useEffect,useState} from 'react'
import type {RetrievalCoverage,RetrievalSpaceReview} from '../../../../shared/contracts/retrieval-workspace.contract'

function size(bytes:number){
  const unit=bytes>=1024**3?'GiB':'MiB'
  const value=bytes/(unit==='GiB'?1024**3:1024**2)
  return (Math.ceil(value*10)/10).toLocaleString('zh-CN')+' '+unit
}

export function RetrievalSpaces({coverage,busy,onSwitch}:{
  coverage:RetrievalCoverage
  busy:boolean
  onSwitch:(review:RetrievalSpaceReview)=>void
}){
  const [requested,setRequested]=useState<string|null>(null)
  const current=coverage.spaces?.find(row=>row.spaceId===coverage.spaceId)
  const ready=coverage.spaces?.find(row=>row.reviewId===requested&&row.readyToSwitch)
  useEffect(()=>{if(requested&&!ready)setRequested(null)},[requested,ready])
  if(!coverage.spaces?.length)return null
  const short=(id:string)=>id.slice(0,12)
  return <>
    {coverage.spaces.map(row=>{
      const active=row.spaceId===coverage.spaceId
      const name=(active?'当前空间 ':'候选空间 ')+short(row.spaceId)
      return <section role="group" key={row.spaceId} aria-label={name} className="retrieval-space">
        <strong>{name}</strong>
        <p>覆盖 {row.indexed}/{coverage.total} · 已存 {row.stored} · 缺 {row.missing} 份</p>
        <p>补齐后存储峰值约 {size(row.estimatedPeakBytes)}，含保留的空间、旧索引和一次重建，不含模型、日志和备份。</p>
        <details>
          <summary>编码契约 · {row.dimension} 维</summary>
          <p>运行指纹 {row.fingerprint}</p>
          <p>图片 {row.imageRecipe} · 文字 {row.textRecipe}</p>
          <p>Float32 · L2 归一化 · 余弦距离</p>
        </details>
        {!row.runnerAvailable?<p>本机没有可用的对应运行器，已存向量保留。</p>:
          !row.qualityReady&&<p>中英文、混合文字或图片验证不足，暂不能切换。</p>}
        {!active&&current&&<>
          {current.missing>0&&<p>回切还需补齐当前空间 {current.missing} 份。</p>}
          <button disabled={busy||!row.readyToSwitch} onClick={()=>setRequested(row.reviewId)}>核对切换</button>
          {ready?.spaceId===row.spaceId&&<div role="group" aria-label="图文空间切换确认" className="retrieval-confirm">
            <p>将 {short(current.spaceId)} 切换为 {short(row.spaceId)}，核对全库 {coverage.total} 份图片，用两张公开样图在两个运行器上复验图片、中英文及混合查询。切换后原分页失效。</p>
            <p>保留原空间和持久向量。新增或替换图片后，回切前需再次补齐。</p>
            <button disabled={busy} onClick={()=>{setRequested(null);onSwitch(row)}}>确认切换空间</button>
            <button disabled={busy} onClick={()=>setRequested(null)}>取消切换</button>
          </div>}
        </>}
      </section>
    })}
    {coverage.verifyingSwitch&&<p role="status">正在核对两套空间。当前空间仍可查找。</p>}
  </>
}
