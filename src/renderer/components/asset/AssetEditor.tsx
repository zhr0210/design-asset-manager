import React from 'react'
import type { Asset } from '../../stores/asset.store'
import AssetTagPanel from './AssetTagPanel'
import AssetCaptionPanel from './AssetCaptionPanel'

/** Tags and description of one picture, edited in place inside the inspector. */
export default function AssetEditor({ asset, suggestions, onSearchTag, updateAssetCaption, resetAssetCaptionEdited }: {
  asset: Asset
  suggestions?: React.ReactNode
  onSearchTag: (query: string) => void
  updateAssetCaption: (id: string, caption: string, expected?: string) => Promise<void>
  resetAssetCaptionEdited: (id: string) => Promise<void>
}) {
  return <div role="region" aria-label="素材编辑工具" className="host-editor">
    <AssetTagPanel assetId={asset.id} onSearchTag={onSearchTag}>{suggestions}</AssetTagPanel>
    <AssetCaptionPanel selectedAsset={asset} updateAssetCaption={updateAssetCaption} resetAssetCaptionEdited={resetAssetCaptionEdited} />
  </div>
}
