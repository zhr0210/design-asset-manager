import React, { useRef, useState } from 'react'
import { Button, ReviewSheet, Notice } from '../ui/WorkspacePrimitives'
import TagSelector from '../tag/TagSelector'
import { useAssetStore, type AssetTagRelation } from '../../stores/asset.store'
import { requireWorkspaceClient } from '../../workspace-client'
import { useTransientWorkspaceEdit } from '../../workspace-edit-guards'
import { BatchTargets, useBatchTargets, type BatchContext } from './canvas/BatchTargets'

type Action = 'add' | 'remove'
type Group = { ids: string[], tagIds: string[] }

async function outstanding(action: Action, ids: string[], tagIds: string[], current: () => boolean) {
  const groups = new Map<string, Group>()
  const client = requireWorkspaceClient()
  for (let offset = 0; offset < ids.length; offset += 10) {
    if (!current()) throw Error('资料库已切换。')
    const rows = await Promise.all(ids.slice(offset, offset+10).map(async id => {
      const result = await client.assetTagListByAsset(id)
      if (result?.success !== true || !Array.isArray(result.relations)) throw Error('无法核对标签。')
      const manual = new Set<string>()
      for (const link of result.relations as AssetTagRelation[]) {
        if (link.asset_id !== id || !link.tag_id || !link.status || !link.source) throw Error('标签信息不完整。')
        if (link.status === 'confirmed' && link.source === 'manual') manual.add(link.tag_id)
      }
      return { id, missing: tagIds.filter(tag => manual.has(tag) === (action === 'remove')) }
    }))
    for (const { id, missing } of rows) {
      if (!missing.length) continue
      const key = JSON.stringify(missing)
      const group = groups.get(key) ?? { ids: [], tagIds: missing }
      group.ids.push(id)
      groups.set(key, group)
    }
  }
  return [...groups.values()]
}

export default function BulkActionModal({ action, ids, context, close }: {
  action: Action
  ids: string[]
  context: BatchContext
  close(): void
}) {
  const targets = useBatchTargets(ids, context)
  const [tagIds, setTags] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const writing = useRef(false)
  const tags = useAssetStore(s => s.tags)
  const available = tagIds.length > 0 && tagIds.every(id => tags.some(tag => tag.id === id))
  useTransientWorkspaceEdit(true)
  const execute = async () => {
    if (writing.current || !targets.complete || !available) return
    writing.current = true
    setBusy(true)
    try {
      await targets.verify()
      const groups = error ? await outstanding(action, targets.ids, tagIds, targets.current) : [{ ids: targets.ids, tagIds }]
      if (!targets.current()) return
      const store = useAssetStore.getState()
      for (const group of groups) {
        if (action === 'add') await store.batchAddTagsToAssets(group.ids, group.tagIds,
          { source: 'manual', status: 'confirmed' }, context.library)
        else await store.batchRemoveTagsFromAssets(group.ids, group.tagIds, context.library)
        if (!targets.current()) return
      }
      if (!groups.length) await Promise.all([store.loadAssets(), store.loadTags()])
      if (targets.current()) {
        targets.finish()
        close()
      }
    } catch (reason) {
      if (!targets.current()) return
      const lost = reason && typeof reason === 'object' && 'preserveDrafts' in reason && reason.preserveDrafts
      setError(lost ? '尚未确认保存回执。重试会先核对每份素材，只补未完成的修改。'
        : '批量修改未完成。请核对素材与标签，重试时只补未完成的修改。')
    } finally {
      writing.current = false
      if (targets.current()) setBusy(false)
    }
  }
  return <ReviewSheet label="批量编辑标签" busy={busy} onCancel={close}>
    <div className="batch-tag-review">
      <BatchTargets targets={targets} disabled={busy}/>
      <fieldset disabled={busy}>
        <TagSelector title={action === 'add' ? '批量添加人工标签' : '批量移除人工标签'}
          selectedTagIds={tagIds}
          onToggleTag={id => setTags(prev => prev.includes(id) ? prev.filter(tag => tag !== id) : [...prev, id])}
          onClose={close}/>
      </fieldset>
      {action === 'remove' && <p>仅移除人工关联，保留 AI 建议和已确认的 AI 判断。</p>}
      {error && <Notice tone="danger">{error}</Notice>}
      {tagIds.length > 0 && !available && <p role="status">所选标签已经变化，请重新选择。</p>}
      <footer className="ui-actions">
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button variant="primary" onClick={execute} disabled={busy || !available || !targets.complete}>
          {error ? '核对后重试' : '确认执行批量修改'}（{targets.ids.length} 份 · {tagIds.length} 个标签）
        </Button>
      </footer>
    </div>
  </ReviewSheet>
}
