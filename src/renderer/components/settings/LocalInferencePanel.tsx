import React, { useEffect, useRef, useState } from 'react'
import { requireWorkspaceClient } from '../../workspace-client'
import { localInferenceError, type LocalInferenceStatus } from '../../../shared/contracts/local-inference.contract'
import type { InferenceHostStatus } from '../../../shared/contracts/inference-host.contract'
import { Button, Notice, StatusBadge } from '../ui/WorkspacePrimitives'
import { Group, Row } from '../ui/Group'
import { hostModelStates, hostRoleNames } from './InferenceHostPanel'
import './local-inference.css'

const assistantGuide = 'https://github.com/zhr0210/design-asset-manager/blob/main/host-inference/README.md'
const size = (bytes: number) => bytes < 1e9 ? Math.round(bytes / 1e6) + ' MB' : (bytes / 1e9).toFixed(1) + ' GB'

/** A rough wait from the last half minute of downloading; nothing until there is enough to judge by. */
function useRemaining(active: boolean, done: number, total: number) {
  const seen = useRef<Array<[number, number]>>([])
  if (!active) seen.current = []
  else if (seen.current.at(-1)?.[1] !== done) seen.current = [...seen.current.filter(([at]) => Date.now() - at < 30000), [Date.now(), done]]
  const [first, last] = [seen.current[0], seen.current.at(-1)]
  if (!first || !last || last[0] - first[0] < 8000 || last[1] <= first[1]) return ''
  const minutes = Math.ceil((total - done) / ((last[1] - first[1]) / (last[0] - first[0])) / 60000)
  return minutes > 90 ? `，大约还要 ${Math.round(minutes / 60)} 小时` : `，大约还要 ${minutes} 分钟`
}

export function useLocalInference() {
  const [status, setStatus] = useState<LocalInferenceStatus | null>(null)
  useEffect(() => {
    const api = requireWorkspaceClient().localInference
    let live = true
    const read = () => { void api.read().then(next => { if (live) setStatus(next) }, () => {}) }
    read()
    const stop = api.onChanged(read)
    const timer = setInterval(read, 5000)
    return () => { live = false; stop(); clearInterval(timer) }
  }, [])
  return [status, setStatus] as const
}

export default function LocalInferencePanel({ status, setStatus, host }: { status: LocalInferenceStatus; setStatus(next: LocalInferenceStatus): void; host: InferenceHostStatus | null }) {
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState(false)
  const api = requireWorkspaceClient().localInference
  const act = async (work: () => Promise<LocalInferenceStatus>) => {
    setBusy(true); setError(false)
    try { setStatus(await work()); setLeaving(false) } catch { setError(true) } finally { setBusy(false) }
  }
  const remaining = useRemaining(status.state === 'installing' && status.phase === 'downloading', status.doneBytes, status.totalBytes)
  if (!status.supported) return <Group title="在这台电脑上运行 AI"><Row label="这台电脑暂时不支持一键安装" detail="目前需要 Apple 芯片的 Mac。可以连接另一台电脑，或使用云端服务。" /></Group>
  const { state, inUse, connected, phase, doneBytes, totalBytes } = status
  const online = host?.state === 'online', starting = phase === 'checking' || !host || host.state === 'checking'
  const working = state === 'installing', partial = doneBytes > 0 && doneBytes < totalBytes
  const button = state === 'ready' ? '改用这台电脑' : state === 'paused' || partial ? '继续安装' : state === 'failed' ? '重试' : '一键安装'
  return <Group title="在这台电脑上运行 AI" footer={<>图片不会离开这台电脑。助手需要更大的模型（约 35 GB，建议 32 GB 以上内存），<a href={assistantGuide} target="_blank" rel="noreferrer">查看安装方法</a>。</>}>
    <Row label="看图整理和按意思搜索" detail={inUse ? '已安装，占用 ' + size(totalBytes) : state === 'ready' ? `已安装，占用 ${size(totalBytes)}，目前没有使用` : '自动写标签和描述、识别文字、用一句话找图。下载约 ' + size(totalBytes) + '。'}>
      {inUse && <StatusBadge tone={online ? 'positive' : starting ? 'neutral' : 'warning'}>{online ? '可以使用' : starting ? '正在启动' : '没有响应'}</StatusBadge>}
      {inUse && !online && !starting && <Button disabled={busy} onClick={() => void act(api.install)}>重新连接</Button>}
      {!inUse && !working && <Button variant="primary" disabled={busy} onClick={() => void act(api.install)}>{button}</Button>}
      {working && phase !== 'checking' && <Button disabled={busy} onClick={() => void act(api.pause)}>暂停</Button>}
    </Row>
    {(working || partial) && <div className="local-progress">
      <progress aria-label="安装进度" {...(phase === 'checking' ? {} : { value: doneBytes, max: totalBytes })} />
      <span className="sr-only" role="status">{phase === 'checking' ? '下载完成，正在试运行' : working ? '正在下载' : '下载已停止'}</span>
      <span aria-hidden="true">{phase === 'checking' ? '下载完成，正在试运行…' : `${working ? '正在下载' : '已下载'} ${size(doneBytes)} / ${size(totalBytes)}${remaining}`}</span>
    </div>}
    {inUse && (['analysis', 'embeddings'] as const).map(role => {
      const { name, work, Icon } = hostRoleNames[role], model = host?.models.find(item => item.role === role)
      return <Row key={role} icon={<Icon />} label={name} detail={work}><span className="ui-meta" role="status">{model?.state && online ? hostModelStates[model.state] : '未就绪'}</span></Row>
    })}
    {state !== 'absent' && !working && (leaving
      ? <div className="ui-group-form" role="region" aria-label="确认移除">
        <p>会删除下载的模型。{connected ? '自动整理和按意思搜索会停止，' : ''}已经得到的标签、描述和索引都会保留。</p>
        <div className="ui-actions">
          <Button variant="danger" disabled={busy} onClick={() => void act(api.remove)}>移除模型</Button>
          <Button onClick={() => setLeaving(false)}>取消</Button>
        </div>
      </div>
      : <div className="ui-group-actions"><Button variant="ghost" disabled={busy} onClick={() => setLeaving(true)}>移除…</Button></div>)}
    {state === 'failed' && <Notice tone="danger">{localInferenceError(status.error)}</Notice>}
    {error && <Notice tone="danger">操作没有完成，请重试。</Notice>}
  </Group>
}
