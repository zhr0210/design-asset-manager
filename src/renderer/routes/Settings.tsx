import { getWorkspaceClient } from '../workspace-client'
import {appPath, getAppNavigationItem, AI_SECTION_ROUTES} from '../../shared/workflows/app-navigation.workflow'
import React, { useEffect, useState } from 'react'
import { Link, Outlet, useBlocker, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { FolderOpen, HardDrive, Moon, Sun, Save, Sparkles, ShieldCheck, Keyboard, Tags, LayoutDashboard, Archive, HelpCircle, History, LogOut } from 'lucide-react'
import { useSettingsStore } from '../stores/settings.store'
import { useUIStore } from '../stores/ui.store'
import { Button, Notice, PageHeader, ReviewSheet } from '../components/ui/WorkspacePrimitives'
import { useTransientWorkspaceEdit } from '../workspace-edit-guards'
import { workspaceMutationErrorMessage } from '../../shared/client/workspace-connection-error'
import BrowserEntryPanel from '../components/settings/BrowserEntryPanel'

const sections = [
  { id: 'appearance', label: '外观与操作', Icon: Sun, target: '/settings?section=appearance' },
  { id: 'library', label: '资料库', Icon: HardDrive, target: '/settings?section=library' },
  { id: 'ai', label: 'AI 与模型', Icon: Sparkles, target: appPath('ai-console') },
  { id: 'tags', label: '标签管理', Icon: Tags, target: appPath('tag-manager') },
  { id: 'overview', label: '仪表盘', Icon: LayoutDashboard, target: appPath('dashboard') },
  { id: 'legacy', label: '找回旧素材', Icon: Archive, target: appPath('legacy-library') },
  { id: 'shortcuts', label: '快捷键', Icon: Keyboard, target: '/settings?section=shortcuts' },
  { id: 'advanced', label: '高级维护', Icon: ShieldCheck, target: '/settings?section=advanced' },
  { id: 'about', label: '帮助与关于', Icon: HelpCircle, target: appPath('about') }
] as const

const isSettingsPage = (path: string) => path === '/settings' || path.startsWith('/settings/')

export default function Settings() {
  const { settings, pathDraft, readState, updateSettings, loadSettings } = useSettingsStore()
  const { theme, toggleTheme } = useUIStore()
  const [params] = useSearchParams()
  const location = useLocation(), navigate = useNavigate()
  const routeId = getAppNavigationItem(location.pathname)?.id
  const nested = location.pathname !== '/settings'
  const section = nested ? (routeId && AI_SECTION_ROUTES.includes(routeId) ? 'ai' : routeId === 'tag-manager' ? 'tags' : routeId === 'dashboard' ? 'overview' : routeId === 'legacy-library' ? 'legacy' : 'about') : ['appearance','library','shortcuts','advanced'].includes(params.get('section') || '') ? params.get('section')! : 'appearance'
  useEffect(() => { if (!nested && params.get('section') === 'ai') navigate(appPath('ai-console'), { replace: true }) }, [nested, params, navigate])
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null)
  const libraryPath = pathDraft?.value ?? settings.libraryPath
  const dirty = Boolean(pathDraft) && (saving || libraryPath !== settings.libraryPath)
  const conflicting = dirty && !saving && pathDraft?.base !== settings.libraryPath
  const busy = saving || choosing
  const ready = readState === 'ready'
  const hasOtherEdits = useTransientWorkspaceEdit(dirty || busy)
  const blocker = useBlocker(({currentLocation, nextLocation}) => {
    if (currentLocation.pathname === nextLocation.pathname) return false
    return hasOtherEdits() || ((busy || dirty) && !isSettingsPage(nextLocation.pathname))
  })
  const leave = blocker.state === 'blocked'
  const leavingSettings = leave && !isSettingsPage(blocker.location.pathname)
  const pathReview = leavingSettings && dirty
  const formReview = leave && hasOtherEdits()
  useEffect(() => {
    if (blocker.state === 'blocked' && busy) blocker.reset()
  }, [blocker, busy])
  useEffect(() => { void loadSettings() }, [loadSettings])
  useEffect(() => {
    if (ready && pathDraft && !dirty) useSettingsStore.setState({ pathDraft: undefined })
  }, [ready, pathDraft, dirty])
  const editPath = (value: string, base = pathDraft?.base ?? settings.libraryPath) => {
    useSettingsStore.setState({ pathDraft: { value, base } })
    setFeedback(null)
  }
  const cancel = () => {
    useSettingsStore.setState({ pathDraft: undefined })
    setFeedback(null)
  }
  const selectFolder = async () => {
    if (busy || !ready) return
    setChoosing(true)
    try {
      const api = getWorkspaceClient()
      if (!api?.settingsSelectFolder) { setFeedback({ error: true, text: '当前环境无法打开文件夹选择器。' }); return }
      const result = await api.settingsSelectFolder({ defaultPath: libraryPath })
      const selectedPath = typeof result === 'string' ? result : result?.canceled === false && typeof result.path === 'string' ? result.path : ''
      if (selectedPath) editPath(selectedPath)
    } catch { setFeedback({ error: true, text: '未能选择文件夹，请重试。' }) }
    finally { setChoosing(false) }
  }
  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !ready || !pathDraft || !dirty || conflicting || leave) return
    setSaving(true)
    setFeedback(null)
    try {
      await updateSettings({ libraryPath }, { libraryPath: pathDraft.base })
      const latest = useSettingsStore.getState().pathDraft
      useSettingsStore.setState({ pathDraft: latest && latest.value !== libraryPath
        ? { value: latest.value, base: libraryPath } : undefined })
      setFeedback({ error: false, text: '偏好已保存。' })
    } catch (error) {
      setFeedback({ error: true, text: workspaceMutationErrorMessage(error, '偏好未保存，输入仍保留。设置可能已在另一界面变化，请重新核对后保存。') })
      await loadSettings()
    } finally { setSaving(false) }
  }
  return <div className="ui-page ui-tool-page preferences-page structured-preferences settings-screen" aria-label="设置">
    <PageHeader eyebrow="PREFERENCES" title="设置" description="按工作方式组织偏好，清楚知道每一项影响哪里。" actions={<Link className="ui-button ui-button-secondary" to="/library" aria-disabled={busy}>返回素材工作区</Link>} />
    {feedback && <Notice tone={feedback.error ? 'danger' : 'positive'}>{feedback.text}</Notice>}
    {conflicting && <Notice>
      <p>另一界面已保存新的偏好，当前输入仍保留。</p>
      <details><summary>核对当前已保存偏好</summary><p>素材存储路径偏好：{settings.libraryPath}</p></details>
      <Button disabled={busy || !ready} onClick={() => {
        editPath(libraryPath, settings.libraryPath)
        setFeedback({ error: false, text: '已采用当前偏好为保存基准。页面输入仍待保存。' })
      }}>核对后采用当前偏好为基准</Button>
    </Notice>}
    {leave && !busy && <ReviewSheet label={pathReview ? '未保存的路径偏好' : '未保存的设置'} onCancel={blocker.reset} transitionSurface>
      <section className="ui-card"><h2>{pathReview ? '未保存的路径偏好' : '未保存的设置'}</h2>
        {pathReview && <p>路径输入可以暂存在本窗口，关闭后会丢失。返回工作区不会更改存储位置。</p>}
        {formReview && <p>离开会放弃当前分类中未保存的修改。已经提交的操作会继续。</p>}
        <div className="ui-actions">
          <Button onClick={blocker.reset}>继续编辑</Button>
          {pathReview && <Button variant="primary" onClick={blocker.proceed}>
            {formReview ? '暂存路径并放弃本页修改' : '暂存输入并返回'}
          </Button>}
          <Button onClick={() => {
            if (pathReview) cancel()
            blocker.proceed()
          }}>{leavingSettings ? '放弃修改并返回' : '放弃修改并离开'}</Button>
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
    }}><input className="ui-input" aria-label="搜索设置分类" placeholder="搜索设置" value={query} onChange={event => setQuery(event.target.value)} />
      {sections.filter(item => item.label.includes(query)).map(({ id, label, Icon }) => <button key={id} type="button" aria-pressed={section === id} onClick={() => navigate(sections.find(item => item.id === id)!.target)}><Icon size={17} />{label}</button>)}
      {query && !sections.some(item => item.label.includes(query)) && <p className="ui-meta">没有匹配的分类</p>}
      <div className="settings-application-actions">
        <button type="button" onClick={() => window.dispatchEvent(new Event('workspace-recovery-open'))}><History size={17} />本机恢复草稿</button>
        <button type="button" onClick={() => window.dispatchEvent(new Event('workspace-quit'))}><LogOut size={17} />退出整个 DAM</button>
      </div>
    </nav><main className="preferences-content">
      <section hidden={nested || section !== 'appearance'} className="ui-card"><h2>外观与操作</h2><p className="ui-meta">应用外观即时生效，在素材工作区左侧选择查看模式。</p><div className="appearance-options">{(['light', 'dark'] as const).map(value => <button type="button" key={value} className="appearance-choice" aria-label={value === 'light' ? '浅色外观' : '深色外观'} aria-pressed={theme === value} onClick={() => { if (theme !== value) toggleTheme() }}><span className={`appearance-miniature ${value}`}><span /><span><i /><i /><i /></span></span><span className="appearance-choice-label">{value === 'light' ? <Sun size={16} /> : <Moon size={16} />}{value === 'light' ? '浅色' : '深色'}</span></button>)}</div><p className="ui-meta">模式切换采用玻璃过渡。开启系统“减少动态效果”后改用短淡入淡出；减少透明度或增强对比度时使用更实的背景。</p></section>
      <form id="workspace-preferences" onSubmit={handleSave}>
        <section hidden={nested || section !== 'library'} className="ui-card"><h2>资料库</h2><Notice>这里保存默认路径偏好，不切换当前资料库或迁移文件。</Notice><div className="ui-actions"><Link className="ui-button ui-button-secondary" to="/library" state={{ libraryManage: true }} aria-disabled={busy}>打开与管理资料库</Link><Link className="ui-button ui-button-secondary" to={appPath('legacy-library')}>找回旧素材</Link></div><label className="ui-field"><span>素材存储路径偏好</span><span className="ui-actions"><input className="ui-input flex-1 min-w-0" aria-label="素材存储路径偏好" value={pathDraft || ready ? libraryPath : ''} disabled={choosing || (!ready && !pathDraft)} onChange={event => editPath(event.target.value)} required /><Button disabled={busy || !ready} onClick={selectFolder}><FolderOpen />浏览文件夹</Button></span></label></section>

      </form>
      <section hidden={nested || section !== 'shortcuts'} className="ui-card"><h2>快捷键</h2>{[['搜索素材', '⌘ F / Ctrl F'], ['查看素材时进入专注模式', '空格'], ['勾选或取消选择素材', '勾选框上按空格'], ['专注模式切换素材', '← / →'], ['本机助手', '⌘ Shift . / Ctrl Shift .'], ['关闭当前浮层', 'Esc'], ['切换查看模式', '左侧模式按钮 · Tab 定位，Enter 切换']].map(([label, shortcut]) => <div className="preference-row" key={label}><span>{label}</span><kbd>{shortcut}</kbd></div>)}</section>
      {!nested && section === 'advanced' && <section><Notice>维护操作会先检查目标与范围。配置外部模型服务不会授权上传素材。</Notice><Link className="ui-button ui-button-secondary" to={appPath('about')}>帮助与当前构建</Link><Link className="ui-button ui-button-secondary" to={appPath('ai-diagnostics')}>查看现行诊断</Link><BrowserEntryPanel /></section>}
      {nested && <div className="settings-feature-content"><Outlet /></div>}
    </main></div>
    {!nested && section === 'library' && <footer className="preferences-savebar">
      <span role="status">{saving ? '正在保存…' : choosing ? '正在选择文件夹…'
        : readState === 'failed' ? '暂时无法核实已保存的路径偏好' : !ready ? '正在读取路径偏好…'
        : dirty ? '有尚未保存的偏好更改' : '路径偏好已同步'}</span>
      <div className="ui-actions">
        {readState === 'failed' && <Button disabled={busy} onClick={() => void loadSettings()}>重新读取偏好</Button>}
        {dirty && <Button disabled={busy} onClick={cancel}>取消修改</Button>}
        <Button type="submit" form="workspace-preferences" variant="primary" disabled={!ready || !dirty || busy || conflicting}><Save />{saving ? '保存中…' : '保存偏好'}</Button>
      </div>
    </footer>}
  </div>
}
