import {useLayoutEffect,useRef,useState} from 'react'
import {matchesDelivery,type DeliveryTask} from './batch-delivery'
import type {WorkMediaActions} from './work-media-api'

const uncertain=new Set(['WORK_HANDOFF_UNKNOWN','LIBRARY_OPERATION_FAILED','WORKSPACE_UNAVAILABLE'])
const unknown={phase:'unknown' as const,message:'副本回执未确认，请先核对交付记录。'}

export function useBatchDelivery(actions:WorkMediaActions,identity:string) {
  const [tasks,setTasks]=useState<DeliveryTask[]>([])
  const [running,setRunning]=useState(false)
  const [notice,setNotice]=useState('')
  const live=useRef(true),busy=useRef(false),stop=useRef(false),basis=useRef('')
  const current=useRef(identity)
  const changed=tasks.length>0&&basis.current!==identity
  useLayoutEffect(()=>{
    current.current=identity
    if (busy.current&&basis.current!==identity) stop.current=true
  },[identity])
  useLayoutEffect(()=>{
    live.current=true
    return ()=>{live.current=false;stop.current=true}
  },[])
  function reset() {
    if (busy.current) return
    setTasks([])
    setNotice('')
    basis.current=''
  }
  async function run(batch:DeliveryTask[],check?:DeliveryTask) {
    if (busy.current||(changed&&!check)||!batch.length) return
    if (!check) basis.current=identity
    busy.current=true
    stop.current=false
    setTasks(batch)
    setRunning(true)
    setNotice('')
    function update(target:DeliveryTask,patch:Partial<DeliveryTask>) {
      if (!live.current) return
      setTasks(old=>old.map(task=>task.position===target.position?{...task,...patch}:task))
    }
    try {
      if (check) {
        const {libraryIdentity,generation,assetId,setId}=check.request
        try {
          const history=await actions.list?.({libraryIdentity,generation,setId,assetId})
          if (!history?.success) throw Error()
          const hits=history.value.filter(r=>r.batchRequestId===check.request.batch?.requestId)
          if (!hits.length) {
            update(check,{phase:'failed',message:'尚无匹配记录。重新准备会沿用原请求编号。'})
          } else if (hits.length===1&&matchesDelivery(check.request,hits[0])) {
            const [receipt]=hits
            update(check,{phase:receipt.unavailable?'unavailable':'ready',receipt,message:receipt.unavailable})
          } else throw Error()
        } catch {update(check,{...unknown,message:'无法确认这份副本，请稍后再次核对回执。'})}
        return
      }
      for (const task of batch) {
        if (stop.current||!live.current||current.current!==identity) break
        if (task.phase!=='queued'&&task.phase!=='failed') continue
        update(task,{phase:'preparing',message:''})
        try {
          const result=await actions.handoff(task.request)
          if (!result.success) {
            update(task,uncertain.has(result.code??'')?unknown:{phase:'failed',message:result.error||'未能准备副本。'})
          } else if (!matchesDelivery(task.request,result.value)) {
            update(task,unknown)
          } else {
            const receipt=result.value
            update(task,{phase:receipt.unavailable?'unavailable':'ready',receipt,message:receipt.unavailable})
          }
        } catch {update(task,unknown)}
      }
    } finally {
      busy.current=false
      if (live.current) {
        setRunning(false)
        if (stop.current) setNotice('已停止后续准备，已生成的副本保留。')
      }
    }
  }
  return {tasks,running,notice,changed,run,reset,
    stop:()=>{stop.current=true;setNotice('正在等待当前结果，随后停止。')}}
}
