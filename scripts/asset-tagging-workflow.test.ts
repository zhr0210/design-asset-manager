import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {
  projectAssetTagInput,
  projectAssetTagManager,
  projectAssetTagPicker,
  projectAssetTaggingConfirmedTags,
  projectAssetTagChipDisplay,
  ASSET_TAG_PRESET_COLORS,
  ASSET_TAG_TYPES,
  CUSTOM_ASSET_TAG_COLOR_CLASS,
  getAssetTagColorClass
} from '../src/shared/workflows/asset-tagging.workflow'

assert.deepEqual(projectAssetTagChipDisplay({
  source: 'ai_florence',
  status: 'pending',
  confidence: 0.42,
  modelName: 'Florence-2'
}), {
  hidden: false,
  isAi: true,
  isPending: true,
  sourceLabel: 'Florence-2 AI',
  confidencePercent: 42,
  confidenceLabel: '42%',
  statusLabel: '待确认',
  statusToneClass: 'text-amber-400 animate-pulse',
  iconToneClass: 'text-purple-400',
  opacityClass: 'opacity-60',
  modelName: 'Florence-2'
})

assert.deepEqual(projectAssetTagChipDisplay({
  source: 'manual',
  status: 'confirmed',
  confidence: 1.4
}), {
  hidden: false,
  isAi: false,
  isPending: false,
  sourceLabel: '用户手动',
  confidencePercent: 100,
  confidenceLabel: '100%',
  statusLabel: '已确认',
  statusToneClass: 'text-emerald-400',
  iconToneClass: 'text-purple-600 animate-pulse',
  opacityClass: 'opacity-100',
  modelName: undefined
})

assert.equal(projectAssetTagChipDisplay({ status: 'rejected' }).hidden, true)
assert.equal(projectAssetTagChipDisplay({ source: 'website' }).sourceLabel, '网页抓取')

const tagManagerProjection = projectAssetTagManager([
  {
    id: 'parent',
    name: '风格',
    type: 'style',
    aliases: [],
    isCategory: true,
    usageCount: 0
  },
  {
    id: 'child',
    name: 'Bookshop',
    type: 'custom',
    aliases: ['书店', 'landing'],
    shorthand: 'bk',
    parentId: 'parent',
    usageCount: 4
  },
  {
    id: 'unused',
    name: 'Scraped',
    type: 'source',
    aliases: [],
    usageCount: 0
  }
], { search: '书店', sortOrder: 'usage' })

assert.deepEqual(tagManagerProjection.rows.map((row) => ({
  id: row.tag.id,
  categoryLabel: row.categoryLabel,
  shorthandLabel: row.shorthandLabel,
  aliasLabels: row.aliasLabels,
  parentLabel: row.parentLabel,
  isCategoryParent: row.isCategoryParent,
  usageLabel: row.usageLabel,
  usageToneClass: row.usageToneClass
})), [
  {
    id: 'child',
    categoryLabel: '用户自定义',
    shorthandLabel: 'bk',
    aliasLabels: ['书店', 'landing'],
    parentLabel: '风格',
    isCategoryParent: false,
    usageLabel: '4 次',
    usageToneClass: 'bg-brand-50 text-brand-700 border border-brand-100'
  }
])
assert.ok(tagManagerProjection.typeOptions.some((option) => option.value === 'ai' && option.label === 'AI 智能打标'))
assert.equal(projectAssetTagManager([{ id: 'cat', name: '大类', type: 'style', isCategory: true, usageCount: 0 }]).rows[0].parentLabel, '大类(目录)')
assert.deepEqual(projectAssetTagManager([
  { id: 'b', name: 'Beta', usageCount: 2 },
  { id: 'a', name: 'Alpha', usageCount: 2 },
  { id: 'z', name: 'Zulu', usageCount: 0 }
], { sortOrder: 'usage' }).rows.map((row) => row.tag.id), ['a', 'b', 'z'])
assert.deepEqual(projectAssetTagManager([
  { id: 'b', name: 'Beta', type: 'style', usageCount: 2 },
  { id: 'a', name: 'Alpha', type: 'custom', usageCount: 1 }
], { filterType: 'custom', sortOrder: 'name' }).rows.map((row) => row.tag.id), ['a'])

const pickerProjection = projectAssetTagPicker([
  { id: 'style', name: 'Minimal', type: 'style', aliases: ['极简'], color: 'bg-blue-500 text-white', usageCount: 12 },
  { id: 'custom', name: 'Landing', type: 'custom', aliases: ['首页'], color: '', usageCount: 0 },
  { id: 'extra', name: 'Partner', type: 'partner', aliases: ['合作'], usageCount: 2 }
], { search: '极简' })
assert.deepEqual(pickerProjection.options.map((option) => ({
  id: option.tag.id,
  categoryKey: option.categoryKey,
  categoryLabel: option.categoryLabel,
  usageLabel: option.usageLabel,
  showUsageCount: option.showUsageCount,
  typeBadgeLabel: option.typeBadgeLabel,
  colorDotClass: option.colorDotClass,
  mergeOptionLabel: option.mergeOptionLabel
})), [
  {
    id: 'style',
    categoryKey: 'style',
    categoryLabel: '风格 (Style)',
    usageLabel: '12',
    showUsageCount: true,
    typeBadgeLabel: 'style',
    colorDotClass: 'bg-blue-500',
    mergeOptionLabel: 'Minimal (style) - 使用 12 次'
  }
])
assert.deepEqual(projectAssetTagPicker([
  { id: 'style', name: 'Minimal', type: 'style', usageCount: 1 },
  { id: 'custom', name: 'Landing', type: 'custom', usageCount: 0 },
  { id: 'extra', name: 'Partner', type: 'partner', usageCount: 2 }
]).groups.map((group) => group.categoryKey), ['style', 'custom', 'partner'])
assert.deepEqual(projectAssetTagPicker([
  { id: 'a', name: 'Alpha', type: 'style' },
  { id: 'b', name: 'Beta', type: 'custom' }
], { excludeTagIds: ['a'], excludeTagNames: ['Beta'] }).options.map((option) => option.tag.id), [])
assert.match(projectAssetTagPicker([], { search: 'none' }).emptyLabel, /没有匹配的标签/)

const tagInputProjection = projectAssetTagInput([
  { id: 'style', name: 'Minimal', type: 'style', aliases: ['极简'], color: 'bg-blue-500 text-white', usageCount: 12 },
  { id: 'custom', name: 'Landing', type: 'custom', aliases: ['首页'], color: '', usageCount: 0 },
  { id: 'excluded', name: 'Used', type: 'usage', aliases: ['已用'], usageCount: 1 }
], { inputValue: '首页', excludeTagNames: ['Used'], limit: 8 })
assert.deepEqual(tagInputProjection.suggestions.map((option) => option.tag.id), ['custom'])
assert.equal(tagInputProjection.hasExactMatch, false)
assert.equal(tagInputProjection.canCreate, true)
assert.equal(tagInputProjection.createLabel, '快速创建新标签 "首页"')
assert.equal(projectAssetTagInput([
  { id: 'style', name: 'Minimal', type: 'style', aliases: [] }
], { inputValue: 'minimal' }).hasExactMatch, true)
assert.equal(projectAssetTagInput([
  { id: 'style', name: 'Minimal', type: 'style', aliases: [] }
], { inputValue: 'minimal' }).canCreate, false)
assert.equal(projectAssetTagInput([], { inputValue: '  ' }).canCreate, false)
assert.equal(projectAssetTagInput([], { inputValue: 'Minimal' }).duplicateLabel, '该标签已添加')

const confirmedProjection = projectAssetTaggingConfirmedTags([
  { id: 'rel-1', tag_id: 'tag-1', status: 'confirmed', tag_name: '  UI设计  ', tag_type: 'style', tag_color: 'ui-color', source: 'manual', confidence: 1 },
  { id: 'rel-duplicate', tag_id: 'tag-1', status: 'confirmed', tag_name: 'UI设计 Duplicate', confidence: 0.5 },
  { id: 'rel-2', tag_id: 'tag-2', status: 'pending', tag_name: 'pending', confidence: 0.5 },
  { id: 'rel-3', tag_id: 'tag-3', status: 'rejected', tag_name: 'rejected', confidence: 0.5 },
  { id: 'rel-4', tag_id: 'tag-4', status: 'confirmed', tag_name: 'Brand', source: 'ai_ram', confidence: Number.NaN, model_name: 'RAM++' }
])

assert.deepEqual(confirmedProjection.items.map((item) => ({
  relationId: item.relationId,
  tagId: item.tagId,
  tagName: item.tagName,
  tagType: item.tagType,
  source: item.source,
  confidence: item.confidence,
  modelName: item.modelName,
  searchQuery: item.searchQuery
})), [
  {
    relationId: 'rel-1',
    tagId: 'tag-1',
    tagName: 'UI设计',
    tagType: 'style',
    source: 'manual',
    confidence: 1,
    modelName: undefined,
    searchQuery: 'tag:UI设计'
  },
  {
    relationId: 'rel-4',
    tagId: 'tag-4',
    tagName: 'Brand',
    tagType: 'custom',
    source: 'ai_ram',
    confidence: 1,
    modelName: 'RAM++',
    searchQuery: 'tag:Brand'
  }
])
assert.deepEqual(confirmedProjection.activeTagNames, ['UI设计', 'Brand'])
assert.match(confirmedProjection.emptyLabel, /暂无已确认标签/)
const assetTagPanelSource = await fs.readFile('src/renderer/components/asset/AssetTagPanel.tsx', 'utf8')
const tagChipSource = await fs.readFile('src/renderer/components/tag/TagChip.tsx', 'utf8')
const tagSelectorSource = await fs.readFile('src/renderer/components/tag/TagSelector.tsx', 'utf8')
const tagInputSource = await fs.readFile('src/renderer/components/tag/TagInput.tsx', 'utf8')
const tagManagerSource = await fs.readFile('src/renderer/routes/TagManagerPage.tsx', 'utf8')
const librarySource = await fs.readFile('src/renderer/routes/Library.tsx', 'utf8')
assert.match(assetTagPanelSource, /projectAssetTaggingConfirmedTags/)
assert.match(assetTagPanelSource, /CUSTOM_ASSET_TAG_COLOR_CLASS/)
assert.match(tagChipSource, /projectAssetTagChipDisplay/)
assert.match(tagChipSource, /tooltipPosition/)
assert.match(tagChipSource, /fixed z-\[9999\]/)
assert.match(tagSelectorSource, /projectAssetTagPicker/)
assert.match(tagInputSource, /projectAssetTagInput/)
assert.match(tagInputSource, /dropdownPosition/)
assert.match(tagInputSource, /fixed z-\[9999\]/)
assert.match(tagManagerSource, /projectAssetTagManager/)
// Tag browsing no longer mounts unrelated compute telemetry; its projection tests remain above.
assert.match(librarySource, /tagQueries=\{activeTagSearchQueries\}/)
assert.doesNotMatch(assetTagPanelSource, /new Set<string>/)
assert.doesNotMatch(assetTagPanelSource, /status\s*===\s*['"]confirmed['"]/)
assert.doesNotMatch(assetTagPanelSource, /tag:\$\{rel\.tag_name\}/)
assert.doesNotMatch(assetTagPanelSource, /bg-pink-50 text-pink-700 border border-pink-200/)
assert.doesNotMatch(tagManagerSource, /const\s+categoryNames/)
assert.doesNotMatch(tagManagerSource, /const\s+filteredTags/)
assert.doesNotMatch(tagManagerSource, /getParentName/)
assert.doesNotMatch(tagManagerSource, /usageCount\s*>\s*0/)
// Parent/current-tag identity lookups are valid; filter/sort behavior is verified above.
assert.match(tagManagerSource, /projectAssetTagManager\(tags,/)
assert.doesNotMatch(tagManagerSource, /aiStatus\?\.offline\s*\?/)
assert.doesNotMatch(tagManagerSource, /aiStatus\?\.gpu_status\?\.device_name\s*\|\|/)
assert.doesNotMatch(tagManagerSource, /aiStatus\?\.queue_stats\?\.queued\s*\|\|/)
assert.doesNotMatch(tagSelectorSource, /const\s+categoryNames/)
assert.doesNotMatch(tagSelectorSource, /const\s+filteredTags/)
assert.doesNotMatch(tagSelectorSource, /aliases\.some/)
assert.doesNotMatch(tagSelectorSource, /usageCount\s*>\s*0/)
assert.doesNotMatch(tagInputSource, /aliases\.some/)
assert.doesNotMatch(tagInputSource, /hasExactMatch\s*=\s*tags\.some/)
assert.doesNotMatch(tagInputSource, /slice\(0,\s*8\)/)
assert.doesNotMatch(tagInputSource, /tag\.color\.split/)
assert.doesNotMatch(tagInputSource, /absolute z-40 top-full/)
assert.doesNotMatch(librarySource, /groupedSidebarTags/)
assert.doesNotMatch(librarySource, /usageCount\s*>\s*0/)
assert.doesNotMatch(tagChipSource, /status\s*===\s*['"]pending['"]/)
assert.doesNotMatch(tagChipSource, /status\s*===\s*['"]rejected['"]/)
assert.doesNotMatch(tagChipSource, /confidence\s*<\s*0\.6/)
assert.doesNotMatch(tagChipSource, /confidence\s*\*\s*100/)
assert.doesNotMatch(tagChipSource, /getSourceLabel/)
assert.doesNotMatch(tagChipSource, /group-hover\/chip/)

// Shared preset colors and types checks
assert.ok(ASSET_TAG_PRESET_COLORS.length > 0)
assert.equal(ASSET_TAG_PRESET_COLORS[0].label, '靛蓝 (Style)')
assert.equal(CUSTOM_ASSET_TAG_COLOR_CLASS, ASSET_TAG_PRESET_COLORS[7].value)
assert.ok(ASSET_TAG_TYPES.length > 0)
assert.equal(ASSET_TAG_TYPES[0].value, 'style')
assert.equal(ASSET_TAG_TYPES[0].colorClass, ASSET_TAG_PRESET_COLORS[0].value)
assert.equal(ASSET_TAG_TYPES[7].colorClass, CUSTOM_ASSET_TAG_COLOR_CLASS)
assert.equal(getAssetTagColorClass('style'), 'bg-indigo-50 text-indigo-700 border border-indigo-200')
assert.equal(getAssetTagColorClass('nonexistent'), 'bg-pink-50 text-pink-700 border border-pink-200')

assert.match(tagChipSource, /getAssetTagColorClass/)
assert.doesNotMatch(tagChipSource, /const\s+getTypeColors\s*=/)
assert.doesNotMatch(tagChipSource, /bg-indigo-50 text-indigo-700 border border-indigo-200/)

console.log('asset-tagging-workflow passed')
