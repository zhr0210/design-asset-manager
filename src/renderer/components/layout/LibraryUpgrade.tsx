import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { useAssetWorkspaceSession } from '../../asset-workspace-session.context'
import { getWorkspaceClient } from '../../workspace-client'
import { LIBRARY_UPGRADE_NEEDED, type LibraryFormat } from '../../../shared/contracts/library-format.contract'
import { Button, Notice, ReviewSheet } from '../ui/WorkspacePrimitives'

/** Asks once when a library from an older version opens, instead of at every feature that needs the newer format. */
export default function LibraryUpgrade() {
  const session = useAssetWorkspaceSession()
  const { projection } = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const [format, setFormat] = useState<LibraryFormat | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { state, identity, generation } = projection
  useEffect(() => {
    setFormat(null); setError('')
    if (state !== 'ready' || !identity) return
    let live = true
    const ask = () => void getWorkspaceClient()?.library.format().then(result => {
      if (live && result.success && result.value.outdated && result.value.libraryIdentity === identity) setFormat(result.value)
    }, () => {})
    ask()
    window.addEventListener(LIBRARY_UPGRADE_NEEDED, ask)
    return () => { live = false; window.removeEventListener(LIBRARY_UPGRADE_NEEDED, ask) }
  }, [state, identity, generation])
  if (!format) return null
  const upgrade = async () => {
    setBusy(true); setError('')
    try {
      const { libraryIdentity, generation } = format
      const result = await getWorkspaceClient()!.library.upgradeFormat({ libraryIdentity, generation })
      if (!result.success) throw Error()
      setFormat(null)
    } catch { setError('没有更新成功，素材库保持原样。请确认磁盘有足够空间后重试。') } finally { setBusy(false) }
    void session.refresh('ready-assets').catch(() => {})
  }
  return <ReviewSheet label="更新素材库" busy={busy} onCancel={() => setFormat(null)} surfaceClassName="gallery-design minimal-prototype gallery-review-surface">
    <section className="ui-card" data-testid="library-upgrade">
      <h2>更新这个素材库</h2>
      <p>它来自旧版 DAM。更新后才能使用全部功能，图片、标签和笔记都会保留，更新前会自动备份。</p>
      <p className="ui-meta">更新后，旧版 DAM 打不开它。旧版“工作集”里的备注和用色不再保留。</p>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="ui-actions">
        <Button variant="primary" disabled={busy} onClick={() => void upgrade()}>{busy ? '正在更新…' : '备份并更新'}</Button>
        <Button disabled={busy} onClick={() => setFormat(null)}>以后再说</Button>
      </div>
    </section>
  </ReviewSheet>
}
