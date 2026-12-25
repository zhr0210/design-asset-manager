import React, { useState, useEffect } from 'react'
import { Pencil } from 'lucide-react'
import { Asset } from '../../stores/asset.store'
import { projectAssetCaptionDisplay } from '../../../shared/workflows/asset-display.workflow'
import { useLibraryViewStore } from '../../stores/library-view.store'
import { normalizeDescriptionDraft } from '../../../shared/workflows/asset-description-draft.workflow'

type AssetCaptionPanelProps = {
  selectedAsset: Asset;
  updateAssetCaption: (id: string, caption: string, expectedCaption?: string) => Promise<void>;
  resetAssetCaptionEdited: (id: string) => Promise<void>;
};

export default function AssetCaptionPanel({
  selectedAsset,
  updateAssetCaption,
  resetAssetCaptionEdited
}: AssetCaptionPanelProps) {
  const [isEditingCaption, setIsEditingCaption] = useState(false)
  const retained = useLibraryViewStore(state => state.descriptions[selectedAsset.id])
  const draft = normalizeDescriptionDraft(retained, selectedAsset.aiCaption || '')
  const dirty = draft.value !== draft.baseCaption
  const baselineChanged = draft.baseCaption !== (selectedAsset.aiCaption || '')
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  const [undo, setUndo] = useState<{before:string;after:string}>()
  const pending = React.useRef(false)
  const captionDisplay = projectAssetCaptionDisplay(selectedAsset)

  // Reset internal states on asset transition
  useEffect(() => {
    setIsEditingCaption(dirty); setError(''); setUndo(undefined)
  }, [selectedAsset.id])
  useEffect(() => { if (dirty) setIsEditingCaption(true) }, [dirty])

  const setDraft = (value: string, baseCaption: string) => useLibraryViewStore.getState().setDescription(selectedAsset.id, { value, baseCaption })
  const save = async (value = draft.value, expected = draft.baseCaption) => {
    if (pending.current || expected !== (selectedAsset.aiCaption || '') || value === expected) return
    pending.current = true
    const scope = useLibraryViewStore.getState().scope
    setSaving(true); setError('')
    try {
      await updateAssetCaption(selectedAsset.id, value, expected)
      if (useLibraryViewStore.getState().scope !== scope) return
      useLibraryViewStore.getState().finishDescription(selectedAsset.id, value, expected)
      setUndo({before:expected,after:value})
      const current = useLibraryViewStore.getState().descriptions[selectedAsset.id]
      setIsEditingCaption(current?.value !== current?.baseCaption)
    } catch { if (useLibraryViewStore.getState().scope === scope) setError('未能确认保存，输入已保留。请查看最新描述后重试。') }
    finally { pending.current = false; setSaving(false) }
  }

  return (
    <section className="detail-section caption-section" aria-label="画面描述">
      <h3>画面描述
        {captionDisplay.showRestoreAction && !isEditingCaption && <button className="quiet"
          onClick={() => void resetAssetCaptionEdited(selectedAsset.id)}
          title="保留当前描述，并允许下次 AI 分析更新它">允许 AI 更新</button>}
        {!isEditingCaption && <button className="icon" onClick={() => setIsEditingCaption(true)}
          aria-label={captionDisplay.editActionLabel} title={captionDisplay.editActionLabel}><Pencil /></button>}
      </h3>
      {isEditingCaption ? <>
        {baselineChanged && <div role="status">
          <p>描述已在另一界面变化。你的输入仍保留。</p>
          <details><summary>查看当前已保存描述</summary><p className="caption-text">{selectedAsset.aiCaption || '当前描述为空。'}</p></details>
          <button disabled={saving} onClick={() => { setDraft(draft.value, selectedAsset.aiCaption || ''); setError('') }}>保留我的输入，继续编辑</button>
        </div>}
        <textarea aria-label="素材描述" maxLength={32000} value={draft.value} placeholder="写下画面里有什么、适合怎么用"
          autoFocus readOnly={saving}
          onKeyDown={e=>{
            if ((e.metaKey || e.ctrlKey) && e.key==='Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void save()
            }
          }}
          onBlur={()=>{
            if (dirty && !baselineChanged) void save()
          }}
          onChange={e => setDraft(e.target.value, draft.baseCaption)} />
        <div className="section-actions" onMouseDown={event=>event.preventDefault()}>
          <button disabled={saving} onClick={() => { setDraft(selectedAsset.aiCaption || '', selectedAsset.aiCaption || ''); setIsEditingCaption(false); setError('') }}>取消</button>
          <button className="primary" onClick={() => void save()} disabled={!dirty || saving || baselineChanged}>{saving ? '保存中…' : '保存'}</button>
        </div>
      </> : captionDisplay.hasCaption ? <>
        <p className="caption-text">{captionDisplay.captionText}</p>
        <small className="subtle">{captionDisplay.sourceLabel}{captionDisplay.hasUpdatedAt && ` · ${captionDisplay.updatedAtLabel}`}</small>
      </> : <p className="subtle">还没有描述。</p>}
      {!isEditingCaption && undo && undo.after === (selectedAsset.aiCaption || '') && <div className="section-actions">
        <small className="subtle" role="status">已保存</small>
        <button className="quiet" disabled={saving} onClick={()=>{
          setDraft(undo.before, undo.after)
          void save(undo.before, undo.after)
        }}>撤销</button>
      </div>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
