import React, { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { ToolProposal, ToolScope } from '../../../shared/contracts/external-tools.contract'
import { workspaceMediaUrl } from '../../workspace-client'
import { Group, Row, Switch } from '../ui/Group'
import { Button, Notice } from '../ui/WorkspacePrimitives'
import { useExternalTools } from './useExternalTools'
import './external-tools.css'

const RIGHTS: Array<{ id: ToolScope; label: string; detail: string }> = [
  { id: 'search', label: '查找与读取', detail: '标题、标签、描述、画面文字和文件夹名称' },
  { id: 'preview', label: '查看预览图', detail: '最长边 1024 像素，不含原件' },
  { id: 'propose', label: '提出修改建议', detail: '标签、描述和文件夹，由你确认后才保存' }
]
const label = (scope: ToolScope) => RIGHTS.find(right => right.id === scope)!.label
const day = (value: string) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

const setups: Array<{ id: string; label: string; text(address: string, key: string): string }> = [
  { id: 'claude', label: 'Claude Code', text: (address, key) => `claude mcp add --transport http dam ${address} --header "Authorization: Bearer ${key}"` },
  { id: 'codex', label: 'Codex', text: (address, key) => `[mcp_servers.dam]\nurl = "${address}"\nhttp_headers = { Authorization = "Bearer ${key}" }` },
  { id: 'json', label: '其他软件', text: (address, key) => JSON.stringify({ mcpServers: { dam: { type: 'http', url: address, headers: { Authorization: 'Bearer ' + key } } } }, null, 2) }
]

export default function ExternalToolsPanel() {
  const { available, api, tools, error, setError, accept } = useExternalTools()
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<ToolScope[]>(['search', 'preview', 'propose'])
  const [issued, setIssued] = useState<{ key: string; name: string } | null>(null)
  const [setup, setSetup] = useState('claude')
  const [copied, setCopied] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  if (!available) return <Notice>请在桌面版管理外部工具。</Notice>

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError('')
    try { await work() } catch { setError('操作没有完成，请重试。') } finally { setBusy(false) }
  }
  const create = (event: React.FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const answer = await api!.grant({ name, scopes })
      if (!answer.ok) { setError(answer.error); return }
      accept({ ok: true, value: answer.value.tools })
      setIssued({ key: answer.value.key, name: name.trim() }); setName(''); setCopied(false)
      requestAnimationFrame(() => heading.current?.focus())
    })
  }
  const chosen = setups.find(item => item.id === setup)!
  const text = issued && tools?.address ? chosen.text(tools.address, issued.key) : ''

  return <div className="external-tools">
    {error && <Notice tone="danger">{error}</Notice>}
    {tools?.error && <Notice tone="danger">{tools.error}</Notice>}
    {tools && tools.proposals.length > 0 && <section className="tool-proposals" aria-label="等你确认的建议">
      <h2>等你确认 <span>{tools.proposals.length}</span></h2>
      {tools.proposals.map(proposal => <Proposal key={proposal.id} proposal={proposal} decide={async input => accept(await api!.decide(input))} />)}
    </section>}
    <Group title="连接" footer="只接受这台电脑上的程序，并且每个工具都要有你给的密钥。关闭后立即断开。">
      <Row label="允许其他软件使用资料库" detail={tools?.address ? <span className="tool-address">{tools.address}</span> : '通过 MCP 查找素材和提出建议'}>
        <Switch label="允许其他软件使用资料库" checked={Boolean(tools?.enabled)} disabled={busy || !tools}
          onChange={next => void run(async () => { accept(await api!.enable(next)) })} /></Row>
    </Group>
    {issued && tools?.address && <section className="ui-group tool-issued" aria-label="新工具的密钥">
      <h2 ref={heading} tabIndex={-1}>把“{issued.name}”接上</h2>
      <div className="ui-group-rows"><div className="tool-setup">
        <div className="tool-tabs" role="group" aria-label="配置方式">{setups.map(item =>
          <button key={item.id} type="button" aria-pressed={setup === item.id} onClick={() => { setSetup(item.id); setCopied(false) }}>{item.label}</button>)}</div>
        <pre tabIndex={0} aria-label="连接配置">{text}</pre>
        <div className="tool-issued-actions"><small>密钥只显示这一次。丢失后请移除再新建。</small>
          <Button onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setError('复制失败，请手动选中配置。'))}>{copied ? <Check /> : <Copy />}{copied ? '已复制' : '复制'}</Button>
          <Button variant="primary" onClick={() => setIssued(null)}>完成</Button></div>
      </div></div>
    </section>}
    {tools?.enabled && !issued && <Group title="添加工具">
      <form className="tool-form" onSubmit={create}>
        <input className="ui-input" aria-label="工具名称" placeholder="给它起个名字，例如 Claude Code" maxLength={60} value={name} onChange={event => setName(event.target.value)} />
        <fieldset><legend>它可以</legend>{RIGHTS.map(right => <label key={right.id}>
          <input type="checkbox" checked={scopes.includes(right.id)} onChange={event => setScopes(list => event.target.checked ? [...list, right.id] : list.filter(id => id !== right.id))} />
          <span>{right.label}<small>{right.detail}</small></span></label>)}</fieldset>
        <Button type="submit" variant="primary" disabled={busy || !name.trim() || !scopes.length || !tools.address}>生成密钥</Button>
      </form>
    </Group>}
    {tools && tools.grants.length > 0 && <Group title="已有权限的工具">
      {tools.grants.map(grant => <Row key={grant.id} label={grant.name}
        detail={`${grant.scopes.map(label).join('、')} · ${grant.lastUsedAt ? '上次使用 ' + day(grant.lastUsedAt) : '还没有使用过'}`}>
        <Button disabled={busy} aria-label={`移除 ${grant.name}`} onClick={() => void run(async () => { accept(await api!.revoke(grant.id)) })}>移除</Button></Row>)}
    </Group>}
  </div>
}

function Proposal({ proposal, decide }: { proposal: ToolProposal; decide(input: Parameters<NonNullable<ReturnType<typeof useExternalTools>['api']>['decide']>[0]): Promise<boolean> }) {
  const { asset, changes, current } = proposal
  const [tags, setTags] = useState(changes.addTags)
  const [description, setDescription] = useState(changes.description !== null)
  const [folder, setFolder] = useState(changes.folder !== null)
  const [busy, setBusy] = useState(false)
  const settle = async (accept: boolean) => {
    setBusy(true)
    try { await decide({ id: proposal.id, accept, addTags: tags, description, folder, seenDescription: current.description }) } finally { setBusy(false) }
  }
  return <article className="tool-proposal" aria-label={`${proposal.tool} 对 ${asset.title} 的建议`}>
    <img src={workspaceMediaUrl(asset.preview)} alt="" />
    <div>
      <header><strong>{asset.title}</strong><small>{proposal.tool} · {day(proposal.createdAt)}</small></header>
      <p className="tool-reason">{proposal.reason}</p>
      {changes.addTags.length > 0 && <div className="tool-tags" role="group" aria-label="要添加的标签">{changes.addTags.map(tag =>
        <button key={tag} type="button" aria-pressed={tags.includes(tag)} onClick={() => setTags(list => list.includes(tag) ? list.filter(item => item !== tag) : [...list, tag])}>
          {tags.includes(tag) && <Check aria-hidden />}{tag}</button>)}</div>}
      {changes.folder && <label><input type="checkbox" checked={folder} onChange={event => setFolder(event.target.checked)} />加入文件夹“{changes.folder.name}”</label>}
      {changes.description !== null && <><label><input type="checkbox" checked={description} onChange={event => setDescription(event.target.checked)} />{current.description ? '替换描述' : '添加描述'}</label>
        <div className="tool-compare">{current.description && <del>{current.description}</del>}<ins>{changes.description}</ins></div></>}
      <footer><Button disabled={busy} onClick={() => void settle(false)}>不采用</Button>
        <Button variant="primary" disabled={busy || !tags.length && !description && !folder} onClick={() => void settle(true)}>采用</Button></footer>
    </div>
  </article>
}
