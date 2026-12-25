import React, { useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { PageHeader } from '../components/ui/WorkspacePrimitives'
import AiHome from '../components/settings/AiHome'
import TaskModelSettings from '../components/asset/TaskModelSettings'
import OcrEnvironmentSettings from '../components/asset/OcrEnvironmentSettings'
import BackgroundAnalysisPanel from '../components/asset/BackgroundAnalysisPanel'
import BackgroundOcrPanel from '../components/asset/BackgroundOcrPanel'
import AiResourcesPanel from '../components/asset/AiResourcesPanel'
import AiExecutionDiagnostics from '../components/asset/AiExecutionDiagnostics'
import AssistantSettings from '../components/assistant/AssistantSettings'

const advanced = [
  ['tasks', '任务用哪个模型', TaskModelSettings],
  ['resources', '资源限制', AiResourcesPanel],
  ['background', '后台记录与规则', BackgroundAnalysisPanel],
  ['diagnostics', '运行诊断', AiExecutionDiagnostics],
  ['local', '本机助手', AssistantSettings],
  ['ocr', '本机文字识别', OcrEnvironmentSettings],
  ['history', '旧版文字识别记录', BackgroundOcrPanel]
] as const

export default function AiWorkspace({ embedded = false }: { embedded?: boolean }) {
  const location = useLocation()
  const container = useRef<HTMLDetailsElement>(null)
  const [visited, setVisited] = useState<Set<string>>(new Set())
  useLayoutEffect(() => {
    const section = new URLSearchParams(location.search).get('section')
    const target = container.current && Array.from(container.current.querySelectorAll('details[data-section]'))
      .find(el => el.getAttribute('data-section') === section)
    if (container.current && target instanceof HTMLDetailsElement) {
      container.current.open = target.open = true
      target.querySelector('summary')?.focus()
      target.scrollIntoView({ block: 'start' })
    }
  }, [location.key])
  return <div className="ui-page ui-tool-page ai-workspace">
    <PageHeader title="AI" actions={embedded ? undefined : <Link className="ui-button ui-button-secondary" to="/library">返回素材工作区</Link>} />
    <AiHome initialConnectionRef={typeof location.state?.connectionRef === 'string' ? location.state.connectionRef : undefined} />
    <details className="ui-more" ref={container}>
      <summary>高级</summary>
      {advanced.map(([id, title, Panel]) =>
        <details key={id} data-section={id} className="ui-more" onToggle={event => {
          if (event.currentTarget.open && !visited.has(id)) setVisited(previous => new Set(previous).add(id))
        }}>
          <summary>{title}</summary>
          {visited.has(id) && <Panel />}
        </details>)}
    </details>
  </div>
}
