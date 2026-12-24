import React, { useCallback, useEffect, useRef, useState } from "react";
import { requireWorkspaceClient } from "../../workspace-client";
import { useTransientWorkspaceEdit } from '../../workspace-edit-guards'
import { isResourcePolicy, sameResourcePolicy, type AiResourcePolicy, type AiDeviceResourceSample, type AdmissionWaitReason, type LocalWorkStatus, type ResidentPhase } from '../../../shared/contracts/local-ai-resources.contract'

const workload = { vision: '视觉分析', retrieval: '图文检索', ocr: '文字识别', local: '本机工作' }
const phaseLabels: Record<ResidentPhase, string> = {
  loading: '装载中', executing: '执行中', idle: '空闲驻留', releasing: '释放中',
}
const waitLabels: Record<AdmissionWaitReason, string> = {
  'exit-unconfirmed': '等待进程退出', inference: '等待当前推理完成', 'memory-unknown': '等待有效内存采样',
  memory: '等待内存余量', pressure: '系统压力较高，暂停新批次', capacity: '等待可用名额',
}
const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1) + ' GiB'
const peak = (bytes: number) => bytes > 0 ? '实测峰值 ' + gib(bytes) : '峰值未测'
type Resident = { owner: string; phase: ResidentPhase; unconfirmed: boolean; bytes: number; peakBytes: number }

function LocalWork({ work, residents }: { work: LocalWorkStatus; residents: Resident[] }) {
  return <section aria-label="本机推理与释放">
    <h3>本机推理与释放</h3>
    <p>{work.active ? workload[work.active] + '占用推理名额' : '推理名额空闲'} · 同时最多一项重型推理</p>
    {work.active !== 'ocr' && work.ocrRequests > 0 && <p>独立文字识别 · {work.ocrRequests} 项</p>}
    {residents.map(item => {
      const kind = item.owner === 'retrieval-runtime' ? 'retrieval' : item.owner.startsWith('managed-vision:') ? 'vision' : null
      if (!kind) return null
      return <p key={item.owner}>{workload[kind]} · {item.unconfirmed ? '退出未确认，仍保留预算' : phaseLabels[item.phase]} ·
        驻留许可 {gib(item.bytes)} · {peak(item.peakBytes)}</p>
    })}
    {work.queue.map((item, i) => <p key={i}>{item.priority === 'foreground' ? '前台' : '后台'} · {workload[item.kind]} ·
      排队 {item.waitMs} 毫秒 · {waitLabels[item.reason]}</p>)}
    <p>本次启动已获准任务最长排队时间 · 前台 {work.peakWaitMs.foreground} 毫秒 · 后台 {work.peakWaitMs.background} 毫秒</p>
    {work.recentReleases.map((item, i) => <p key={i}>{workload[item.kind]} · 已释放 · {peak(item.peakBytes)} ·
      持有许可 {item.heldMs} 毫秒 · {new Date(item.releasedAt).toLocaleTimeString()}</p>)}
  </section>
}

interface ResourceView {
  policy: AiResourcePolicy
  sample: {kind: 'known' | 'unknown'; freeRamBytes: number}
  residentBytes: number
  materialBytes: number
  computeBytes: number
  waiting: number
  activity: 'active' | 'idle' | 'unknown'
  computeThreads: number
  concurrency: number
  work?: LocalWorkStatus
  residents: Resident[]
  devices?: AiDeviceResourceSample[]
  preparedCache?: {bytes: number; entries: number; hits: number}
  reason?: string
}

function verified(value: ResourceView): ResourceView {
  if (!isResourcePolicy(value?.policy) || !['known','unknown'].includes(value.sample?.kind) ||
      (value.sample.kind === 'known' && (!Number.isFinite(value.sample.freeRamBytes) || value.sample.freeRamBytes < 0)) ||
      ![value.residentBytes, value.materialBytes, value.computeBytes, value.waiting,
        value.computeThreads, value.concurrency].every(n => Number.isFinite(n) && n >= 0))
    throw Error('AI_RESOURCES_INCOMPLETE')
  return value
}

export default function AiResourcesPanel() {
  const [snapshot, setSnapshot] = useState<ResourceView | null>(null)
  const [draft, setDraft] = useState<{base: AiResourcePolicy; next: AiResourcePolicy} | null>(null)
  const [busy, setBusy] = useState(false)
  const [readError, setReadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [notice, setNotice] = useState<{policy: AiResourcePolicy; text: string} | null>(null)
  const pendingPolicy = useRef<AiResourcePolicy | null>(null)
  const phase = useRef<'idle' | 'read' | 'write'>('idle')
  const request = useRef(0)
  const status = readError ? null : snapshot
  const current = snapshot?.policy
  const value = draft?.next ?? current
  const conflict = Boolean(current && draft && !sameResourcePolicy(current, draft.base) && !sameResourcePolicy(current, draft.next))
  useTransientWorkspaceEdit(Boolean(draft) || busy)

  const refresh = useCallback(async () => {
    if (phase.current !== 'idle') return
    phase.current = 'read'
    const id = ++request.current
    try {
      const next = verified(await requireWorkspaceClient().aiResources.read())
      if (request.current !== id) return
      setSnapshot(next)
      setReadError('')
      const pending = pendingPolicy.current
      if (pending) {
        pendingPolicy.current = null
        if (sameResourcePolicy(pending, next.policy)) {
          setNotice({policy: pending, text: '已核对，当前策略与提交内容一致。'})
          setSaveError('')
        } else {
          setSaveError('当前策略与提交内容不同，请核对后再决定是否保存。')
        }
      } else {
        setNotice(previous => previous && sameResourcePolicy(previous.policy, next.policy) ? previous : null)
      }
      setDraft(previous => previous && sameResourcePolicy(previous.next, next.policy) ? null : previous)
    } catch {
      if (request.current === id) setReadError('资源状态暂时不可读，请重新核对。')
    } finally {
      if (request.current === id) phase.current = 'idle'
    }
  }, [])
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), 2000)
    return () => { ++request.current; phase.current = 'idle'; clearInterval(timer) }
  }, [refresh])

  const edit = (patch: Partial<AiResourcePolicy>) => {
    if (!value || !current || !status || busy || conflict) return
    const next = {...value, ...patch}
    setDraft(sameResourcePolicy(next, current) ? null : {base: current, next})
    setSaveError('')
    setNotice(null)
  }
  const apply = async (action: 'save' | 'release') => {
    if (phase.current === 'write' || !status) return
    const api = requireWorkspaceClient().aiResources
    let execute: () => Promise<ResourceView>
    if (action === 'save') {
      if (!draft || conflict) return
      execute = () => api.configure(draft.next, draft.base)
    } else {
      execute = () => api.releaseIdle()
    }
    phase.current = 'write'
    const id = ++request.current
    setBusy(true)
    setSaveError('')
    setNotice(null)
    try {
      const next = verified(await execute())
      if (request.current !== id) return
      setSnapshot(next)
      if (action === 'save' && draft) {
        if (!sameResourcePolicy(next.policy, draft.next)) throw Error('AI_RESOURCE_POLICY_CHANGED')
        setDraft(null)
        setNotice({policy: next.policy, text: '资源策略已保存。'})
      }
    } catch {
      if (request.current !== id) return
      if (action === 'save' && draft) pendingPolicy.current = draft.next
      setSaveError(action === 'save' ? '资源策略保存结果尚未确认，请核对当前策略。'
        : '空闲资源释放尚未确认。活跃执行与未退出的实例保持占用。')
      setReadError('正在核对资源状态。')
    } finally {
      if (request.current === id) {
        phase.current = 'idle'
        setBusy(false)
        void refresh()
      }
    }
  }
  const reserve = value ? Math.round(value.reserveFraction * 100) : 0
  return (
    <section className="ui-card" aria-label="AI 资源预算">
      <h2>资源与忙闲策略</h2>
      <p>
        为其他应用保留内存余量。预算影响新准入；正在计算和尚未退出的模型继续计入占用。
      </p>
      {!snapshot && !readError && <p role="status">正在读取本机资源与策略…</p>}
      {readError && <button className="ui-button" disabled={busy} onClick={() => void refresh()}>重新读取资源状态</button>}
      {value && <div className="ui-actions">
      <label>
        运行策略{" "}
        <select
          aria-label="运行策略"
          value={value.mode}
          disabled={busy || !status || conflict}
          onChange={(e) => edit({mode: e.target.value as AiResourcePolicy['mode']})}
        >
          <option value="quiet">最省资源</option>
          <option value="normal">平衡</option>
          <option value="accelerated">最快响应</option>
        </select>
      </label>
      <label>
        为其他应用预留 {reserve}%{" "}
        <input
          aria-label="其他应用内存预留"
          type="range"
          min={5}
          max={80}
          step={1}
          value={reserve}
          disabled={busy || !status || conflict}
          onChange={(e) => edit({reserveFraction: Number(e.target.value) / 100})}
        />
      </label>
      <button
        className="ui-button ui-button-primary"
        disabled={busy || !status || !draft || conflict}
        onClick={() => void apply('save')}
      >
        保存资源策略
      </button>
      {draft && <button className="ui-button ui-button-secondary" disabled={busy || !status}
        onClick={() => {setDraft(null);setSaveError('');setNotice(null)}}>恢复当前策略</button>}
      <button className="ui-button ui-button-secondary" disabled={busy || !status}
        onClick={() => void apply('release')}>释放空闲模型与准备缓存</button>
      </div>}
      {notice && !readError && <p role="status">{notice.text}</p>}
      {conflict && status && <p role="alert">另一界面已修改资源策略。当前为
        {{quiet:'最省资源',normal:'平衡',accelerated:'最快响应'}[status.policy.mode]}，
        预留 {Math.round(status.policy.reserveFraction * 100)}%。请核对后恢复当前策略，再修改。</p>}
      {status && (
        <p role="status">
          可用内存 {status.sample.kind === 'known' ? gib(status.sample.freeRamBytes) : '暂未取得有效采样'} · 模型驻留许可{" "}
          {gib(status.residentBytes)} · 准备与计算许可{" "}
          {gib(status.materialBytes + status.computeBytes)} · 等待{" "}
          {status.waiting} 项 ·{" "}
          {status.activity === "active"
            ? "正在交互"
            : status.activity === "idle"
              ? "系统空闲"
              : "交互状态未知"}{" "}
          · 后续计算 {status.computeThreads} 线程 / 通用请求名额 {status.concurrency}
          {status.reason && `。${status.reason}`}
        </p>
      )}
      {status?.work && <LocalWork work={status.work} residents={status.residents} />}
      {status?.devices?.map((device) => <p key={device.id}>{device.name} · {device.topology === 'dedicated' ? '独立显存' : device.topology === 'shared' ? 'Metal · 统一内存（计入 RAM）' : '未知拓扑'} ·
        {device.state === 'known' && device.freeBytes !== null && device.totalBytes !== null ? `空闲 ${gib(device.freeBytes)} / 总量 ${gib(device.totalBytes)}` : device.state === 'stale' ? '内存采样已过期，暂停新 GPU 准入' : '空闲内存量未知'} ·
        {device.source}{device.sampledAt != null ? ` · ${new Date(device.sampledAt).toLocaleTimeString()}` : ''}</p>)}
      {status?.preparedCache&&<p>受控预览准备缓存 {gib(status.preparedCache.bytes)} · {status.preparedCache.entries} 项 · 复用 {status.preparedCache.hits} 次。仅复用兼容输入，明确重跑仍产生新的模型执行。</p>}
      {status && !status.devices?.length && <p>未取得可用的 GPU 计量；CPU 能力继续按 RAM 预算工作。</p>}
      <p>每张 GPU 单独核对，显存不跨卡相加，共享内存不重复记账。预留属于 DAM 准入策略，不会锁定其他程序的系统资源。</p>
      {(saveError || readError) && <p role="alert">{readError || saveError}</p>}
    </section>
  );
}
