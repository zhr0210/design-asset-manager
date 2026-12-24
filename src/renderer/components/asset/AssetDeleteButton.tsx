import React, { useState } from 'react'
import { Trash2 } from 'lucide-react'

type AssetDeleteButtonProps = {
  assetId: string;
  deleteAsset: (id: string) => Promise<void>;
};

export default function AssetDeleteButton({
  assetId,
  deleteAsset
}: AssetDeleteButtonProps) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const remove = async () => {
    setBusy(true)
    setFailed(false)
    try { await deleteAsset(assetId) } catch { setFailed(true) } finally { setBusy(false) }
  }

  if (confirming) {
    return (
      <div data-testid="asset-trash-review" className="trash-review">
        <strong>移到回收站？</strong>
        <p>素材记录、标签关系和受管原件会保留，随时可以从回收站恢复。</p>
        {failed && <p role="alert">没有移到回收站，素材未变。请重试。</p>}
        <div className="section-actions">
          <button type="button" disabled={busy} onClick={() => { setConfirming(false); setFailed(false) }}>取消</button>
          <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>确认移到回收站</button>
        </div>
      </div>
    )
  }

  return <button className="danger-text" onClick={() => setConfirming(true)}><Trash2 aria-hidden />移到回收站</button>
}
