import React, { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { requireWorkspaceClient } from '../../workspace-client'
import { useLibraryViewStore } from '../../stores/library-view.store'

type Entry = { id: string; revision: string }
type Result = { scope: string; message: string; entries: Entry[] }

export function useTrash(scope: string, refresh: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result>()
  const running = useRef(false)
  const active = () => useLibraryViewStore.getState().scope === scope
  useEffect(() => setResult(undefined), [scope])
  useEffect(() => {
    if (!result || busy) return
    const timer = setTimeout(() => setResult(undefined), 10000)
    return () => clearTimeout(timer)
  }, [result, busy])

  const change = async (ids: string[], restore?: Entry[]) => {
    if (running.current || !active()) return
    running.current = true
    setBusy(true)
    setResult(undefined)
    const entries: Entry[] = []
    let failed = 0
    try {
      const api = requireWorkspaceClient().library
      for (const [index, id] of ids.entries()) {
        if (!active()) break
        try {
          if (restore) {
            const row = await api.trashDispatch({ kind: 'restore-design-asset', designAssetIdentity: id, expectedRevision: restore[index].revision })
            if (row?.state !== 'active') throw Error()
          } else {
            const asset = await api.trashInspect(id)
            if (!asset?.revision || !active()) throw Error()
            const plan = await api.trashPrepare({ designAssetIdentity: id, expectedRevision: asset.revision })
            if (!plan?.plan?.receipt || !active()) throw Error()
            const row = await api.trashDispatch({ kind: 'confirm-plan', planReceipt: plan.plan.receipt })
            if (row?.state !== 'trash') throw Error()
            entries.push({ id, revision: row.revision })
          }
        } catch { failed++ }
      }
      if (!active()) return
      const message = restore ? failed ? '部分素材未能恢复，请查看回收站' : '已恢复'
        : !entries.length ? '未能移到回收站，请重试'
        : failed ? '已移到回收站 ' + entries.length + ' 个，' + failed + ' 个未完成' : '已移到回收站'
      setResult({ scope, message, entries })
      await refresh()
    } finally {
      setBusy(false)
      running.current = false
    }
  }
  const notice = result?.scope === scope && <div role="status" className="gallery-notice">
    {result.message}
    {result.entries.length > 0 && <> · <button disabled={busy} onClick={() => void change(result.entries.map(row => row.id), result.entries)}>撤销</button></>}
    <button className="icon" aria-label="关闭提示" onClick={() => setResult(undefined)}><X /></button>
  </div>
  return { busy, notice, remove: (ids: string[]) => void change([...ids]), dismiss: () => setResult(undefined) }
}
