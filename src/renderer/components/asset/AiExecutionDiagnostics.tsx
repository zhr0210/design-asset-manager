import React,{useEffect,useRef,useState} from 'react'
import {requireWorkspaceClient} from '../../workspace-client'
import type {AiStageRecord,AiReleaseCause} from '../../../shared/contracts/ai-diagnostics.contract'
const phases:Record<AiStageRecord['stage'],string>={'prepare-and-wait':'准备（包含资源等待）','model-ready':'模型就绪核对','model-load':'实际加载','inference':'一次实际推理','validate-and-commit':'校验与提交','index-query':'索引查询（包含图文计算）','cancel-and-release':'取消与实际释放'}
const releaseCauses:Record<AiReleaseCause,string>={'idle-release':'释放空闲模型','idle-timeout':'空闲超时','deactivate':'停用模型','request-cancel':'请求取消','preparation-cancel':'准备取消','observation-failed':'资源采样失败','protocol-failed':'进程协议失败','pressure':'资源压力收敛','activation-failed':'加载或验证失败','model-switch':'切换模型','trust-revoked':'撤销信任','local-recovery':'本地故障恢复','shutdown':'退出应用'}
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
 return <section className="ui-card" aria-label="实际任务阶段诊断"><h2>实际任务阶段</h2><p>按请求、尝试或执行标识核对当前正式路径。准备包含资源等待；索引查询包含适用的图文计算。独立排队、首 token、费用和质量正确率未测，不由阶段返回推断。普通查询文字、图片和账号信息不进入诊断。</p><button className="ui-button ui-button-secondary" disabled={!error&&!diagnostics} onClick={()=>void refresh()}>刷新实际执行诊断</button>{error&&<p role="alert">{error}</p>}
 {!error&&!diagnostics&&<p role="status">正在读取本机诊断…</p>}
 {diagnostics&&<>
 <div style={{overflowX:'auto'}}><table><thead><tr><th>阶段</th><th>结果 / 耗时</th><th>请求或尝试</th><th>组合与版本</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{phases[row.stage]}{row.language?` · ${row.language}`:''}</td><td>{row.outcome==='returned'?'阶段返回':'失败'} · {row.durationMs} ms{row.errorCode?` · ${row.errorCode}`:''}{row.release&&<p>停止来源：{releaseCauses[row.release.cause]}{row.release.triggerCode?` · ${row.release.triggerCode}`:''}<br/>自有进程 {row.release.pid??'未启动'} · {row.release.signalRequested?'已请求退出信号':'未确认信号请求'} · {row.release.physicalCloseSeen?'已观察到物理退出':'尚未观察到物理退出，继续保留资源'}{row.release.inferenceOperationId&&<><br/>关联尝试 <code>{row.release.inferenceOperationId}</code></>}</p>}</td><td><code>{row.operationId}</code><br/>{row.startedAt}</td><td>{row.buildId}<br/>{row.mode??'未测加载方式'}{row.fingerprint&&<><br/><code>{row.fingerprint.slice(0,16)}</code></>}</td></tr>)}</tbody></table></div>{!rows.length&&<p>尚无本次正式阶段记录。执行分析或查询后在此读取。</p>}
 <h3>本地 OOM 恢复</h3><p>只在明确失败、Host 未保存且存在同模型与量化的已验证方案时尝试一次。收到响应仍须通过结果校验与事务提交。</p>{recoveries.map((v,i)=><p key={i}><code>{String(v.operationId??v.executionId??'未关联请求')}</code> · {String(v.state)} · 实际调用 {String(v.physicalCalls??'未知')} · {String(v.fromMode??'未知')} → {String(v.toMode??'未重试')}{v.errorCode?` · ${String(v.errorCode)}`:''}</p>)}{!recoveries.length&&<p>暂无本地 OOM 恢复记录。</p>}
 </>}
 </section>
}
