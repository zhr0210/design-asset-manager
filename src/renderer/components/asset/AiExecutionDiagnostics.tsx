import React,{useEffect,useRef,useState} from 'react'
import {requireWorkspaceClient} from '../../workspace-client'
import type {AiStageRecord,AiReleaseCause} from '../../../shared/contracts/ai-diagnostics.contract'
const phases:Record<AiStageRecord['stage'],string>={'prepare-and-wait':'准备（包含资源等待）','model-ready':'检查模型','model-load':'加载模型','inference':'处理素材','validate-and-commit':'保存结果','index-query':'索引查询（包含图文计算）','cancel-and-release':'取消与实际释放'}
const releaseCauses:Record<AiReleaseCause,string>={'idle-release':'释放空闲模型','idle-timeout':'空闲超时','deactivate':'停用模型','request-cancel':'请求取消','preparation-cancel':'准备取消','observation-failed':'资源采样失败','protocol-failed':'连接异常','pressure':'可用资源不足','activation-failed':'加载或验证失败','model-switch':'切换模型','trust-revoked':'撤销信任','local-recovery':'本地故障恢复','shutdown':'退出应用'}
export default function AiExecutionDiagnostics(){
 const [diagnostics,setDiagnostics]=useState<{stages:AiStageRecord[];recoveries:Array<Record<string,unknown>>}|null>(null)
 const [error,setError]=useState('')
 const request=useRef(0)
 const refresh=async()=>{
   const id=++request.current
   setDiagnostics(null)
   setError('')
   try{
     const value=await requireWorkspaceClient().aiResources.diagnostics()
     if(!Array.isArray(value?.stages)||!Array.isArray(value.recoveries))throw Error('DIAGNOSTICS_INCOMPLETE')
     if(id===request.current)setDiagnostics(value)
   }catch{
     if(id===request.current)setError('诊断暂不可读，请重新读取。')
   }
 }
 useEffect(()=>{void refresh();return()=>{++request.current}},[])
 const {stages:rows,recoveries}=diagnostics??{stages:[],recoveries:[]}
 return <section className="ui-card" aria-label="实际任务阶段诊断">
   <h2>最近的任务</h2>
   <p>按步骤查看耗时。准备时间包括等待内存的时间。</p>
   <button className="ui-button ui-button-secondary" disabled={!error&&!diagnostics} onClick={()=>void refresh()}>刷新诊断</button>
   {error&&<p role="alert">{error}</p>}
   {!error&&!diagnostics&&<p role="status">正在读取本机诊断…</p>}
   {diagnostics&&<>
     {rows.length ? <table>
       <thead><tr><th>开始时间</th><th>步骤</th><th>结果</th><th>耗时</th></tr></thead>
       <tbody>{rows.map(row=><tr key={row.id}>
         <td>{new Date(row.startedAt).toLocaleString()}</td>
         <td>{phases[row.stage]}{row.release && <p>{releaseCauses[row.release.cause]}</p>}</td>
         <td>{row.outcome==='returned'?'已完成':'失败'}
           {row.release && !row.release.physicalCloseSeen && <p>还在等待释放内存</p>}</td>
         <td>{row.durationMs} 毫秒</td>
       </tr>)}</tbody>
     </table> : <p>尚无本次运行的任务记录。</p>}
     <h3>内存不足时的重试</h3>
     {recoveries.map((v,i)=><p key={i}>调用 {String(v.physicalCalls??'未知')} 次 · {String(v.fromMode??'未知')} → {String(v.toMode??'未重试')}</p>)}
     {!recoveries.length&&<p>暂无本地重试记录。</p>}
   </>}
 </section>
}
