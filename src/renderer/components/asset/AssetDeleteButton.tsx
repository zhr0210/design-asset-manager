import React from 'react'
import { Trash2 } from 'lucide-react'

export default function AssetDeleteButton({ assetId, busy, remove }: {
  assetId: string
  busy: boolean
  remove(ids: string[]): void
}) {
  return <button className="danger-text" disabled={busy} onClick={() => remove([assetId])}>
    <Trash2 aria-hidden />移到回收站
  </button>
}
