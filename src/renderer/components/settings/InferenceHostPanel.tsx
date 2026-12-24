import React, { useEffect, useRef, useState } from 'react'
import { MessagesSquare, ScanSearch, Tags } from 'lucide-react'
import { requireWorkspaceClient } from '../../workspace-client'
import { useTransientWorkspaceEdit } from '../../workspace-edit-guards'
import { hostErrorMessage, type HostModelState, type HostRole, type InferenceHostReview, type InferenceHostStatus } from '../../../shared/contracts/inference-host.contract'
import { Button, Notice, StatusBadge } from '../ui/WorkspacePrimitives'
import { Group, Row } from '../ui/Group'

const roles: Record<HostRole, { name: string; work: string; Icon: typeof Tags }> = {
  analysis: { name: '看图整理', work: '标签、描述和画面文字', Icon: Tags },
  embeddings: { name: '按意思搜索', work: '用一句话或一张图找素材', Icon: ScanSearch },
  assistant: { name: '助手', work: '提问、比较和找灵感', Icon: MessagesSquare },
}
const modelStates: Record<HostModelState, string> = { idle: '待命', loading: '正在加载', ready: '已就绪', stopping: '正在释放', failed: '启动失败' }
const states: Record<InferenceHostStatus['state'], { text: string; tone: 'positive' | 'warning' | 'danger' | 'neutral' }> = {
  unconfigured: { text: '未连接', tone: 'neutral' }, checking: { text: '正在检查', tone: 'neutral' }, online: { text: '在线', tone: 'positive' },
  offline: { text: '离线', tone: 'warning' }, rejected: { text: '密钥被拒绝', tone: 'danger' }, changed: { text: '模型已更换', tone: 'warning' },
}

export function useInferenceHost() {
  const [status, setStatus] = useState<InferenceHostStatus | null>(null)
  useEffect(() => {
    const api = requireWorkspaceClient().inferenceHost
    let live = true
    const read = () => { void api.read().then(next => { if (live) setStatus(next) }, () => {}) }
    read()
    const stop = api.onChanged(read)
    const timer = setInterval(read, 5000)
    return () => { live = false; stop(); clearInterval(timer) }
  }, [])
  return [status, setStatus] as const
}

export default function InferenceHostPanel({ status, setStatus }: { status: InferenceHostStatus | null; setStatus(next: InferenceHostStatus): void }) {
  const [editing, setEditing] = useState(false)
  const [address, setAddress] = useState('')
  const [key, setKey] = useState('')
  const [review, setReview] = useState<InferenceHostReview | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const confirmButton = useRef<HTMLButtonElement>(null)
  useTransientWorkspaceEdit(Boolean(key || review || busy))
  useEffect(() => { if (review) confirmButton.current?.focus() }, [review])
  const api = requireWorkspaceClient().inferenceHost
  const act = async (label: string, work: () => Promise<void>) => {
    setBusy(label); setError('')
    try { await work() } catch (cause) { setError(hostErrorMessage(cause)) } finally { setBusy('') }
  }
  const close = () => { setEditing(false); setReview(null); setKey(''); setError('') }
  if (!status) return <Group title="推理主机"><Row label="正在读取连接…" /></Group>

  const state = states[status.state]
  const form = !status.configured || editing
  return <Group title="推理主机" aria-label="推理主机" footer={form
    ? '在另一台自己的电脑上运行模型，这台设备只负责界面和素材。启动方法见项目里的 host-inference 说明。'
    : '只会发送图片预览和文字。原始文件留在这台设备上；只有你框选补读文字时，才会发送那一块画面。'}>
    {status.configured && <Row label={status.address} detail={status.checkedAt ? '上次检查 ' + new Date(status.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : undefined}>
      <StatusBadge tone={state.tone}>{state.text}</StatusBadge>
    </Row>}
    {status.models.map(model => {
      const { name, work, Icon } = roles[model.role]
      return <Row key={model.role} icon={<Icon />} label={name} detail={<>{work}<br />{model.name}</>}>
        <span className="ui-meta" role="status">{!model.matches ? '需要重新确认' : model.state && status.state === 'online' ? modelStates[model.state] : '不可用'}</span>
      </Row>
    })}
    {form && !review && <form className="ui-group-form" onSubmit={event => {
      event.preventDefault()
      void act('check', async () => setReview(await api.review({ address, key })))
    }}>
      <label className="ui-field"><span>主机地址</span>
        <input className="ui-input" name="host-address" autoComplete="off" spellCheck={false} placeholder="192.168.64.1:18080" required value={address} onChange={event => setAddress(event.target.value)} /></label>
      <label className="ui-field"><span>访问密钥</span>
        <input className="ui-input" name="host-key" type="password" autoComplete="off" required value={key} onChange={event => setKey(event.target.value)} /></label>
      <div className="ui-actions">
        <Button type="submit" variant="primary" disabled={Boolean(busy) || !address.trim() || !key.trim()}>{busy === 'check' ? '正在检查…' : '检查连接'}</Button>
        {editing && <Button onClick={close}>取消</Button>}
      </div>
    </form>}
    {review && <div className="ui-group-form" role="region" aria-label="确认推理主机">
      <p>{review.address} 提供 {review.models.map(model => roles[model.role].name).join('、')}。</p>
      <p>{review.notice}</p>
      <div className="ui-actions">
        <button ref={confirmButton} type="button" className="ui-button ui-button-primary" disabled={Boolean(busy)} onClick={() => void act('confirm', async () => {
          setStatus(await api.confirm(review.receipt)); close()
        })}>{busy === 'confirm' ? '正在连接…' : '使用这台主机'}</button>
        <Button disabled={Boolean(busy)} onClick={() => setReview(null)}>返回修改</Button>
      </div>
    </div>}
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
    {!error && status.state === 'offline' && <Notice>暂时连不上主机，会自动重试。请确认推理服务已启动；在 Mac 上还要在“系统设置 → 隐私与安全性 → 本地网络”里允许 DAM。</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
  </Group>
}
