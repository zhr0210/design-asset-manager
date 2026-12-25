import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {
  formatAssetDate,
  formatAssetDateTime,
  formatAssetFileSize,
  projectAssetCaptionDisplay,
  projectAssetDetailDisplay
} from '../src/shared/workflows/asset-display.workflow'

const asset = {
  id: 'asset-1',
  title: '  Bookshop Website  ',
  thumbnailPath: 'thumb.jpg',
  fileUrl: 'file.jpg',
  sourceSiteName: 'Pinterest',
  width: 736,
  height: 552,
  fileType: 'JPG',
  fileSize: 3.35 * 1024 * 1024,
  createdAt: '2026-06-04T00:00:00.000Z',
  aiCaption: '  A soft bookshop web design with pastel layout.  ',
  aiCaptionSource: 'ai_florence',
  aiCaptionUpdatedAt: '2026-06-04T12:30:00.000Z',
  aiCaptionIsUserEdited: 0,
  tags: ['Scraped', 'Pinterest.com', 'A4竖版', 'App界面']
}

assert.deepEqual(projectAssetDetailDisplay(asset), {
  id: 'asset-1',
  titleLabel: 'Bookshop Website',
  previewSrc: 'file.jpg',
  sourceSiteLabel: 'Pinterest',
  imageSpecLabel: '736 x 552 (JPG)',
  fileSizeLabel: '3.35 MB',
  createdDateLabel: formatAssetDate(asset.createdAt),
  fileTypeLabel: 'JPG'
})

assert.deepEqual(projectAssetDetailDisplay({ id: 'missing' }), {
  id: 'missing',
  titleLabel: '未命名素材',
  previewSrc: '',
  sourceSiteLabel: 'Unknown',
  imageSpecLabel: '尚无尺寸信息',
  fileSizeLabel: '0.00 MB',
  createdDateLabel: '-',
  fileTypeLabel: 'unknown'
})

assert.deepEqual(projectAssetCaptionDisplay(asset), {
  id: 'asset-1',
  captionText: 'A soft bookshop web design with pastel layout.',
  hasCaption: true,
  placeholderLabel: '暂无画面描述。点击“重新生成”或“编辑”添加描述。',
  sourceLabel: 'Florence-2',
  sourceToneClass: 'text-indigo-600 font-bold',
  showRestoreAction: false,
  restoreActionLabel: '恢复AI描述',
  regenerateActionLabel: '重新生成',
  editActionLabel: '编辑描述',
  updatedAtLabel: formatAssetDateTime(asset.aiCaptionUpdatedAt),
  hasUpdatedAt: true
})

assert.deepEqual(projectAssetCaptionDisplay({
  ...asset,
  aiCaption: '',
  aiCaptionSource: 'manual',
  aiCaptionUpdatedAt: 'not-a-date',
  aiCaptionIsUserEdited: 1
}, { isRegenerating: true }), {
  id: 'asset-1',
  captionText: '',
  hasCaption: false,
  placeholderLabel: '暂无画面描述。点击“重新生成”或“编辑”添加描述。',
  sourceLabel: '用户已编辑，AI不会自动覆盖',
  sourceToneClass: 'text-amber-600 font-bold',
  showRestoreAction: true,
  restoreActionLabel: '恢复AI描述',
  regenerateActionLabel: '生成中...',
  editActionLabel: '编辑描述',
  updatedAtLabel: '-',
  hasUpdatedAt: false
})

assert.equal(projectAssetCaptionDisplay({ id: 'unknown-caption' }).sourceLabel, '未知')
assert.equal(formatAssetFileSize(asset.fileSize, 1, false), '3.4MB')
assert.equal(formatAssetFileSize(Number.NaN, 2, true), '0.00 MB')
assert.equal(formatAssetFileSize(512, 2, true), '512 B')
assert.equal(formatAssetFileSize(2048, 1, false), '2.0KB')
assert.equal(formatAssetDate('not-a-date'), '-')
assert.equal(formatAssetDateTime('not-a-date'), '-')

const inspectorSource = await fs.readFile('src/renderer/components/library/canvas/LibraryDetails.tsx', 'utf8')
const captionPanelSource = await fs.readFile('src/renderer/components/asset/AssetCaptionPanel.tsx', 'utf8')

assert.match(inspectorSource, /projectAssetDetailDisplay/)
assert.match(captionPanelSource, /projectAssetCaptionDisplay/)
assert.doesNotMatch(inspectorSource, /selectedAsset\.width}\s*x\s*\{selectedAsset\.height/)
assert.doesNotMatch(inspectorSource, /selectedAsset\.fileSize\s*\/\s*1024\s*\/\s*1024/)
assert.doesNotMatch(inspectorSource, /new Date\(selectedAsset\.createdAt\)/)
assert.doesNotMatch(captionPanelSource, /new Date\(selectedAsset\.aiCaptionUpdatedAt\)/)
assert.doesNotMatch(captionPanelSource, /selectedAsset\.aiCaptionSource\s*===/)
assert.doesNotMatch(captionPanelSource, /selectedAsset\.aiCaptionIsUserEdited\s*===/)
assert.doesNotMatch(captionPanelSource, /重新生成/)
assert.match(captionPanelSource, /captionDisplay.editActionLabel/)
assert.match(captionPanelSource, /还没有描述/)
console.log('asset-display-workflow passed')
