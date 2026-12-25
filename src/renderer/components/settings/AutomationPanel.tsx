import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { requireWorkspaceClient } from '../../workspace-client'
import { appPath } from '../../../shared/workflows/app-navigation.workflow'
import { BASIC_CAPABILITIES, type BackgroundReview, type BackgroundView, type BasicCapability } from '../../../shared/contracts/background-analysis.contract'
import { INFERENCE_HOST_ID, type InferenceHostStatus } from '../../../shared/contracts/inference-host.contract'
import type { RetrievalCoverage } from '../../../shared/contracts/retrieval-workspace.contract'
import { Button, Notice } from '../ui/WorkspacePrimitives'
import { Group, Row, Switch } from '../ui/Group'

const names: Record<BasicCapability, string> = { tags: '标签建议', caption: '一句话描述', ocr: '画面文字' }
type Scope = { libraryIdentity: string; generation: string }
type Choices = Record<BasicCapability, boolean>

/** One switch for everything the app does on its own with a new picture. Detailed rules stay in the background page. */
export default function AutomationPanel({ host }: { host: InferenceHostStatus | null }) {
  const [scope, setScope] = useState<Scope | null>()
  const [view, setView] = useState<BackgroundView | null>(null)
  const [coverage, setCoverage] = useState<RetrievalCoverage | null>(null)
  const [model, setModel] = useState<{ backendId: string; model: string }>()
  const [choices, setChoices] = useState<Choices>()
  const [review, setReview] = useState<BackgroundReview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [readError, setReadError] = useState('')
  const epoch = useRef(0), live = useRef(true), pending = useRef(false), moved = useRef({ done: -1, at: 0 })
  useEffect(() => { setChoices(undefined); setReview(null) }, [scope?.generation, scope?.libraryIdentity, view?.policy.revision, view?.execution?.policy.revision])
  const consumed = useRef('')
  useEffect(() => {
    if (!review) return
    const api = requireWorkspaceClient().backgroundAnalysis
    return () => { if (consumed.current !== review.receipt) void api.discard(review.receipt).catch(() => {}) }
  }, [review])
  const read = useCallback(async () => {
    if (pending.current) return
    const version = ++epoch.current
    const client = requireWorkspaceClient()
    const library = await client.library.inspect()
    if (!live.current || version !== epoch.current) return
    if (library?.state !== 'ready' || !library.identity || !library.generation) { setScope(null); return }
    const next = { libraryIdentity: library.identity, generation: library.generation }
    const [plan, index, settings] = await Promise.all([client.backgroundAnalysis.read(next), client.retrieval.coverage(next).catch(() => null), client.settingsLoad()])
    if (!live.current || version !== epoch.current) return
    setScope(next); setCoverage(index)
    setModel(settings.aiTaskModels?.tags ?? settings.aiTaskModels?.analyze)
    if (plan.ok) { setView(plan.value); setReadError('') } else { setView(null); setReadError(plan.error) }
  }, [])
  useEffect(() => {
    live.current = true
    const load = () => void read().catch(() => { if (live.current) setReadError('暂时读不到自动整理的状态。') })
    load()
    const timer = setInterval(load, 3000)
    return () => { live.current = false; clearInterval(timer) }
  }, [read, host?.configured, host?.address])

  if (scope === null) return <Group title="自动整理"><Row label="还没有打开素材库"><Link className="ui-button ui-button-secondary" to="/library">打开素材库</Link></Row></Group>
  if (!scope || !view) return <Group title="自动整理"><Row label={readError || '正在读取…'} /></Group>

  const policy = view.execution?.policy
  const saved: Choices = { tags: true, caption: true, ocr: true }
  // A new library has every rule off. That is no choice yet, so the single switch starts all of them.
  if (policy?.rules.some(rule => rule.enabled)) for (const rule of policy.rules) saved[rule.capability] = rule.enabled
  const enabled = Boolean(policy?.enabled && view.policy.enabled)
  const wanted = choices ?? saved
  const own = model?.backendId === INFERENCE_HOST_ID
  const count = (...state: string[]) => view.counts.filter(row => state.includes(row.state)).reduce((sum, row) => sum + row.count, 0)
  const done = count('succeeded'), left = count('waiting', 'running'), stuck = count('failed', 'unknown')
  const waiting = view.capabilityReadiness?.find(row => saved[row.capability] && !row.ready)?.reason
  // The owner agreed to another model or address. Nothing runs until they have seen the new one.
  const outdated = enabled && Boolean(view.capabilityReadiness?.some(row => saved[row.capability] && row.needsReview))
  // Starting covers the whole library unless told otherwise; a later change does not add old pictures by itself.
  const withExisting = !enabled
  const act = async (work: () => Promise<void>) => {
    if (pending.current) return
    ++epoch.current; pending.current = true; setBusy(true); setError('')
    try { await work() } catch { setChoices(undefined); setReview(null); setError('暂时无法确认保存结果，请先查看当前状态。') } finally { pending.current = false; if (live.current) setBusy(false) }
  }
  const prepare = (on: boolean, capabilities = wanted) => act(async () => {
    if (on && !Object.values(capabilities).some(Boolean)) { setError('请至少选择一项。'); return }
    const api = requireWorkspaceClient().backgroundAnalysis
    const result = await api.prepareExecution({ ...scope, sessionToken: view.sessionToken, enabled: on, capabilities,
      expectedPlanRevision: view.policy.revision, expectedRevision: policy?.revision ?? 0, dailyCallLimit: policy?.dailyCallLimit ?? 24,
      ...(model ?? {}), ...(on ? { includeExisting: withExisting, keepServices: enabled } : {}) })
    if (!result.ok) { setError(result.error); return }
    // Retained rules can still send to a different service. Only Main knows the resolved bindings.
    if (result.value.requiresUpgrade || (on && !(own && result.value.ownerHostOnly))) {
      if (!live.current) { await api.discard(result.value.receipt); return }
      setChoices(capabilities)
      setReview(result.value)
      return
    }
    const next = await api.confirmExecution(result.value.receipt)
    if (next.ok) { setView(next.value); setChoices(undefined); setReview(null) } else setError(next.error)
  })
  const confirm = () => act(async () => {
    consumed.current = review!.receipt
    const next = await requireWorkspaceClient().backgroundAnalysis.confirmExecution(review!.receipt)
    setReview(null); setChoices(undefined)
    if (next.ok) setView(next.value); else setError(next.error)
  })
  const cancel = () => { setReview(null); setChoices(undefined) }
  // Work pauses for a moment between pictures. Name a reason only once nothing has moved for a while.
  if (moved.current.done !== done) moved.current = { done, at: Date.now() }
  const stalled = Date.now() - moved.current.at > 15000
  // Rules keep their own service, so work on another one goes on without a default model or a host.
  const gone = !model && !host?.configured && Boolean(policy?.rules.filter(rule => rule.enabled).every(rule => rule.backendId === INFERENCE_HOST_ID))
  const progress = !enabled ? '已关闭' : gone ? (left ? `等待可用的 AI，还剩 ${left} 项` : '等待可用的 AI') : outdated ? '已暂停：模型已更换，请确认后继续。' : waiting && left && stalled ? waiting : left ? `正在整理，已完成 ${done} 项，还剩 ${left} 项` : done ? `已完成 ${done} 项` : '等待新素材'
  return <Group title="自动整理" aria-label="自动整理" footer="开启后整理已有和新收录的图片，不会覆盖你确认的标签和写的描述。">
    <Row label="自动整理素材" detail={<span role="status">{progress}{stuck > 0 && <> · <Link to={appPath('ai-background')}>{stuck} 项没有完成</Link></>}</span>}>
      <Switch label="自动整理素材" checked={enabled || Boolean(review)} disabled={busy || (!enabled && !model) || !view.canConfigure} onChange={on => review ? cancel() : void prepare(on)} />
    </Row>
    {!model && <Row label="先安装或连接 AI" detail={host?.configured ? '当前连接没有提供看图模型。' : '准备好后就能自动整理，也可以在“任务用哪个模型”里选别的服务。'} />}
    {model && BASIC_CAPABILITIES.map(capability => <Row key={capability} label={names[capability]}>
      <Switch label={names[capability]} checked={wanted[capability]} disabled={busy || Boolean(review) || !view.canConfigure}
        onChange={on => {
          const next = { ...wanted, [capability]: on }
          if (!enabled) { setChoices(next); return }
          if (!Object.values(next).some(Boolean)) { setError('请至少选择一项，或关闭自动整理。'); return }
          void prepare(true, next)
        }} />
    </Row>)}
    {outdated && !review && model && <div className="ui-group-form"><div className="ui-actions">
      <Button variant="primary" disabled={busy || !view.canConfigure} onClick={() => void prepare(true)}>确认并继续</Button>
    </div></div>}
    {review && <div className="ui-group-form" role="region" aria-label="确认自动整理">
      <p style={{ whiteSpace: 'pre-line' }}>{review.notice}</p>
      <div className="ui-actions"><Button variant="primary" disabled={busy} onClick={() => void confirm()}>{busy ? '正在保存…' : '开始自动整理'}</Button><Button disabled={busy} onClick={cancel}>取消</Button></div>
    </div>}
    {own && coverage && <Row label="按意思搜索的索引" detail="AI 就绪后自动更新，搜索框会用到它。">
      <span className="ui-meta" role="status">{coverage.total === 0 ? '等待素材' : coverage.indexed >= coverage.total ? `${coverage.total} 份都已建立` : `已建立 ${coverage.indexed} / ${coverage.total}`}</span>
    </Row>}
    {(error || readError) && <Notice tone="danger">{error || readError}</Notice>}
  </Group>
}
