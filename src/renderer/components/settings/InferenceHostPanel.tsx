import React, { useEffect, useState } from 'react'
import { MessagesSquare, ScanSearch, Tags } from 'lucide-react'
import { requireWorkspaceClient } from '../../workspace-client'
import { useTransientWorkspaceEdit } from '../../workspace-edit-guards'
import { hostErrorMessage, type HostModelState, type HostRole, type InferenceHostStatus } from '../../../shared/contracts/inference-host.contract'
import { Button, Notice, StatusBadge } from '../ui/WorkspacePrimitives'
import { Group, Row } from '../ui/Group'

export const hostRoleNames: Record<HostRole, { name: string; work: string; Icon: typeof Tags }> = {
  analysis: { name: '看图整理', work: 'MiniCPM-V', Icon: Tags },
  embeddings: { name: '按意思搜索', work: 'EmbeddingGemma 2', Icon: ScanSearch },
  assistant: { name: '助手', work: 'Qwen4-35B-A3B', Icon: MessagesSquare },
}
export const hostModelStates: Record<HostModelState, string> = { idle: '可用，待命中', loading: '正在加载', ready: '已就绪', stopping: '正在释放', failed: '启动失败' }
const states: Record<InferenceHostStatus['state'], { text: string; tone: 'positive' | 'warning' | 'danger' | 'neutral' }> = {
  unconfigured: { text: '未连接', tone: 'neutral' }, checking: { text: '正在检查', tone: 'neutral' }, online: { text: '在线', tone: 'positive' },
  offline: { text: '离线', tone: 'warning' }, rejected: { text: '密钥被拒绝', tone: 'danger' }, changed: { text: '模型已更换', tone: 'warning' },
}

export function useInferenceHost() {
  const [status, setStatus] = useState<InferenceHostStatus | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const api = requireWorkspaceClient().inferenceHost
    let live = true
    const read = () => { void api.read().then(next => { if (live) { setStatus(next); setFailed(false) } }, () => { if (live) setFailed(true) }) }
    read()
    const stop = api.onChanged(read)
    const timer = setInterval(read, 5000)
    return () => { live = false; stop(); clearInterval(timer) }
  }, [])
  return [status, setStatus, failed] as const
}

/** `local` means the current connection is this computer's own models, so this panel only offers to connect another computer. */
export default function InferenceHostPanel({ status: current, setStatus, failed, local }: { local?: boolean; failed?: boolean; status: InferenceHostStatus | null; setStatus(next: InferenceHostStatus): void }) {
  const status = current && local ? { ...current, configured: false, address: null, state: 'unconfigured' as const, models: [] } : current
  const [editing, setEditing] = useState(false)
  const [address, setAddress] = useState('')
  const [key, setKey] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useTransientWorkspaceEdit(Boolean(key || busy || address && address !== status?.address))
  const api = requireWorkspaceClient().inferenceHost
  const act = async (label: string, work: () => Promise<void>) => {
    setBusy(label); setError('')
    try { await work() } catch (cause) { setError(hostErrorMessage(cause)) } finally { setBusy('') }
  }
  const close = () => { setEditing(false); setAddress(''); setKey(''); setError('') }
  if (!status) return <Group title="推理主机"><Row label={failed ? '暂时读不到连接状态，正在重试…' : '正在读取连接…'} /></Group>

  const state = failed ? states.offline : states[status.state]
  const form = !status.configured || editing
  return <Group title="在另一台电脑上运行 AI" aria-label="推理主机" footer="连接后会自动为搜索处理图片预览。原件留在资料库中。">
    {status.configured && <Row label={status.address} detail={status.checkedAt ? '上次检查 ' + new Date(status.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : undefined}>
      <StatusBadge tone={state.tone}>{state.text}</StatusBadge>
    </Row>}
    {form && <form className="ui-group-form" onSubmit={event => {
      event.preventDefault()
      if (busy) return
      void act('check', async () => {
        const review = await api.review({ address, key })
        setStatus(await api.confirm(review.receipt))
        close()
      })
    }}>
      <label className="ui-field"><span>主机地址</span>
        <input className="ui-input" disabled={Boolean(busy)} name="host-address" autoComplete="off" spellCheck={false} placeholder="192.168.64.1:18080" required value={address} onChange={event => setAddress(event.target.value)} /></label>
      <label className="ui-field"><span>访问密钥</span>
        <input className="ui-input" disabled={Boolean(busy)} name="host-key" type="password" autoComplete="off" required value={key} onChange={event => setKey(event.target.value)} /></label>
      <div className="ui-actions">
        <Button type="submit" variant="primary" disabled={Boolean(busy) || !address.trim() || !key.trim()}>{busy === 'check' ? '正在连接…' : '连接'}</Button>
        {editing && <Button disabled={Boolean(busy)} onClick={close}>取消</Button>}
      </div>
    </form>}
    {(Object.keys(hostRoleNames) as HostRole[]).map(role => {
      const { name, work, Icon } = hostRoleNames[role]
      const model = status.models.find(item => item.role === role)
      const available = !failed && model?.matches && model.state && status.state === 'online'
      return <Row key={role} icon={<Icon />} label={name} detail={work}>
        <span className="ui-meta" role="status">{available && model.state ? hostModelStates[model.state] : '未就绪'}</span>
      </Row>
    })}
    {status.configured && !form && (leaving
      ? <div className="ui-group-form" role="region" aria-label="确认断开">
        <p>断开后会删除保存的密钥，自动整理和按意思搜索会停止。已经得到的标签、描述和索引都会保留。</p>
        <div className="ui-actions">
          <Button variant="danger" disabled={Boolean(busy)} onClick={() => void act('leave', async () => { setStatus(await api.disconnect()); setLeaving(false) })}>断开主机</Button>
          <Button onClick={() => setLeaving(false)}>取消</Button>
        </div>
      </div>
      : <div className="ui-group-actions">
        <Button disabled={Boolean(busy)} onClick={() => void act('refresh', async () => setStatus(await api.refresh()))}>{busy === 'refresh' ? '正在检查…' : '重新检查'}</Button>
        <Button onClick={() => { setAddress(status.address ?? ''); setEditing(true) }}>{['changed', 'rejected'].includes(status.state) ? '重新连接…' : '更换主机或密钥…'}</Button>
        <Button variant="ghost" onClick={() => setLeaving(true)}>断开…</Button>
      </div>)}
    {!error && status.state === 'changed' && <Notice>主机上的模型有变化，请重新连接。</Notice>}
    {!error && status.state === 'offline' && <Notice>暂时连不上主机，会自动重试。请确认推理服务已启动；在 Mac 上还要在“系统设置 → 隐私与安全性 → 本地网络”里允许 DAM。</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
  </Group>
}
