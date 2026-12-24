import React from 'react'
import { X } from 'lucide-react'
import { useAssetStore } from '../../stores/asset.store'
import TagInput from '../tag/TagInput'
import {
  CUSTOM_ASSET_TAG_COLOR_CLASS,
  projectAssetTaggingConfirmedTags
} from '../../../shared/workflows/asset-tagging.workflow'

interface AssetTagPanelProps {
  onSearchTag?: (query: string) => void
  assetId: string
  /** Suggestions waiting for a decision, shown together with the confirmed tags. */
  children?: React.ReactNode
}

export default function AssetTagPanel({ assetId, onSearchTag, children }: AssetTagPanelProps) {
  const relations = useAssetStore(s => s.assetRelations[assetId])
  const { addTagToAsset, removeTagFromAsset, createTag, addActiveTagSearchQuery } = useAssetStore()
  const [error, setError] = React.useState('')
  const confirmed = React.useMemo(() => projectAssetTaggingConfirmedTags(relations || []), [relations])

  const change = async (action: () => Promise<unknown>) => {
    setError('')
    try { await action() } catch { setError('标签没有保存，请重试。') }
  }
  const add = (tagId: string) => addTagToAsset(assetId, tagId, { source: 'manual', status: 'confirmed' })

  return <section className="detail-section" aria-label="标签">
    <h3>标签</h3>
    {confirmed.items.length > 0 && <div className="tags">
      {confirmed.items.map(tag => <span className="tag-chip" key={tag.relationId}>
        <button title="按这个标签查找" onClick={() => (onSearchTag ?? addActiveTagSearchQuery)(tag.searchQuery)}>{tag.tagName}</button>
        <button className="tag-chip-part" aria-label={`移除标签 ${tag.tagName}`} title="移除标签" onClick={() => void change(() => removeTagFromAsset(assetId, tag.tagId))}><X /></button>
      </span>)}
    </div>}
    {children}
    <TagInput
      onSelectTag={id => void change(() => add(id))}
      onAddCustomTag={name => void change(async () => {
        const created = await createTag({ name, type: 'custom', color: CUSTOM_ASSET_TAG_COLOR_CLASS })
        if (!created) throw Error('TAG_NOT_CREATED')
        await add(created.id)
      })}
      excludeTagNames={confirmed.activeTagNames}
      placeholder="添加标签，按回车确认"
    />
    {error && <p role="alert">{error}</p>}
  </section>
}
