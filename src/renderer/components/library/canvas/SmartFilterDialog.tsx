import React, { useEffect, useRef, useState } from 'react'
import {
  validateSmartCriteria, validateSmartDraft, type SmartCatalog, type SmartCriteria,
  type SmartFilter, type SmartFilterCommand, type SmartFilterDraft, type SmartFilterRead
} from '../../../../shared/contracts/smart-filter.contract'
import { requireWorkspaceClient } from '../../../workspace-client'
import { currentWorkspaceDraft, holdWorkspaceDraft, removeWorkspaceDraft, flushWorkspaceDrafts, suspendRecoveredWorkspaceDraft } from '../../../workspace-drafts'
import { fieldNames, mediaName, modeNames, sortNames } from './smart-filter-view'
import './smart-filter.css'

type Props = {
  scope: SmartFilterRead
  current: () => SmartCriteria
  folder: (id: string) => string | undefined
  open: (item: SmartFilter) => void
  changed: (id: string) => void
  close: () => void
}

function Summary({ c, folder }: { c: SmartCriteria; folder?: string }) {
  const ai = c.aiFolderId
  const scope = c.folderId ? folder || '原文件夹不可用'
    : ai === 'ai:pending' ? 'AI 待确认' : ai === 'ai:analyzed' ? 'AI 已分析'
    : ai ? 'AI 文件夹 · ' + ai.slice(7) : '全库'
  const restrictions = [
    c.mediaType && mediaName(c.mediaType), c.untagged && '未标签', c.unclassified && '未分类',
    c.sourceSiteId && '来源 ' + c.sourceSiteId,
    ...c.tagQueries?.map(q => q === 'special:untagged' ? '未标签' : q === 'special:ai_pending' ? 'AI 待确认' : q.slice(4)) ?? [],
    c.color && c.color.hex + ' · 色差 ≤ ' + c.color.tolerance + ' · 占比 ≥ ' + c.color.minimumPercentage + '%'
  ].filter(Boolean)
  return <dl className="smart-summary">
    <dt>范围</dt><dd>{scope}</dd>
    <dt>筛选</dt><dd>{restrictions.join('、') || '不限'}</dd>
    <dt>字段</dt><dd>{c.fields?.map(f => fieldNames[f]).join('、') || '全部可检索字段'}</dd>
    <dt>标签</dt><dd>{c.tagScope === 'confirmed-only' ? '仅已确认' : '包含待确认的 AI 建议'}</dd>
    <dt>查找方式</dt><dd>{modeNames[c.mode]}</dd>
    <dt>排序</dt><dd>{sortNames[c.sort]}</dd>
    {c.imageAssetId && <><dt>库内例图</dt><dd>{c.imageAssetId} · {c.imageRevision}</dd></>}
    {c.spaceId && <><dt>图文空间</dt><dd>{c.spaceId}</dd></>}
  </dl>
}

function toCommand(draft: SmartFilterDraft): SmartFilterCommand {
  const target = { id: draft.id!, expectedRevision: draft.expectedRevision! }
  if (draft.kind === 'delete') return { kind: 'delete', ...target }
  const criteria = validateSmartCriteria({ ...draft.criteria, query: draft.query })
  const value = { name: draft.name.trim(), criteria }
  return draft.kind === 'create' ? { kind: 'create', ...value } : { kind: 'save', ...target, ...value }
}

function confirmed(draft:SmartFilterDraft, catalog:SmartCatalog) {
  const r = catalog.receipt
  return r && r.requestId === draft.requestId && r.kind === draft.kind
    && (draft.kind === 'create' ? r.revision === 1 : r.id === draft.id && r.revision === draft.expectedRevision! + 1)
    ? r : undefined
}

export function SmartFilterDialog({ scope, current, folder, open, close, changed }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const busy = useRef(false)
  const mounted = useRef(0)
  const draftScope = { ...scope, kind: 'smart-filter' as const, entityId: 'smart-filter:editor' }
  const [draft, setDraft] = useState<SmartFilterDraft | null>(() => {
    const saved = currentWorkspaceDraft(draftScope)
    return saved ? validateSmartDraft(saved.value) : null
  })
  const [catalog, setCatalog] = useState<SmartCatalog>()
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [upgrade, setUpgrade] = useState(false)
  const [notice, setNotice] = useState('')
  const latest = catalog?.filters.find(item => item.id === draft?.id)
  const conflict = Boolean(catalog && draft?.id && latest?.revision !== draft.expectedRevision)
  const [missingReceipt, setMissingReceipt] = useState(false)
  const waiting = Boolean(draft?.requestId)
  const needsUpgrade = Boolean(catalog && catalog.schemaVersion < 17)

  const edit = (next: SmartFilterDraft) => {
    setDraft(next)
    holdWorkspaceDraft(draftScope, next, null)
  }
  const clear = () => {
    if (currentWorkspaceDraft(draftScope)) removeWorkspaceDraft(draftScope)
    setDraft(null)
    setMissingReceipt(false)
    setError('')
    setUpgrade(false)
  }
  const accept = (result: SmartCatalog, proposal: SmartFilterDraft) => {
    const receipt = confirmed(proposal, result)
    if (!receipt) return false
    setCatalog(result)
    const now = result.filters.find(item => item.id === receipt.id)
    if (now?.revision === receipt.revision && proposal.kind !== 'delete') {
      const expected = toCommand(proposal)
      if (expected.kind !== 'delete' && (now.name !== expected.name || !now.criteria ||
        JSON.stringify(validateSmartCriteria(now.criteria)) !== JSON.stringify(expected.criteria))) {
        const { requestId: _request, retryOf: _retry, ...unsaved } = proposal
        edit(unsaved)
        setMissingReceipt(false)
        setError('原请求已保存其他内容。本次修改仍保留，请核对后再保存。')
        return true
      }
    }
    clear()
    changed(receipt.id)
    setNotice(proposal.kind === 'delete' ? '已删除筛选，素材和工作集保持不变。'
      : now?.revision === receipt.revision ? '已保存「' + now.name + '」'
      : '此请求已保存。之后内容又有变化，请核对当前列表。')
    return true
  }

  const read = async (proposal?: SmartFilterDraft, message = '') => {
    const run = mounted.current
    setWorking(true)
    setError('')
    setMissingReceipt(false)
    try {
      const response = await requireWorkspaceClient().library.smartFilters({
        ...scope, ...(proposal?.requestId && { requestId: proposal.requestId })
      })
      if (mounted.current !== run) return
      if (!response?.success) {
        setError(response?.error || '智能筛选读取失败，请重试。')
        return
      }
      setCatalog(response.value)
      if (proposal?.requestId) {
        if (!accept(response.value, proposal)) {
          setMissingReceipt(!response.value.receipt)
          setError('暂未查到匹配的保存回执。输入仍保留，请核对当前列表。')
        }
      } else setError(message)
    } catch {
      if (mounted.current === run) setError('暂时无法核对智能筛选，请检查连接后重试。')
    } finally {
      if (mounted.current === run) setWorking(false)
    }
  }

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement
    const surface = dialog.current!
    mounted.current++
    surface.showModal()
    void read()
    return () => {
      mounted.current++
      surface.close()
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])

  const start = (kind: SmartFilterDraft['kind'], item?: SmartFilter) => {
    setError('')
    setNotice('')
    try {
      const criteria = item ? item.criteria : current()
      if (!criteria && kind !== 'delete') return
      setDraft({ kind, name: item?.name ?? '', criteria, query: criteria?.query ?? '',
        ...(kind !== 'create' && item ? { id: item.id, expectedRevision: item.revision } : {}) })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '请核对当前检索条件。')
    }
  }

  const useCurrent = () => {
    if (!draft) return
    try {
      const criteria = current()
      edit({ ...draft, criteria, query: criteria.query })
      setError('')
      setNotice('已替换为画布上的条件，保存前请核对范围。')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法使用当前条件。')
    }
  }

  const submit = async () => {
    if (!catalog || !draft || busy.current || waiting || conflict || needsUpgrade && !upgrade) return
    let command: SmartFilterCommand
    try { command = toCommand(draft) }
    catch { setError('请检查查询和筛选条件。语义和混合查询需要输入文字。'); return }
    const run = mounted.current
    const requestId = crypto.randomUUID()
    const proposal = { ...draft, requestId }
    busy.current = true
    setWorking(true)
    setError('')
    setNotice('')
    setMissingReceipt(false)
    edit(proposal)
    try {
      try {
        await flushWorkspaceDrafts()
      } catch {
        if (mounted.current === run) {
          edit(draft)
          setError('草稿暂存失败，尚未发送保存请求。请检查连接后重试。')
        }
        return
      }
      if (mounted.current !== run) return
      const result = await requireWorkspaceClient().library.saveSmartFilter({
        ...scope, sessionToken: catalog.sessionToken, allowUpgrade: needsUpgrade && upgrade, requestId, command,
        ...(draft.retryOf && { retryOf: draft.retryOf })
      })
      if (mounted.current !== run) return
      if (result?.success === false) {
        if (!['smart-filter-conflict', 'smart-filter-paused', 'smart-filter-upgrade-required', 'library-upgrade-space-required',
          'library-upgrade-backup-unavailable', 'library-generation-conflict', 'library-identity-conflict'].includes(result.code)) {
          setError('保存回执尚未确认，请先核对原请求。')
          return
        }
        const { requestId: _request, retryOf: _retry, ...original } = proposal
        edit(original)
        await read(undefined, result.error || '未能保存，修改仍然保留。')
      } else if (!result?.value || !accept(result.value, proposal)) {
        setError('保存回执尚未确认，请先核对。')
      }
    } catch {
      if (mounted.current === run) setError('连接中断，无法确认是否已保存。请先核对原请求。')
    } finally {
      busy.current = false
      if (mounted.current === run) setWorking(false)
    }
  }

  const leave = async () => {
    if (busy.current || working) return
    busy.current = true
    const run = mounted.current
    setWorking(true)
    try {
      await flushWorkspaceDrafts()
      if (run !== mounted.current) return
      suspendRecoveredWorkspaceDraft(draftScope)
      close()
    } catch {
      if (run === mounted.current) setError('草稿暂存失败。请检查连接，当前输入仍保留。')
    } finally {
      busy.current = false
      if (run === mounted.current) setWorking(false)
    }
  }
  return <dialog ref={dialog} className="organization-modal smart-dialog" aria-label="智能筛选"
    onCancel={e => { e.preventDefault(); leave() }}>
    <header><h2>智能筛选</h2><button type="button" aria-label="关闭智能筛选" disabled={working} onClick={leave}>关闭</button></header>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {!catalog && (working ? <p role="status">正在读取筛选…</p> : <button onClick={() => void read()}>重新读取</button>)}
    {catalog && !draft && <>
      <section className="smart-create">
        <p>保存查找条件。每次打开都会重新匹配库中的素材。</p>
        <button onClick={() => start('create')}>保存当前搜索</button>
      </section>
      <ul className="smart-list">{catalog.filters.map(item =>
        <li key={item.id}>
          <div>
            <button className="smart-title" aria-label={'打开筛选 ' + item.name} disabled={!!item.problem || !item.criteria}
              onClick={() => open(item)}>{item.name}</button>
            {item.criteria && <small>{item.criteria.query || '无关键词'} · {item.folderName || (item.criteria.aiFolderId ? 'AI 文件夹' : '全库')} · {modeNames[item.criteria.mode]}</small>}
            {item.problem && <p>{item.problem}</p>}
          </div>
          <div className="smart-tools">
            {item.criteria && <>
              <button aria-label={'编辑筛选 ' + item.name} onClick={() => start('save', item)}>{item.problem ? '修复' : '编辑'}</button>
              <button aria-label={'复制筛选 ' + item.name} onClick={() => start('create', item)}>复制</button>
            </>}
            <button aria-label={'删除筛选 ' + item.name} onClick={() => start('delete', item)}>删除</button>
          </div>
        </li>)}</ul>
    </>}
    {catalog && draft && <form onSubmit={e => { e.preventDefault(); void submit() }}>
      {draft.kind === 'delete' ? <p>删除「{draft.name}」的筛选条件？素材、文件夹和工作集都会保留。</p> :
        <fieldset disabled={waiting || working}>
          <label>筛选名称<input autoFocus value={draft.name} maxLength={80} required
            onChange={e => edit({ ...draft, name: e.target.value })}/></label>
          <label>保存的查询<input value={draft.query} maxLength={1024}
            onChange={e => edit({ ...draft, query: e.target.value })}/></label>
          {draft.criteria && <Summary c={draft.criteria} folder={draft.criteria.folderId ? folder(draft.criteria.folderId) ?? latest?.folderName : undefined}/>}
          {latest?.problem && <p>{latest.problem}</p>}
          {draft.kind === 'save' && <button type="button" onClick={useCurrent}>用当前搜索替换条件</button>}
        </fieldset>}
      {needsUpgrade && !waiting && <label className="organization-upgrade">
        <input type="checkbox" disabled={working} checked={upgrade} onChange={e => setUpgrade(e.target.checked)}/>
        <span>同意先备份再升级到 v17，旧版应用将无法打开此库。
          {catalog.schemaVersion < 16 && '升级还会清理工作集的历史备注和用色。素材备注、独立色板和原件保留。'}</span></label>}
      {waiting ? <>
        <p>保存结果待核对，已保留输入。</p>
        {missingReceipt && <section className="smart-conflict">
          <p>以下是当前已保存的筛选。若尚未收到回执，原请求仍可能完成。放弃只会移除本地草稿。</p>
          <ul>{catalog.filters.map(item => <li key={item.id}>{item.name} · 版本 {item.revision} · {item.criteria?.query || '无关键词'}</li>)}</ul>
          {!catalog.filters.length && <p>尚无已保存的筛选。</p>}
        </section>}
        <footer>
          {missingReceipt && <>
            <button type="button" disabled={working} onClick={clear}>放弃本次修改</button>
            <button type="button" disabled={working} onClick={() => {
              const { requestId, ...editable } = draft
              edit({ ...editable, retryOf: draft.retryOf ?? requestId })
              setMissingReceipt(false)
              setError('')
              setNotice('已返回编辑。再次保存会核对原请求，避免重复创建。')
            }}>返回编辑</button>
          </>}
          <button type="button" disabled={working} onClick={() => void read(draft)}>核对保存结果</button>
        </footer>
      </> : <>
        {conflict && <section className="smart-conflict">
          <p>原筛选已变化，当前修改仍保留。</p>
          {latest ? <><p>库中版本 {latest.revision} · {latest.name} · {latest.criteria?.query || '无关键词'}</p>
            {latest.criteria && <Summary c={latest.criteria} folder={latest.folderName}/>}</> : <p>原筛选已删除。</p>}
        </section>}
        <footer>
          <button type="button" disabled={working} onClick={clear}>{currentWorkspaceDraft(draftScope) ? '放弃本次修改' : '取消'}</button>
          {draft.kind === 'save' && <button type="button" disabled={working} onClick={() => {
            edit({ kind: 'create', name: draft.name, query: draft.query, criteria: draft.criteria })
            setError('')
          }}>另存为新筛选</button>}
          <button type="submit" className={draft.kind === 'delete' ? 'danger' : ''}
            disabled={working || conflict || !draft.name.trim() || needsUpgrade && !upgrade}>
            {draft.kind === 'delete' ? '确认删除筛选' : '保存智能筛选'}
          </button>
        </footer>
      </>}
    </form>}
  </dialog>
}
