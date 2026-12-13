import {useEffect,useRef,useState} from 'react'
import type {ImageToolScope} from '../../../shared/contracts/image-tools.contract'
import type {VectorApi,VectorRequest,VectorReview,VectorExport} from '../../../shared/contracts/vector-trace.contract'

export type TraceInputs = Pick<VectorRequest,'source'|'options'>
const defaults:TraceInputs={source:'original',options:{colors:8,detail:'balanced',denoise:false}}
type Prepared = {review:VectorReview; before:string; after:string}

function png(bytes:Uint8Array) {
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'image/png'}))
}
function decode(url:string) {
  const image=new Image()
  image.src=url
  return image.decode()
}
function release(value?:Prepared) {
  if (!value) return
  URL.revokeObjectURL(value.before)
  URL.revokeObjectURL(value.after)
}
async function matches(bytes:Uint8Array,review:Pick<VectorReview,'bytes'|'digest'>) {
  if (bytes.length!==review.bytes) return false
  const buffer=await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))
  return Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,'0')).join('')===review.digest
}
function download(fileName:string,bytes:Uint8Array) {
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/octet-stream'}))
  link.download=fileName
  try {link.click()} finally {setTimeout(()=>URL.revokeObjectURL(link.href),30_000)}
}

export async function receiveVectorExport(value:VectorExport,review:Pick<VectorReview,'fileName'|'digest'|'bytes'>,current:()=>boolean) {
  if (value.kind==='cancelled') return '已取消导出，未写入文件。'
  if (value.kind==='saved') return '已导出 '+value.fileName+(value.cleanupPending?'。未能确认清理临时文件，请检查导出文件夹。':'')
  if (value.fileName!==review.fileName || !await matches(value.bytes,review)) return undefined
  if (!current()) return
  download(value.fileName,value.bytes)
  return '已请求下载 '+value.fileName+'，请在下载列表中核对。'
}

export function useVectorTrace(api:VectorApi,scope:ImageToolScope,revision:string) {
  const [params,setParams]=useState(defaults)
  const [prepared,setPrepared]=useState<Prepared>()
  const [busy,setBusy]=useState<'trace'|'export'|'save'|'check'>()
  const [intake,setIntake]=useState<'idle'|'review'|'unknown'|'pending'|'saved'>('idle')
  const locked=intake==='unknown' || intake==='review'
  const [unknown,setUnknown]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const request=useRef<string>()
  const frozen=useRef<Prepared>()
  const writing=useRef(false)
  function discard() {
    const id=request.current
    request.current=undefined
    if (id) void api.cancel(id).catch(()=>{})
    release(frozen.current)
    frozen.current=undefined
  }
  useEffect(()=>()=>discard(),[api])
  function reset(next:TraceInputs) {
    if (writing.current || unknown || locked) return
    discard()
    setIntake('idle')
    setParams(next)
    setBusy(undefined)
    setPrepared(undefined)
    setUnknown(false)
    setError('')
    setNotice('')
  }
  async function generate() {
    if (busy || unknown || writing.current || locked) return
    reset(params)
    const id=crypto.randomUUID()
    request.current=id
    setBusy('trace')
    let pair:Prepared|undefined
    try {
      const result=await api.prepare({...scope,...params,sourceRevision:revision,requestId:id})
      if (request.current!==id) {
        if (result.ok) void api.cancel(id).catch(()=>{})
        return
      }
      if (!result.ok) {setError(result.error);return}
      const review=result.value
      pair={review,before:png(review.before),after:png(review.after)}
      await Promise.all([decode(pair.before),decode(pair.after)])
      if (request.current!==id) return
      frozen.current=pair
      setPrepared(pair)
      pair=undefined
    } catch {
      if (request.current===id) setError(pair?'预览无法解码，请重新描摹。':'未能取得描摹预览，请检查连接后重试。')
    } finally {
      release(pair)
      if (request.current===id) setBusy(undefined)
    }
  }
  async function output() {
    const id=request.current
    if (busy || !prepared || !id || unknown || writing.current || locked) return
    const {review}=prepared
    writing.current=true
    setBusy('export')
    setError('')
    setNotice('')
    try {
      const result=await api.export(review.receipt)
      if (request.current!==id) return
      if (!result.ok) {setError(result.error);return}
      const message=await receiveVectorExport(result.value,review,()=>request.current===id)
      if (request.current!==id) return
      if (message) setNotice(message)
      else setError('下载文件与预览摘要不一致，已停止。')
    } catch {
      if (request.current===id) {
        setError('导出结果未确认。请先核对文件夹或下载记录。')
        setUnknown(true)
      }
    } finally {
      writing.current=false
      if (request.current===id) setBusy(undefined)
    }
  }
  function reviewSave(open:boolean) {
    if (writing.current || unknown || !prepared || (open?intake!=='idle':intake!=='review')) return
    setIntake(open?'review':'idle')
    setError('')
    setNotice('')
  }
  async function save(allowUpgrade:boolean) {
    const id=request.current
    const checking=intake==='unknown'
    if (busy || writing.current || unknown || !prepared || !id || (!checking && intake!=='review')) return
    const {review}=prepared
    writing.current=true
    setBusy(checking?'check':'save')
    setError('')
    setNotice('')
    try {
      const receipt=review.receipt
      const result=checking?await api.status({receipt}):await api.save({receipt,allowUpgrade})
      if (request.current!==id) return
      if (!result.ok) {
        setIntake('unknown')
        setError('入库结果未确认。'+result.error)
      } else if (result.value.outcome==='saved') {
        setIntake('saved')
        setNotice('已另存入库 '+review.fileName+'。重新查询可以查看新素材。')
      } else if (result.value.outcome==='pending') {
        setIntake('pending')
        setNotice('入库中断。请到资料库管理核对并恢复这次入库。仍可单独导出。')
      } else {
        setIntake('idle')
        setNotice('未找到本次入库记录。核对剩余空间后可重新确认入库，或单独导出。')
      }
    } catch {
      if (request.current===id) {
        setIntake('unknown')
        setError('入库结果未确认。请先核对入库结果，关闭后可在资料库管理查看待恢复项。')
      }
    } finally {
      writing.current=false
      if (request.current===id) setBusy(undefined)
    }
  }
  return {params,prepared,busy,error,notice,unknown,generate,output,reset,intake,locked,reviewSave,save,
    acknowledge:()=>{setUnknown(false);setError('')},
    cancel:()=>{reset(params);setNotice('已取消描摹。')}}
}
