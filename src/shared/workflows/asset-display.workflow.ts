export interface AssetDisplayLike {
  id: string
  title?: string | null
  thumbnailPath?: string | null
  fileUrl?: string | null
  sourceSiteName?: string | null
  width?: number | null
  height?: number | null
  fileType?: string | null
  fileSize?: number | null
  createdAt?: string | null
  tags?: readonly string[] | null
  aiCaption?: string | null
  aiCaptionSource?: string | null
  aiCaptionUpdatedAt?: string | null
  aiCaptionIsUserEdited?: number | boolean | null
}

export interface AssetDetailDisplay {
  id: string
  titleLabel: string
  previewSrc: string
  sourceSiteLabel: string
  imageSpecLabel: string
  fileSizeLabel: string
  createdDateLabel: string
  fileTypeLabel: string
}

export interface AssetCaptionDisplay {
  id: string
  captionText: string
  hasCaption: boolean
  placeholderLabel: string
  sourceLabel: string
  sourceToneClass: string
  showRestoreAction: boolean
  restoreActionLabel: string
  regenerateActionLabel: string
  editActionLabel: string
  updatedAtLabel: string
  hasUpdatedAt: boolean
}

export function projectAssetDetailDisplay(asset: AssetDisplayLike): AssetDetailDisplay {
  return {
    id: asset.id,
    titleLabel: projectAssetTitle(asset),
    previewSrc: projectAssetPreviewSrc(asset),
    sourceSiteLabel: projectAssetSourceLabel(asset.sourceSiteName),
    imageSpecLabel: projectAssetImageSpecLabel(asset),
    fileSizeLabel: formatAssetFileSize(asset.fileSize, 2, true),
    createdDateLabel: formatAssetDate(asset.createdAt),
    fileTypeLabel: asset.fileType || 'unknown'
  }
}

export function projectAssetCaptionDisplay(
  asset: AssetDisplayLike,
  input?: { isRegenerating?: boolean | null }
): AssetCaptionDisplay {
  const isUserEdited = asset.aiCaptionIsUserEdited === true || asset.aiCaptionIsUserEdited === 1
  const captionText = asset.aiCaption?.trim() || ''
  const source = projectAssetCaptionSource(asset.aiCaptionSource, isUserEdited)
  const updatedAtLabel = formatAssetDateTime(asset.aiCaptionUpdatedAt)

  return {
    id: asset.id,
    captionText,
    hasCaption: captionText.length > 0,
    placeholderLabel: '暂无画面描述。点击“重新生成”或“编辑”添加描述。',
    sourceLabel: source.label,
    sourceToneClass: source.toneClass,
    showRestoreAction: isUserEdited,
    restoreActionLabel: '恢复AI描述',
    regenerateActionLabel: input?.isRegenerating ? '生成中...' : '重新生成',
    editActionLabel: '编辑描述',
    updatedAtLabel,
    hasUpdatedAt: updatedAtLabel !== '-'
  }
}

export function formatAssetFileSize(
  bytes?: number | null,
  decimals = 2,
  includeSpace = true
): string {
  const safeBytes = typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0 ? bytes : 0
  const safeDecimals = Math.max(0, Math.floor(decimals))
  if (safeBytes > 0 && safeBytes < 1024) return includeSpace ? `${safeBytes} B` : `${safeBytes}B`
  if (safeBytes >= 1024 && safeBytes < 1024 * 1024) {
    const value = (safeBytes / 1024).toFixed(safeDecimals)
    return includeSpace ? `${value} KB` : `${value}KB`
  }
  const value = (safeBytes / 1024 / 1024).toFixed(safeDecimals)
  return includeSpace ? `${value} MB` : `${value}MB`
}

export function formatAssetDate(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleDateString()
}

export function formatAssetDateTime(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString()
}

function projectAssetTitle(asset: AssetDisplayLike): string {
  return asset.title?.trim() || '未命名素材'
}

function projectAssetPreviewSrc(asset: AssetDisplayLike): string {
  return asset.fileUrl || asset.thumbnailPath || ''
}

function projectAssetImageSpecLabel(asset: AssetDisplayLike): string {
  const width = normalizeDimension(asset.width)
  const height = normalizeDimension(asset.height)
  if (width === '-' || height === '-') return '尚无尺寸信息'
  return `${width} x ${height} (${asset.fileType || 'unknown'})`
}

function projectAssetSourceLabel(name?: string | null): string {
  return name === 'Local File' ? '本地导入' : name || 'Unknown'
}

function projectAssetCaptionSource(source?: string | null, isUserEdited = false): { label: string; toneClass: string } {
  if (isUserEdited) {
    return {
      label: '用户已编辑，AI不会自动覆盖',
      toneClass: 'text-amber-600 font-bold'
    }
  }

  if (source === 'ai_florence') {
    return {
      label: 'Florence-2',
      toneClass: 'text-indigo-600 font-bold'
    }
  }

  if (source?.startsWith('AI · ')) return { label: source, toneClass: 'text-indigo-600 font-bold' }

  return {
    label: '未知',
    toneClass: ''
  }
}

function normalizeDimension(value?: number | null): number | string {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : '-'
}
