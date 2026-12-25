import React, { useEffect, useState } from 'react'
import { getWorkspaceClient } from '../../workspace-client'
import { Button } from '../ui/WorkspacePrimitives'
import type { IntakeRecoveryItem } from '../../../shared/contracts/intake-recovery.contract'

export function IntakeRecoveryPanel({ onRecovered }: { onRecovered(): Promise<void> }) {
  const api = getWorkspaceClient()?.libraryRecovery
  const [items, setItems] = useState<IntakeRecoveryItem[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void api?.list().then(result => {
      if (live && result.success && result.value) setItems(result.value.items)
    }).catch(() => {})
    return () => { live = false }
  }, [api])
  const recover = async (item: IntakeRecoveryItem, selectSource = false) => {
    setBusy(true)
    setError('')
    try {
      const response = await api?.prepare({ id: item.id, ...(selectSource ? { selectSource } : {}) })
      if (!response?.success || !response.value) throw Error()
      if (response.value.kind === 'cancelled') return
      const result = await api?.run(response.value.receipt)
      if (!result?.success) throw Error()
      setItems(previous => previous.filter(row => row.id !== item.id))
      await onRecovered()
    } catch { setError('未能继续添加，请检查原文件后重试。') }
    finally { setBusy(false) }
  }
  if (!items.length) return null
  return <section data-testid="library-intake-recovery">
    <h3>未添加完成的图片</h3>
    {items.map(item => <div key={item.id} className="ui-actions">
      <span className="truncate">{item.fileName}</span>
      <Button disabled={busy} onClick={() => recover(item)}>继续添加</Button>
      {item.kind === 'copy' && item.state === 'intake' && <Button disabled={busy} onClick={() => recover(item, true)}>重新选择原文件</Button>}
    </div>)}
    {error && <p role="alert">{error}</p>}
  </section>
}
