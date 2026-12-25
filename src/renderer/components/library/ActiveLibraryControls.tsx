import React, { useEffect, useRef, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { FolderOpen, LibraryBig, X } from 'lucide-react'
import { getWorkspaceClient } from '../../workspace-client'
import { IntakeRecoveryPanel } from './IntakeRecoveryPanel'
import { Button, EmptyState, Notice } from '../ui/WorkspacePrimitives'
import { LIBRARY_UPGRADE_NEEDED } from '../../../shared/contracts/library-format.contract'
import type {
  ActiveLibraryCaptureBatchSnapshot, ActiveLibraryCapturePrepareResponse,
  ActiveLibraryHostProjection, CreateLibraryPlanProjection, LibraryArchiveReceipt
} from '../../../shared/contracts/active-library.contract'

type Skipped = { name: string; reason: string }
type Feedback = { message: string; skipped?: Skipped[]; error?: boolean; scope?: string }
type Action = 'create' | 'open' | 'close' | 'reopen' | 'backup' | 'restore' | 'add'

export function useLibraryControls(projection: ActiveLibraryHostProjection, refresh: () => Promise<void>) {
  const api = getWorkspaceClient()?.library
  const [busy, setBusy] = useState<Action | null>(null)
  const [feedback, setFeedback] = useState<Feedback>()
  const [dragging, setDragging] = useState(false)
  const [attempts, setAttempts] = useState(0)
  const ready = projection.state === 'ready'
  const scope = JSON.stringify([projection.identity, projection.generation])
  const current = useRef(scope)
  current.current = scope
  const running = useRef(false)
  const dragScope = useRef<string>()
  const visible = feedback?.scope && feedback.scope !== scope ? undefined : feedback
  useEffect(() => {
    if (!feedback || busy || feedback.error || feedback.skipped?.length) return
    const timer = setTimeout(() => setFeedback(undefined), 4500)
    return () => clearTimeout(timer)
  }, [feedback, busy])

  const run = async (action: Action, operation: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(action)
    setFeedback(undefined)
    try {
      if (!api) throw Error('本地 Library 服务不可用。')
      await operation()
    } catch (error) {
      setFeedback({ message: safeMessage(error), error: true, scope: action === 'add' ? scope : undefined })
      await refresh().catch(() => {})
    } finally {
      running.current = false
      setBusy(null)
      if (action === 'add') setAttempts(value => value + 1)
    }
  }

  const manage = (action: Exclude<Action, 'add'>) => run(action, async () => {
    // The host only opens or archives a closed library. Keep the normal draft/transition checks.
    if (ready) unwrap(await api!.close(action !== 'close'))
    let opened = false
    try {
      if (action === 'create') {
        const result = unwrap<{ kind: 'cancelled' } | { kind: 'planned'; plan: CreateLibraryPlanProjection }>(await api!.createPrepare())
        if (result.kind === 'planned') {
          unwrap(await api!.createConfirm(result.plan.receipt))
          opened = true
        }
      } else if (action === 'open') {
        opened = unwrap<{ kind?: 'cancelled' }>(await api!.open()).kind !== 'cancelled'
      } else if (action === 'reopen') {
        unwrap(await api!.reopen())
      } else if (action === 'backup' || action === 'restore') {
        const result = unwrap<LibraryArchiveReceipt | {kind:'cancelled'}>(await api!.archive(action))
        if (result.kind !== 'cancelled') setFeedback({ message: action === 'backup'
          ? '已备份到 ' + result.directoryName : '已恢复到 ' + result.directoryName + '，可选择该文件夹打开。' })
      }
    } finally {
      if (ready && !opened && action !== 'close') {
        const state = unwrap<ActiveLibraryHostProjection>(await api!.inspect())
        if (state.state === 'closed' || state.state === 'recovery-required') unwrap(await api!.reopen())
      }
      await refresh()
    }
  })

  const addFiles = (files?: File[]) => run('add', async () => {
    const tell = (message: string, skipped?: Skipped[]) => setFeedback({ message, skipped, scope })
    if (!ready) return tell('请先创建或打开素材库。')
    if (files && (!files.length || files.length > 200)) return tell(files.length ? '一次最多拖入 200 个文件。' : '请从文件夹拖入图片或视频。')
    if (files) tell('正在读取文件…')
    const prepared = unwrap<ActiveLibraryCapturePrepareResponse & { skipped?: string[] }>(files
      ? await api!.dropPrepare!(files, projection.identity!, projection.generation!)
      : await api!.addPrepare())
    if (scope !== current.current) return
    const skipped = (prepared.skipped ?? []).map(name => ({ name, reason: '已在素材库中' }))
    if (prepared.kind === 'cancelled') {
      if (skipped.length) tell('没有新素材可添加', skipped)
      return
    }
    const { plan } = prepared
    for (const item of plan.items) {
      if (item.eligibility.kind === 'excluded') skipped.push({ name: item.receivedFileName, reason: excludedReason(item.eligibility.code) })
    }
    if (!plan.confirmable || !plan.summary.eligibleCount) return tell('没有可添加的文件', skipped)
    tell('正在添加 ' + plan.summary.eligibleCount + ' 个素材…')
    const eligible = plan.items.filter(item => item.eligibility.kind === 'eligible')
    const video = eligible.some(item => item.detectedFormat === 'mp4')
    if (video) {
      const library = { libraryIdentity: plan.activeLibrary.identity, generation: plan.activeLibrary.generation }
      const media = getWorkspaceClient()!.videoImport
      try {
        const status = await media.mediaStatus(library)
        if (!status.success) throw Error()
        if (status.value.schemaVersion < 15) {
          window.dispatchEvent(new Event(LIBRARY_UPGRADE_NEEDED))
          return tell('更新素材库后才能添加视频。图片可以单独添加。')
        }
      } catch { throw Error('video-enable') }
    }
    if (scope !== current.current) return
    const snapshot = unwrap<ActiveLibraryCaptureBatchSnapshot>(files
      ? await api!.dropDispatch!(plan.receipt) : await api!.addDispatch(plan.receipt))
    const added = new Set(snapshot.items.filter(item => item.state === 'promoted').map(item => item.planItemIdentity))
    for (const item of eligible) {
      if (!added.has(item.planItemIdentity)) skipped.push({ name: item.receivedFileName, reason: '未添加完成，请在资料库中继续' })
    }
    tell(added.size ? '已添加 ' + added.size + (video ? ' 个素材' : ' 张') : '没有添加成功的文件', skipped)
    await refresh()
  })

  const drop = useRef(addFiles)
  drop.current = addFiles
  useEffect(() => {
    const isFile = (event: DragEvent) => event.dataTransfer?.types.includes('Files')
    const over = (event: DragEvent) => {
      if (!isFile(event)) return
      event.preventDefault()
      event.dataTransfer!.dropEffect = api?.dropPrepare ? 'copy' : 'none'
      dragScope.current ??= current.current
      setDragging(Boolean(api?.dropPrepare))
    }
    const leave = (event: DragEvent) => { if (!event.relatedTarget) { dragScope.current = undefined; setDragging(false) } }
    const receive = (event: DragEvent) => {
      setDragging(false)
      if (!isFile(event)) return
      event.preventDefault()
      const changed = dragScope.current && dragScope.current !== current.current
      dragScope.current = undefined
      if (changed) return setFeedback({ message: '素材库已变化，请重新拖入。' })
      if (api?.dropPrepare) void drop.current(Array.from(event.dataTransfer!.files))
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', receive)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', receive)
    }
  }, [api])

  const disabled = Boolean(busy) || projection.state === 'opening' || projection.state === 'quiescing'
  const controls = <section data-testid="active-library-controls" className="library-context-bar">
    {ready ? <>
      <div className="ui-actions">
        <Button onClick={() => manage('open')} disabled={disabled}>打开其他素材库</Button>
        <Button onClick={() => manage('create')} disabled={disabled}>新建素材库</Button>
        <Button onClick={() => manage('backup')} disabled={disabled}>备份</Button>
        <Button onClick={() => manage('restore')} disabled={disabled}>从备份恢复</Button>
        <Button onClick={() => manage('close')} data-testid="library-close" disabled={disabled}>关闭素材库</Button>
      </div>
      <IntakeRecoveryPanel key={scope + attempts} onRecovered={refresh} />
    </> : <div className="ui-card p-0">
      <EmptyState icon={<LibraryBig />} title={projection.state === 'recovery-required' ? '未能打开素材库' : '打开素材库'}
        description="新建时请选择空文件夹。添加素材会保留原文件。" actions={<>
          <Button data-testid="library-create" variant="primary" disabled={disabled} onClick={() => manage('create')}>创建素材库</Button>
          <Button data-testid="library-open" disabled={disabled} onClick={() => manage('open')}><FolderOpen />打开已有素材库</Button>
          {projection.state === 'closed' && <Button data-testid="library-reopen" disabled={disabled} onClick={() => manage('reopen')}>重新打开上次素材库</Button>}
        </>} />
      <div className="ui-actions justify-center">
        {projection.state === 'closed' && <Button disabled={disabled} onClick={() => manage('backup')}>备份上次素材库</Button>}
        <Button disabled={disabled} onClick={() => manage('restore')}>从备份恢复</Button>
        <NavLink to="/legacy-library" className="hover:underline">找回旧素材</NavLink>
      </div>
    </div>}
    {busy && busy !== 'add' && <Notice>正在处理…</Notice>}
  </section>
  const notice = dragging ? <div className="library-drop" role="status"><strong>{!ready ? '请先打开素材库' : busy ? '请稍后再拖入' : '松开即可添加到素材库'}</strong></div>
    : visible && <div role={visible.error ? 'alert' : 'status'} className="gallery-notice library-feedback">
      {visible.skipped?.length ? <details><summary>{visible.message}，跳过 {visible.skipped.length} 个</summary>
        <ul>{visible.skipped.map(({name, reason}, index) => <li key={index}>{name} · {reason}</li>)}</ul>
      </details> : visible.message}
      {busy !== 'add' && <button className="icon" aria-label="关闭提示" onClick={() => setFeedback(undefined)}><X /></button>}
    </div>
  return { controls, notice, dragging, manage, disabled, addFiles: () => void addFiles() }
}
function unwrap<T>(value: unknown): T {
  if (value && typeof value === 'object' && 'error' in value) {
    const message = Reflect.get(value, 'error')
    throw new Error(typeof message === 'string' ? message : '本地 Library 操作失败。')
  }
  return value as T
}

function safeMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  const messages: Record<string, string> = {
    'video-enable': '素材库暂时无法添加视频，请检查可用空间后重试。',
    '存储空间不足，未完成复制。':'存储空间不足。请释放空间后重试，已有备份保留。',
    '副本未通过核对，请检查来源、位置与库占用状态。':'复制失败，请检查文件夹和可用空间。',
    'The Active Library is not open.': '请先打开一个素材库。',
    'The Active Library is closed.': '素材库已关闭，请重新打开。',
    'The Active Library is opening or changing.': '正在切换素材库，请稍候。',
    'The Active Library is closing.': '正在安全关闭素材库，请稍候。',
    'The Active Library requires recovery.': '这个素材库需要检查，请保留文件并重新选择。',
    'The Active Library write authority is unavailable.': '当前无法写入素材库。请确认没有其他程序正在占用它。',
    'The Active Library generation changed.': '素材库状态已变化，请重新选择后再试。',
    'The selected Library target is unavailable.': '无法使用这个位置，请选择本机可读写的文件夹。',
    'The selected Library target is not empty.': '这个文件夹不为空，请选择空文件夹。',
    'The Library creation plan is unavailable.': '创建已中断，请重新选择位置。',
    'The Library receipt is stale.': '所选位置已变化，请重新检查。',
    'The Active Library operation failed.': '操作未完成，请重试。',
    '另一界面仍有尚未保存的表单或笔记编辑，请先保存或取消编辑。': '另一界面仍有尚未保存的表单或笔记编辑，请先保存或取消编辑。',
    '草稿尚未暂存成功，暂未切库或退出。': '草稿尚未暂存成功，暂未切库或退出。请检查连接后重试。',
    '另一个界面未回应，暂未切库或退出。请回到该界面检查连接。': '另一个界面未回应，暂未切库或退出。请回到该界面检查连接。',
    '已取消，所有界面的输入继续保留。': '已取消，所有界面的输入继续保留。',
    '请先完成或取消当前切库或退出审查。': '请先完成当前操作。',
    '本地 Library 服务不可用。': '素材库服务暂时不可用，请重启应用后重试。'
  }
  return messages[message] ?? '素材库操作未完成，请重试。'
}

function excludedReason(code: string): string {
  if (code === 'video-too-large') return 'MP4 超过 96 MiB'
  if (code === 'video-decoder-unavailable') return '本机视频解码器不可用'
  if (code === 'video-resource-busy') return '资源不足，请稍后重试'
  if (code === 'video-check-failed') return '视频检查未完成，请重试'
  if (code === 'unsupported-format') return '格式不支持'
  if (code === 'not-a-regular-file') return '不是普通文件'
  return '无法读取'
}
