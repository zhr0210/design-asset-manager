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
  const [existing, setExisting] = useState<boolean>()
  const [review, setReview] = useState<BackgroundReview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [readError, setReadError] = useState('')
  const live = useRef(true), pending = useRef(false), moved = useRef({ done: -1, at: 0 })
  const read = useCallback(async () => {
    if (pending.current) return
    const client = requireWorkspaceClient()
    const library = await client.library.inspect()
    if (!live.current) return
    if (library?.state !== 'ready' || !library.identity || !library.generation) { setScope(null); return }
    const next = { libraryIdentity: library.identity, generation: library.generation }
    const [plan, index, settings] = await Promise.all([client.backgroundAnalysis.read(next), client.retrieval.coverage(next).catch(() => null), client.settingsLoad()])
    if (!live.current) return
    setScope(next); setCoverage(index)
    setModel(settings.aiTaskModels?.tags ?? settings.aiTaskModels?.analyze)
    if (plan.ok) { setView(plan.value); setReadError('') } else setReadError(plan.error)
  }, [])
  useEffect(() => {
    live.current = true
    const load = () => void read().catch(() => { if (live.current) setReadError('暂时读不到自动整理的状态。') })
    load()
    const timer = setInterval(load, 3000)
    return () => { live.current = false; clearInterval(timer) }
  }, [read])

  if (scope === null) return <Group title="自动整理" footer="打开素材库后可以设置。"><Row label="还没有打开素材库"><Link className="ui-button ui-button-secondary" to="/library">打开素材库</Link></Row></Group>
  if (!scope || !view) return <Group title="自动整理"><Row label={readError || '正在读取…'} /></Group>

  const policy = view.execution?.policy
  const saved: Choices = { tags: true, caption: true, ocr: true }
  if (policy?.rules.length) for (const rule of policy.rules) saved[rule.capability] = rule.enabled
  const enabled = Boolean(policy?.enabled && view.policy.enabled)
  const wanted = choices ?? saved
  const own = model?.backendId === INFERENCE_HOST_ID
  const count = (...state: string[]) => view.counts.filter(row => state.includes(row.state)).reduce((sum, row) => sum + row.count, 0)
  const done = count('succeeded'), left = count('waiting', 'running'), stuck = count('failed', 'unknown')
  const waiting = view.capabilityReadiness?.find(row => saved[row.capability] && !row.ready)?.reason
  // The owner agreed to another model or address. Nothing runs until they have seen the new one.
  const outdated = enabled && Boolean(view.capabilityReadiness?.some(row => saved[row.capability] && row.needsReview))
  const changed = enabled && BASIC_CAPABILITIES.some(c => wanted[c] !== saved[c])
  // Starting covers the whole library unless told otherwise; a later change does not add old pictures by itself.
  const withExisting = existing ?? !enabled
  const act = async (work: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    try { await work() } catch { setError('没有保存成功，请重试。') } finally { pending.current = false; if (live.current) setBusy(false) }
  }
  const prepare = (on: boolean) => act(async () => {
    const api = requireWorkspaceClient().backgroundAnalysis
    const result = await api.prepareExecution({ ...scope, sessionToken: view.sessionToken, enabled: on, capabilities: wanted,
      expectedPlanRevision: view.policy.revision, expectedRevision: policy?.revision ?? 0, dailyCallLimit: policy?.dailyCallLimit ?? 24,
      ...(model ?? {}), ...(on ? { includeExisting: withExisting, keepServices: enabled } : {}) })
    if (!result.ok) { setError(result.error); return }
    // Stopping needs no second question; starting shows what will be sent and where.
    if (on) { setReview(result.value); return }
    const next = await api.confirmExecution(result.value.receipt)
    if (next.ok) { setView(next.value); setChoices(undefined); setExisting(undefined) } else setError(next.error)
  })
  const confirm = () => act(async () => {
    const next = await requireWorkspaceClient().backgroundAnalysis.confirmExecution(review!.receipt)
    setReview(null)
    if (next.ok) { setView(next.value); setChoices(undefined); setExisting(undefined) } else setError(next.error)
  })
  const cancel = () => { void requireWorkspaceClient().backgroundAnalysis.discard(review!.receipt).catch(() => {}); setReview(null) }
  // Work pauses for a moment between pictures. Name a reason only once nothing has moved for a while.
  if (moved.current.done !== done) moved.current = { done, at: Date.now() }
  const stalled = Date.now() - moved.current.at > 15000
  const progress = !enabled ? '已关闭' : outdated ? '已暂停：模型或主机已更换，核对后继续。' : waiting && left && stalled ? waiting : left ? `正在整理，已完成 ${done} 项，还剩 ${left} 项` : done ? `已完成 ${done} 项` : '等待新素材'
  return <Group title="自动整理" aria-label="自动整理" footer="结果都是建议，不会覆盖你确认的标签和写的描述。">
    <Row label="自动整理素材" detail={<span role="status">{progress}{stuck > 0 && <> · <Link to={appPath('ai-background')}>{stuck} 项没有完成</Link></>}</span>}>
      <Switch label="自动整理素材" checked={enabled || Boolean(review)} disabled={busy || !model || !view.canConfigure} onChange={on => review ? cancel() : void prepare(on)} />
    </Row>
    {!model && <Row label="先连接推理主机" detail={host?.configured ? '主机没有提供看图模型。' : '连接后就能自动整理，也可以在“任务用哪个模型”里选别的服务。'} />}
    {model && BASIC_CAPABILITIES.map(capability => <Row key={capability} label={names[capability]}>
      <Switch label={names[capability]} checked={wanted[capability]} disabled={busy || Boolean(review) || !view.canConfigure}
        onChange={on => setChoices({ ...wanted, [capability]: on })} />
    </Row>)}
    {model && (!enabled || changed) && !review && <Row label="也整理库里已有的图片" detail="已经整理过的不会重复处理。">
      <Switch label="也整理库里已有的图片" checked={withExisting} disabled={busy} onChange={setExisting} />
    </Row>}
    {outdated && !changed && !review && model && <div className="ui-group-form"><div className="ui-actions">
      <Button variant="primary" disabled={busy || !view.canConfigure} onClick={() => void prepare(true)}>核对并继续</Button>
    </div></div>}
    {changed && !review && <div className="ui-group-form"><div className="ui-actions">
      <Button variant="primary" disabled={busy || !BASIC_CAPABILITIES.some(c => wanted[c])} onClick={() => void prepare(true)}>应用更改</Button>
      <Button onClick={() => { setChoices(undefined); setExisting(undefined) }}>还原</Button>
    </div></div>}
    {review && <div className="ui-group-form" role="region" aria-label="确认自动整理">
      <p style={{ whiteSpace: 'pre-line' }}>{review.notice}</p>
      <div className="ui-actions"><Button variant="primary" disabled={busy} onClick={() => void confirm()}>{busy ? '正在保存…' : '开始自动整理'}</Button><Button disabled={busy} onClick={cancel}>取消</Button></div>
    </div>}
    {own && coverage && <Row label="按意思搜索的索引" detail="连接主机后自动更新，搜索框会用到它。">
      <span className="ui-meta" role="status">{coverage.total === 0 ? '等待素材' : coverage.indexed >= coverage.total ? `${coverage.total} 份都已建立` : `已建立 ${coverage.indexed} / ${coverage.total}`}</span>
    </Row>}
    {(error || readError) && <Notice tone="danger">{error || readError}</Notice>}
  </Group>
}
