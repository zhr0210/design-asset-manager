import AssistantSettings from '../components/assistant/AssistantSettings'
import React from 'react'
import {Link,NavLink,useLocation} from 'react-router-dom'
import {AI_SECTION_ROUTES,appPath,getAppNavigationItem} from '../../shared/workflows/app-navigation.workflow'
import {PageHeader} from '../components/ui/WorkspacePrimitives'
import PiConnectionsPanel from '../components/asset/PiConnectionsPanel'
import TaskModelSettings from '../components/asset/TaskModelSettings'
import OcrEnvironmentSettings from '../components/asset/OcrEnvironmentSettings'
import BackgroundAnalysisPanel from '../components/asset/BackgroundAnalysisPanel'
import BackgroundOcrPanel from '../components/asset/BackgroundOcrPanel'
import AiServiceAcceptancePanel from '../components/asset/AiServiceAcceptancePanel'
import ModelLibraryPage from './ModelLibraryPage'
import ManagedModelSettings from '../components/asset/ManagedModelSettings'
import AiResourcesPanel from '../components/asset/AiResourcesPanel'
import RetrievalModelSettings from '../components/asset/RetrievalModelSettings'
import AiExecutionDiagnostics from '../components/asset/AiExecutionDiagnostics'
export default function AiWorkspace({embedded=false}:{embedded?:boolean}){
 const location=useLocation(),id=getAppNavigationItem(location.pathname)?.id??'ai-console'
 return <div className="ui-page ui-tool-page ai-workspace"><PageHeader title="AI 与模型" description="连接账号、选择任务模型与管理本地环境；配置本身不执行分析。" actions={embedded?undefined:<Link className="ui-button ui-button-secondary" to="/library">返回素材工作区</Link>}/><nav className="ai-section-tabs" aria-label="AI 与模型分类">{AI_SECTION_ROUTES.map(route=><NavLink key={route} to={appPath(route)} className={({isActive})=>'ui-button '+(isActive?'active':'ui-button-ghost')}>{route==='ai-console'?'连接与账号':route==='model-library'?'本地模型与 OCR':getAppNavigationItem(appPath(route))!.sidebarLabel}</NavLink>)}</nav>
 {id==='ai-console'&&<PiConnectionsPanel initialConnectionRef={typeof location.state?.connectionRef==='string'?location.state.connectionRef:undefined}/>}
 {id==='ai-task-models'&&<TaskModelSettings/>}
 {id==='model-library'&&<><AssistantSettings/><ManagedModelSettings/><RetrievalModelSettings/><OcrEnvironmentSettings/><AiResourcesPanel/><details><summary>DAM 发布签名目录（高级）</summary><ModelLibraryPage/></details></>}
 {id==='ai-background'&&<><p>核对能力、模型与用量后持续分析新素材；暂停、等待和中断记录保留在当前资料库。</p><AiResourcesPanel/><BackgroundAnalysisPanel/><details><summary>旧版 OCR 会话许可与记录</summary><BackgroundOcrPanel/></details></>}
 {id==='ai-diagnostics'&&<><section className="ui-card"><h2>高级诊断</h2><p>核对正式任务的实际阶段、组合版本与可观测资源；生成图片验收使用独立范围与预算。</p><Link className="ui-button ui-button-secondary" to="/about">查看当前构建</Link></section><AiExecutionDiagnostics/><AiResourcesPanel/><details><summary>工程服务验收（生成图片）</summary><AiServiceAcceptancePanel/></details></>}
 </div>
}
