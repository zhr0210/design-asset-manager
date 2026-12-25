import React, { useEffect, useState } from 'react'
import { version } from '../../../package.json'
import { Link, useNavigate } from 'react-router-dom'
import { requireWorkspaceClient } from '../workspace-client'
import { appPath } from '../../shared/workflows/app-navigation.workflow'
import { useSettingsStore } from '../stores/settings.store'
import { Button, Notice, PageHeader } from '../components/ui/WorkspacePrimitives'
import { Group, Row } from '../components/ui/Group'

export default function AboutPage({ embedded = false }: { embedded?: boolean }) {
  const [identity, setIdentity] = useState<{buildId: string; profileKind: string} | null>()
  const navigate = useNavigate(), updateSettings = useSettingsStore(state => state.updateSettings)
  const [guideError, setGuideError] = useState(false)
  useEffect(() => {
    let alive = true
    void requireWorkspaceClient().buildIdentity().then(value => {
      if (alive) setIdentity(value)
    }).catch(() => { if (alive) setIdentity(null) })
    return () => { alive = false }
  }, [])
  return <div className="ui-page ui-tool-page">
    <PageHeader title="关于与帮助" actions={embedded ? undefined : <Link className="ui-button ui-button-secondary" to="/library">返回素材工作区</Link>} />
    <Group title="DAM">
      <Row label="版本">
        <span className="ui-meta" data-profile={identity?.profileKind} data-build={identity?.buildId}>{identity === null ? '无法读取版本' : identity ? version : '正在读取…'}</span>
      </Row>
    </Group>
    <Group title="使用帮助">
      {/Electron/.test(navigator.userAgent) && <Row label="使用引导" detail="重新选择素材库位置和 AI 运行方式。"><Button onClick={() => {
        void updateSettings({ welcomeGuide: 'library' }).then(() => navigate('/library'), () => setGuideError(true))
      }}>重新打开</Button></Row>}
      {guideError && <Notice tone="danger">引导暂时打不开，请重试。</Notice>}
      <Row label="管理资料库" detail="打开或新建资料库，再添加素材。"><Link className="ui-button ui-button-secondary" to="/library" state={{ libraryManage: true }}>打开</Link></Row>
      <Row label="自动整理图片" detail="打开资料库，安装或连接 AI，再打开自动整理。"><Link className="ui-button ui-button-secondary" to={appPath('ai-console')}>设置 AI</Link></Row>
      <Row label="AI 运行诊断" detail="查看任务进度和出错原因。"><Link className="ui-button ui-button-secondary" to={appPath('ai-diagnostics')}>查看诊断</Link></Row>
    </Group>
    {!(/Electron/.test(navigator.userAgent) && /Mac/.test(navigator.platform)) && <Group>
      <Row label="退出 DAM" detail="桌面和浏览器都会断开。"><Button onClick={() => window.dispatchEvent(new Event('workspace-quit'))}>退出整个 DAM</Button></Row>
    </Group>}
  </div>
}
