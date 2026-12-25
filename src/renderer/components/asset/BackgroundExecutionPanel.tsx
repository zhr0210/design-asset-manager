import { RETIRED_MANAGED_VISION_ID } from '../../../shared/constants/retired-managed-vision'
import { INFERENCE_HOST_ID, processingPlace } from '../../../shared/contracts/inference-host.contract'
import { useEffect, useRef, useState } from 'react'
import { useTransientWorkspaceEdit } from '../../workspace-edit-guards'
import { useBackgroundReviewFocus } from './useBackgroundReviewFocus'
import type { VisualAiBackendChoice } from '../../../shared/contracts/visual-ai.contract'
import { getWorkspaceClient } from '../../workspace-client'
import {
  BASIC_CAPABILITIES,
  type BackgroundExecutionPolicy,
  type BackgroundView,
  type BackgroundScope,
  type BackgroundReview,
  type BackgroundExecutionItem,
} from '../../../shared/contracts/background-analysis.contract'
const names = { tags: '标签', caption: '短描述', ocr: 'OCR' },
  labels: Record<string, string> = {
    claimed: '准备中',
    sent: '执行中',
    succeeded: '已保存',
    failed: '执行未完成',
    cancelled: '已取消',
    unknown: '结果不确定',
    deferred: '等待执行',
    abandoned: '已放弃',
  }
type Props = {
  scope: BackgroundScope
  view: BackgroundView
  changed(): void
  refresh?: number
}

type Options = {
  enabled: boolean
  caps: { tags: boolean; caption: boolean; ocr: boolean }
  limit: number
  backendId: string
  model: string
}

function sameOptions(a: Options, b: Options) {
  return (
    a.enabled === b.enabled &&
    a.limit === b.limit &&
    a.backendId === b.backendId &&
    a.model === b.model &&
    BASIC_CAPABILITIES.every(c => a.caps[c] === b.caps[c])
  )
}

export default function BackgroundExecutionPanel(props: Props) {
  const { scope, view } = props
  const policy = view.execution?.policy
  if (!policy) return null
  const identity = JSON.stringify([
    scope.libraryIdentity,
    scope.generation,
    scope.assetId,
    view.sessionToken,
    view.canConfigure,
  ])
  return <SessionSettings key={identity} {...props} policy={policy} />
}

function SessionSettings(props: Props & { policy: BackgroundExecutionPolicy }) {
  const { policy, view, refresh } = props
  const revision = JSON.stringify([policy.revision, view.policy.revision])
  const [draft, setDraft] = useState<{ revision: string; options: Options }>()
  const saved = policy.rules.filter(rule => rule.enabled && rule.capability !== 'ocr' && rule.backendId)
  const split = saved.some(
    rule =>
      rule.backendId !== saved[0].backendId ||
      rule.model !== saved[0].model ||
      rule.location !== saved[0].location ||
      rule.bindingSha256 !== saved[0].bindingSha256,
  )
  const binding = split ? undefined : saved[0]
  const original: Options = {
    enabled: policy.enabled,
    caps: {
      tags: policy.rules.some(rule => rule.capability === 'tags' && rule.enabled),
      caption: policy.rules.some(rule => rule.capability === 'caption' && rule.enabled),
      ocr: policy.rules.some(rule => rule.capability === 'ocr' && rule.enabled),
    },
    limit: policy.dailyCallLimit,
    backendId: binding?.backendId ?? '',
    model: binding?.model ?? '',
  }
  const options = draft?.options ?? original
  const dirty = !sameOptions(options, original)
  const conflict = !!draft && dirty && draft.revision !== revision
  useTransientWorkspaceEdit(dirty)
  const change = (values: Partial<Options>) => {
    const next = { ...options, ...values }
    setDraft(sameOptions(original, next) ? undefined : { revision, options: next })
  }
  return (
    <>
      {conflict && (
        <div role="alert" className="visual-ai-review">
          <p>另一端已修改计划或持续规则。本页输入仍保留，检查后再决定是否使用。</p>
          <p>
            库中当前规则 · {policy.enabled ? '启用' : '暂停'} · 每日上限 {policy.dailyCallLimit} 次
          </p>
          {policy.rules
            .filter(rule => rule.enabled)
            .map(rule => (
              <p key={rule.capability}>
                {names[rule.capability]} · {processingPlace(rule.location, rule.backendId)} · {rule.backendId} /{' '}
                {rule.model}
              </p>
            ))}
          <p>
            当前收集 ·{' '}
            {view.policy.enabled
              ? BASIC_CAPABILITIES.filter(c => view.policy.capabilities[c])
                  .map(c => names[c])
                  .join('、') || '无'
              : '已暂停'}
          </p>
          <button onClick={() => setDraft(undefined)}>放弃本页输入并读取规则</button>
          <button onClick={() => change({})}>检查后继续编辑本页输入</button>
        </div>
      )}
      <ExecutionSettings
        key={revision + '/' + refresh}
        {...props}
        options={options}
        change={change}
        conflict={conflict}
        split={split}
        reset={() => setDraft(undefined)}
        dirty={dirty}
      />
    </>
  )
}

function ExecutionSettings({
  scope,
  view,
  changed,
  policy: p,
  options,
  change,
  conflict,
  split,
  reset,
  dirty,
}: Props & {
  policy: BackgroundExecutionPolicy
  options: Options
  change(values: Partial<Options>): void
  conflict: boolean
  split: boolean
  dirty: boolean
  reset(): void
}) {
  const api = getWorkspaceClient()?.backgroundAnalysis
  const { enabled, caps, limit, backendId, model } = options
  const [backends, setBackends] = useState<VisualAiBackendChoice[]>([])
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [retry, setRetry] = useState(0)
  const [review, setReview] = useState<BackgroundReview | null>(null)
  const [recovery, setRecovery] = useState<{ item: BackgroundExecutionItem; action: 'abandon' | 'rerun' } | null>(
    null,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const life = useRef(0)
  const pending = useRef(false)
  const receipt = useRef<string | null>(null)
  const editable = view.canConfigure && !scope.assetId
  const locked = busy || !!review || !!recovery || conflict
  const ruleFocus = useBackgroundReviewFocus(!!review, busy)
  const recoveryFocus = useBackgroundReviewFocus(!!recovery, busy)
  useTransientWorkspaceEdit(busy || !!review || !!recovery)
  const rerunRule = (item: BackgroundExecutionItem) =>
    p.enabled && view.policy.enabled && view.policy.capabilities[item.capability]
      ? p.rules.find(rule => rule.capability === item.capability && rule.enabled)
      : undefined
  const targetRule = recovery && rerunRule(recovery.item)
  const currentAttempt =
    !recovery ||
    view.execution?.items.some(
      item =>
        item.intentId === recovery.item.intentId &&
        item.attemptId === recovery.item.attemptId &&
        item.state === recovery.item.state &&
        item.assetId === recovery.item.assetId,
    )
  useEffect(() => {
    if (!currentAttempt && !busy) {
      setRecovery(null)
      setError('这条任务已更新，请重新检查当前记录。')
    }
  }, [currentAttempt, busy])
  const unavailable = !backends.some(b => b.id === backendId)
  const needsVision = caps.tags || caps.caption
  const validRule = enabled
    ? (needsVision || caps.ocr) &&
      (!needsVision || (!unavailable && !!model.trim())) &&
      Number.isInteger(limit) &&
      limit >= 1 &&
      limit <= 1000
    : p.enabled
  useEffect(
    () => () => {
      life.current++
      if (receipt.current) void api?.discard(receipt.current).catch(() => {})
      receipt.current = null
    },
    [api],
  )
  useEffect(() => {
    if (!editable) return
    let alive = true
    async function readServices() {
      setListStatus('loading')
      try {
        const result = await getWorkspaceClient()?.visualAi.backends()
        if (!alive) return
        if (result?.ok) {
          setBackends(result.value.filter((item: VisualAiBackendChoice) => item.id !== RETIRED_MANAGED_VISION_ID))
          setListStatus('ready')
        } else setListStatus('failed')
      } catch {
        if (alive) setListStatus('failed')
      }
    }
    void readServices()
    return () => {
      alive = false
    }
  }, [editable, retry])
  const operate = async (action: (valid: () => boolean) => Promise<void>) => {
    if (pending.current) return
    const version = life.current,
      valid = () => version === life.current
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await action(valid)
    } catch {
      if (valid()) setError('操作结果需要检查，请重新读取已保存状态。')
    } finally {
      if (valid()) {
        pending.current = false
        setBusy(false)
      }
    }
  }
  const recover = (item: BackgroundExecutionItem, action: 'reconcile' | 'keep' | 'abandon' | 'rerun') =>
    void operate(async valid => {
      const r = await api!.recover({
        ...scope,
        sessionToken: view.sessionToken,
        assetId: item.assetId,
        intentId: item.intentId,
        attemptId: item.attemptId,
        ...(action === 'rerun'
          ? { action, expectedRevision: p.revision, expectedPlanRevision: view.policy.revision }
          : { action }),
      })
      if (!valid()) return
      setRecovery(null)
      if (r.ok) changed()
      else setError(r.error)
    })
  if (!api) return null
  return (
    <div aria-label="后台持续执行">
      <p>
        {p.enabled ? '后台持续执行已启用' : '后台持续执行已暂停'} · 新入库素材按规则执行，重开后复核配置与资源。
      </p>
      {editable && (
        <>
          <label>
            <input
              type="checkbox"
              checked={enabled}
              onChange={e => change({ enabled: e.target.checked })}
              disabled={locked}
            />
            自动分析新入库素材
          </label>
          {!enabled && p.enabled && <p>暂停将保留原有模型和上限，不应用本页未保存的改动。</p>}
          <div className="visual-ai-actions">
            {BASIC_CAPABILITIES.map(c => (
              <label key={c}>
                <input
                  type="checkbox"
                  checked={caps[c]}
                  disabled={locked || !enabled}
                  onChange={e => change({ caps: { ...caps, [c]: e.target.checked } })}
                />
                {names[c]}
              </label>
            ))}
          </div>
          {split && (
            <p>
              现有规则使用不同模型。选择服务后，将统一更新勾选的视觉任务。
              {p.rules
                .filter(rule => rule.enabled && rule.capability !== 'ocr')
                .map(rule => (
                  <span key={rule.capability}>
                    {' '}
                    {names[rule.capability]} · {rule.backendId} / {rule.model}
                  </span>
                ))}
            </p>
          )}
          <label>
            标签与描述使用
            <select
              aria-label="后台模型服务"
              value={backendId}
              disabled={locked || !enabled}
              onChange={e => {
                change({
                  backendId: e.target.value,
                  model: backends.find(b => b.id === e.target.value)?.defaultModel ?? '',
                })
              }}
            >
              <option value="">选择服务</option>
              {backendId && unavailable && <option value={backendId}>{backendId} · 待检查</option>}
              {backends.map(b => (
                <option key={b.id} value={b.id}>
                  {b.name} · {processingPlace(b.location, b.id)}
                </option>
              ))}
            </select>
          </label>
          {listStatus === 'loading' && <p role="status">正在读取模型服务…</p>}
          {(listStatus === 'failed' ||
            (listStatus === 'ready' && unavailable && (backendId || !backends.length))) && (
            <div>
              <p role="status">
                {listStatus === 'failed' ? '未能读取模型服务。' : '模型服务暂不可用。'}
                可先暂停持续执行，或单独选择已就绪的文字识别。
              </p>
              <button disabled={locked} onClick={() => setRetry(n => n + 1)}>
                重新读取模型服务
              </button>
            </div>
          )}
          <label>
            模型
            <input
              aria-label="后台模型名称"
              readOnly={backendId === INFERENCE_HOST_ID}
              maxLength={256}
              value={model}
              disabled={locked || !enabled}
              onChange={e => change({ model: e.target.value })}
            />
          </label>
          <label>
            云端每日调用上限
            <input
              aria-label="后台每日调用上限"
              type="number"
              min={1}
              max={1000}
              value={limit}
              disabled={locked || !enabled}
              onChange={e => change({ limit: Number(e.target.value) })}
            />
          </label>
          {enabled && !needsVision && !caps.ocr && <p>请选择至少一项能力。</p>}
          {enabled && needsVision && (!backendId || !model.trim()) && <p>请选择模型服务并检查模型名称。</p>}
          <button
            ref={ruleFocus.trigger}
            disabled={locked || !validRule}
            onClick={() =>
              void operate(async valid => {
                const r = await api.prepareExecution({
                  libraryIdentity: scope.libraryIdentity,
                  generation: scope.generation,
                  sessionToken: view.sessionToken,
                  expectedPlanRevision: view.policy.revision,
                  enabled,
                  capabilities: caps,
                  backendId,
                  model,
                  dailyCallLimit: enabled ? limit : p.dailyCallLimit,
                  expectedRevision: p.revision,
                })
                if (!valid()) {
                  if (r.ok) void api.discard(r.value.receipt).catch(() => {})
                  return
                }
                if (r.ok) {
                  receipt.current = r.value.receipt
                  setReview(r.value)
                } else setError(r.error)
              })
            }
          >
            查看执行范围
          </button>
          {dirty && !conflict && (
            <button disabled={locked} onClick={reset}>
              撤销持续规则输入
            </button>
          )}
        </>
      )}
      {review && (
        <div className="visual-ai-review" role="region" aria-label="确认后台持续执行" ref={ruleFocus.region}>
          <p style={{ whiteSpace: 'pre-line' }}>{review.notice}</p>
          <button
            disabled={busy}
            onClick={() => {
              receipt.current = null
              void api.discard(review.receipt).catch(() => {})
              setReview(null)
            }}
          >
            取消
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void operate(async valid => {
                receipt.current = null
                setReview(null)
                const r = await api.confirmExecution(review.receipt)
                if (!valid()) return
                if (r.ok) {
                  reset()
                  changed()
                } else setError(r.error)
              })
            }
          >
            确认保存持续规则
          </button>
        </div>
      )}
      <p>
        今日云端已预留 {view.execution?.budgetUsed ?? 0}/{p.dailyCallLimit} 次调用；自己的推理服务和本机不占用这个次数。
      </p>
      {view.capabilityReadiness?.map(r => (
        <p key={r.capability}>
          {names[r.capability]} · {r.ready ? '可执行' : '等待'} · {r.reason}
        </p>
      ))}
      <div aria-label="后台执行与中断记录">
        {view.execution?.items.map(item => (
          <article className="visual-ai-result" key={item.intentId}>
            <p>
              {names[item.capability]} · {labels[item.state] ?? item.state} · 第 {item.attemptEpoch} 次尝试
              {item.interrupted ? ' · 上次会话中断' : ''}
            </p>
            <small>
              {item.assetTitle ?? '素材'} · {new Date(item.updatedAt).toLocaleString()}
            </small>
            {view.canConfigure && ['unknown', 'failed', 'cancelled', 'deferred'].includes(item.state) && (
              <div className="visual-ai-actions">
                <button disabled={locked} onClick={() => recover(item, 'reconcile')}>
                  检查保存结果
                </button>
                <button disabled={locked} onClick={() => recover(item, 'keep')}>
                  保留当前记录
                </button>
                <button
                  disabled={locked}
                  onClick={e => {
                    recoveryFocus.trigger.current = e.currentTarget
                    setRecovery({ item, action: 'abandon' })
                  }}
                >
                  放弃等待
                </button>
                <button
                  disabled={locked || !rerunRule(item)}
                  onClick={e => {
                    recoveryFocus.trigger.current = e.currentTarget
                    setRecovery({ item, action: 'rerun' })
                  }}
                >
                  重新执行…
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      {recovery && currentAttempt && (
        <div className="visual-ai-review" role="region" aria-label="确认中断处置" ref={recoveryFocus.region}>
          <p>
            {recovery.item.assetTitle ?? '素材'} · {names[recovery.item.capability]} · 第{' '}
            {recovery.item.attemptEpoch} 次尝试
          </p>
          <p>
            素材编号 {recovery.item.assetId} · {new Date(recovery.item.updatedAt).toLocaleString()}
          </p>
          {recovery.action === 'rerun' && targetRule && (
            <p>
              {processingPlace(targetRule.location, targetRule.backendId)} · {targetRule.backendId} / {targetRule.model}
            </p>
          )}
          <p>
            {recovery.action === 'rerun'
              ? '此前请求可能已经执行。重新执行会建立新的请求并采用当前已确认持续规则；云端可能重复计算和扣除额度。原不确定记录保留，不会被删除。'
              : '放弃表示停止等待此前结果，不代表模型未执行或云端费用为零；原记录保留。'}
          </p>
          <button onClick={() => setRecovery(null)} disabled={busy}>
            取消
          </button>
          <button
            disabled={busy || (recovery.action === 'rerun' && !targetRule)}
            onClick={() => recover(recovery.item, recovery.action)}
          >
            {recovery.action === 'rerun' ? '确认可能重复并重新执行' : '确认放弃等待'}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!!view.execution?.history?.length && (
        <details>
          <summary>查看已归档尝试</summary>
          {view.execution.history.map(i => (
            <p key={i.attemptId}>
              {names[i.capability]} · 第 {i.attemptEpoch} 次 · {labels[i.state] ?? i.state} ·{' '}
              {new Date(i.updatedAt).toLocaleString()}
            </p>
          ))}
        </details>
      )}
    </div>
  )
}
