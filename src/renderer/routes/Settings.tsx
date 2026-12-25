import { getWorkspaceClient } from '../workspace-client'
import {appPath, getAppNavigationItem, AI_SECTION_ROUTES} from '../../shared/workflows/app-navigation.workflow'
import React, { useEffect, useState } from 'react'
import { Link, Outlet, useBlocker, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, FolderOpen, HardDrive, Palette, Sparkles, Tags, HelpCircle, Cable } from 'lucide-react'
import { useSettingsStore } from '../stores/settings.store'
import { useUIStore } from '../stores/ui.store'
import { Button, Notice, ReviewSheet } from '../components/ui/WorkspacePrimitives'
import { useTransientWorkspaceEdit } from '../workspace-edit-guards'
import { workspaceMutationErrorMessage } from '../../shared/client/workspace-connection-error'
import BrowserEntryPanel from '../components/settings/BrowserEntryPanel'
import ExternalToolsPanel from '../components/settings/ExternalToolsPanel'
import { useExternalTools } from '../components/settings/useExternalTools'
import { Group, Row } from '../components/ui/Group'
import '../styles/settings.css'

const groups = [
  [
    { id: 'appearance', label: '通用', Icon: Palette, target: '/settings?section=appearance' },
    { id: 'library', label: '资料库', Icon: HardDrive, target: '/settings?section=library' },
    { id: 'ai', label: 'AI', Icon: Sparkles, target: appPath('ai-console') },
    { id: 'tags', label: '标签', Icon: Tags, target: appPath('tag-manager') },
    { id: 'tools', label: '连接其他软件', Icon: Cable, target: '/settings?section=tools' },
    { id: 'about', label: '关于与帮助', Icon: HelpCircle, target: appPath('about') }
  ]
] as const
const sections = groups.flat()
const appearances = [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']] as const
const mac = /Mac/.test(navigator.platform)
const shortcuts = [
  ['搜索素材', mac ? '⌘ F' : 'Ctrl F'],
  ['打开本机助手', mac ? '⌘ ⇧ .' : 'Ctrl Shift .'],
  ['向助手提问', mac ? '⌘ 回车' : 'Ctrl 回车'],
  ['打开素材详情', '在图片上按回车或空格'],
  ['勾选素材', mac ? '⌘ 点击图片，或在圆圈上按空格' : 'Ctrl 点击图片，或在圆圈上按空格'],
  ['勾选一段素材', '⇧ 点击首尾两张'],
  ['勾选当前显示的全部素材', mac ? '⌘ A' : 'Ctrl A'],
  ['切换左侧栏目', 'Tab 移动，回车打开'],
  ['关闭当前浮层', 'Esc']
]

const isSettingsPage = (path: string) => path === '/settings' || path.startsWith('/settings/')

export default function Settings() {
  const { settings, readState, updateSettings, loadSettings } = useSettingsStore()
  const { appearance, setAppearance } = useUIStore()
  const [params] = useSearchParams()
  const location = useLocation(), navigate = useNavigate()
  const routeId = getAppNavigationItem(location.pathname)?.id
  const nested = location.pathname !== '/settings'
  const section = nested
    ? routeId && AI_SECTION_ROUTES.includes(routeId) ? 'ai' : routeId === 'tag-manager' ? 'tags' : routeId === 'legacy-library' ? 'library' : 'about'
    : params.get('section') === 'library' ? 'library' : ['tools', 'advanced'].includes(params.get('section') ?? '') ? 'tools' : 'appearance'
  const content = React.useRef<HTMLElement>(null)
  React.useLayoutEffect(() => {
    if (section !== 'ai' || !params.has('section')) content.current?.closest('.workspace-page')?.scrollTo(0, 0)
  }, [section, nested, params])
  useEffect(() => { if (!nested && params.get('section') === 'ai') navigate(appPath('ai-console'), { replace: true }) }, [nested, params, navigate])
  const waiting = useExternalTools().tools?.proposals.length ?? 0
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = readState === 'ready'
  const hasOtherEdits = useTransientWorkspaceEdit(busy)
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    currentLocation.pathname !== nextLocation.pathname && (busy || hasOtherEdits()))
  useEffect(() => {
    if (blocker.state === 'blocked' && busy) blocker.reset()
  }, [blocker, busy])
  useEffect(() => { void loadSettings() }, [loadSettings])
  const selectFolder = async () => {
    const api = getWorkspaceClient()
    if (busy || !ready) return
    if (!api?.settingsSelectFolder) { setError('无法打开文件夹选择器。'); return }
    const base = settings.libraryPath
    setBusy(true)
    setError('')
    try {
      const result = await api.settingsSelectFolder({ defaultPath: base })
      const path = typeof result === 'string' ? result : result?.canceled === false ? result.path : ''
      if (!path || path === base) return
      try {
        await updateSettings({ libraryPath: path }, { libraryPath: base })
      } catch (cause) {
        await loadSettings()
        const changed = useSettingsStore.getState().settings.libraryPath !== base
        setError(workspaceMutationErrorMessage(cause, changed
          ? '另一窗口已更改默认位置，请查看后重新选择。' : '无法保存默认位置，请重试。'))
      }
    } catch { setError('未能选择文件夹，请重试。') }
    finally { setBusy(false) }
  }
  return <div className="ui-page ui-tool-page preferences-page structured-preferences settings-screen" aria-label="设置">
    {blocker.state === 'blocked' && !busy && <ReviewSheet label="未保存的设置" onCancel={blocker.reset} transitionSurface>
      <section className="ui-card"><h2>未保存的设置</h2>
        <p>离开会放弃本页未保存的修改。</p>
        <div className="ui-actions">
          <Button onClick={blocker.reset}>继续编辑</Button>
          <Button onClick={blocker.proceed}>{isSettingsPage(blocker.location.pathname) ? '放弃修改并离开' : '放弃修改并返回'}</Button>
        </div>
      </section>
    </ReviewSheet>}
    <div className="preferences-layout"><nav aria-label="设置分类" onKeyDown={event => {
      if ((event.target as HTMLElement).tagName === 'INPUT' || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const visible = sections.filter(item => item.label.includes(query))
      if (!visible.length) return
      const current = visible.findIndex(item => item.id === section)
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? visible.length - 1 : (current + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + visible.length) % visible.length
      navigate(visible[index].target)
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button')[index]?.focus()
    }}>
      <Link className="settings-back" to="/library" aria-label="返回素材工作区" aria-disabled={busy}><ChevronLeft size={17} />返回素材</Link>
      <h1>设置</h1>
      <input className="ui-input" aria-label="搜索设置分类" placeholder="搜索设置" value={query} onChange={event => setQuery(event.target.value)} />
      {groups.map((group, index) => <div className="settings-nav-group" key={index}>
        {group.filter(item => item.label.includes(query)).map(({ id, label, Icon, target }) =>
          <button key={id} type="button" aria-pressed={section === id} onClick={() => navigate(target)}><Icon size={17} />{label}{id === 'tools' && waiting > 0 && <span className="settings-count" aria-label={`${waiting} 条建议等你确认`}>{waiting}</span>}</button>)}
      </div>)}
      {query && !sections.some(item => item.label.includes(query)) && <p className="ui-meta">没有匹配的分类</p>}
    </nav><main ref={content} className="preferences-content">
      {!nested && <h2 className="settings-title">{sections.find(item => item.id === section)!.label}</h2>}
      <section hidden={nested || section !== 'appearance'}>
        <div className="appearance-options" role="group" aria-label="外观">{appearances.map(([value, label]) =>
          <button type="button" key={value} className="appearance-choice" aria-label={`${label}外观`} aria-pressed={appearance === value} onClick={() => setAppearance(value)}>
            <span className={`appearance-miniature ${value}`} aria-hidden="true"><i /><i /><i /><b /></span>{label}
          </button>)}</div>
        <Group title="快捷键">{shortcuts.map(([label, shortcut]) => <Row key={label} label={label}><kbd>{shortcut}</kbd></Row>)}</Group>
      </section>
      {!nested && section === 'library' && <section>
          <Group title="当前资料库">
            <Row label="打开、新建或切换资料库" detail="也可以在这里导入素材、关闭资料库"><Link className="ui-button ui-button-secondary" to="/library" state={{ libraryManage: true }} aria-label="打开与管理资料库" aria-disabled={busy}>管理…</Link></Row>
            <Row label="找回旧素材" detail="查看旧版资料库，取回原件副本"><Link className="ui-button ui-button-secondary" to={appPath('legacy-library')} aria-label="找回旧素材">查看…</Link></Row>
            <Row label="恢复草稿"><Button onClick={() => window.dispatchEvent(new Event('workspace-recovery-open'))}>查看草稿</Button></Row>
          </Group>
          <Group title="默认位置" footer="选择后立即保存。不会移动文件或切换资料库。">
            <Row label={ready ? settings.libraryPath : readState === 'failed' ? '无法读取默认位置' : '正在读取…'}>
              {readState === 'failed' ? <Button onClick={() => { setError(''); void loadSettings() }}>重试</Button>
                : <Button disabled={busy || !ready} onClick={selectFolder}><FolderOpen />选择文件夹</Button>}
            </Row>
            {error && <Notice tone="danger">{error}</Notice>}
          </Group>
      </section>}
      {!nested && section === 'tools' && <><BrowserEntryPanel /><ExternalToolsPanel /></>}
      {nested && <div className="settings-feature-content"><Outlet /></div>}
    </main></div>
  </div>
}
