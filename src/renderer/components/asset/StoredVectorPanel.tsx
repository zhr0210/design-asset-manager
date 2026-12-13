import React,{useEffect,useRef,useState} from 'react'
import type {StoredVectorDetails,StoredVectorScope,VectorApi} from '../../../shared/contracts/vector-trace.contract'
import {receiveVectorExport} from './useVectorTrace'
import './vector-trace.css'

const detail={pixel:'沿像素边缘',balanced:'均衡',smooth:'精简节点'}

export function StoredVectorPanel({api,input}:{api:VectorApi;input:StoredVectorScope}) {
  const [record,setRecord]=useState<StoredVectorDetails>()
  const [attempt,setAttempt]=useState(0)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const [unknown,setUnknown]=useState(false)
  const version=useRef(0)
  const {libraryIdentity,generation,assetId,revision}=input
  useEffect(()=>{
    const run=++version.current
    setError('')
    setRecord(undefined)
    void api.stored({libraryIdentity,generation,assetId,revision}).then(result=>{
      if (run!==version.current) return
      if (result.ok) setRecord(result.value)
      else setError(result.error)
    }).catch(()=>{
      if (run===version.current) setError('暂时无法核对库内 SVG，请重新读取。')
    })
    return ()=>{version.current++}
  },[libraryIdentity,generation,assetId,revision,api,attempt])

  async function deliver() {
    if (!record || busy || unknown) return
    const run=version.current
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const digest=record.info.digest
      const result=await api.exportStored({...input,digest})
      if (run!==version.current) return
      if (!result.ok) {setError(result.error);return}
      const message=await receiveVectorExport(result.value,{...record,digest},()=>run===version.current)
      if (run!==version.current) return
      if (message) setNotice(message)
      else setError('下载文件与入库摘要不一致，已停止。')
    } catch {
      if (run===version.current) {
        setError('导出结果未确认。请先核对文件夹或下载记录。')
        setUnknown(true)
      }
    } finally {
      if (run===version.current) setBusy(false)
    }
  }

  const info=record?.info
  return <section className="stored-vector" aria-label="SVG 描摹来源">
    <strong>SVG 描摹来源</strong>
    {info&&<>
      <p>{info.sourceTitle}</p>
      <p>{info.source==='original'?'受管原件':'受控预览'} · 最多 {info.options.colors} 色 · {detail[info.options.detail]} · {info.options.denoise?'轻度去噪':'未去噪'}</p>
      <details>
        <summary>核对来源版本与摘要</summary>
        <p>来源标识 <code>{info.sourceAssetId}</code></p>
        <p>来源版本 <code>{info.sourceRevision}</code></p>
        <p>输入 SHA-256 <code>{info.sourceHash}</code></p>
        <p>SVG SHA-256 <code>{info.digest}</code></p>
      </details>
      <button type="button" disabled={busy||unknown} onClick={()=>void deliver()}>导出库内 SVG</button>
    </>}
    {error&&<p role="alert">{error}</p>}
    {!record&&error&&<button type="button" onClick={()=>setAttempt(n=>n+1)}>重新读取来源</button>}
    {unknown&&<button type="button" onClick={()=>{setUnknown(false);setError('')}}>已核对文件，允许再次导出</button>}
    {(busy||notice||(!record&&!error))&&<p role="status">{busy||!record?'正在核对库内文件…':notice}</p>}
  </section>
}
