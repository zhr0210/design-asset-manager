export interface AssetTaggingPendingSuggestionLike {
  id: string
  tag_id?: string | null
  status?: string | null
  tag_name?: string | null
  tag_type?: string | null
  tag_color?: string | null
  source?: string | null
  confidence?: number | null
  model_name?: string | null
}

export interface AssetTaggingConfirmedTagItem {
  relationId: string
  tagId: string
  tagName: string
  tagType: string
  tagColor?: string
  source: string
  confidence: number
  status: 'confirmed'
  modelName?: string
  searchQuery: string
}

export interface AssetTaggingConfirmedTagProjection {
  items: AssetTaggingConfirmedTagItem[]
  activeTagNames: string[]
  emptyLabel: string
}

export interface AssetTagChipDisplayInput {
  type?: string | null
  source?: string | null
  confidence?: number | null
  status?: string | null
  modelName?: string | null
}

export interface AssetTagChipDisplay {
  hidden: boolean
  isAi: boolean
  isPending: boolean
  sourceLabel: string
  confidencePercent: number
  confidenceLabel: string
  statusLabel: string
  statusToneClass: string
  iconToneClass: string
  opacityClass: string
  modelName?: string
}

export type AssetTagManagerSortOrder = 'usage' | 'name'

export interface AssetTagManagerTagLike {
  id: string
  name: string
  type?: string | null
  color?: string | null
  shorthand?: string | null
  aliases?: readonly string[] | null
  parentId?: string | null
  isCategory?: boolean | null
  usageCount?: number | null
}

export interface AssetTagManagerTypeOption {
  value: string
  label: string
}

export interface AssetTagManagerRow<T extends AssetTagManagerTagLike = AssetTagManagerTagLike> {
  tag: T
  categoryLabel: string
  shorthandLabel: string
  aliasLabels: string[]
  emptyAliasesLabel: string
  parentLabel: string
  isCategoryParent: boolean
  usageLabel: string
  usageToneClass: string
}

export interface AssetTagManagerProjection<T extends AssetTagManagerTagLike = AssetTagManagerTagLike> {
  typeOptions: AssetTagManagerTypeOption[]
  rows: AssetTagManagerRow<T>[]
  emptyLabel: string
}

export interface AssetTagPickerTagLike {
  id: string
  name: string
  type?: string | null
  color?: string | null
  aliases?: readonly string[] | null
  usageCount?: number | null
}

export interface AssetTagPickerOption<T extends AssetTagPickerTagLike = AssetTagPickerTagLike> {
  tag: T
  categoryKey: string
  categoryLabel: string
  usageCount: number
  usageLabel: string
  showUsageCount: boolean
  typeBadgeLabel: string
  colorDotClass: string
  mergeOptionLabel: string
}

export interface AssetTagPickerGroup<T extends AssetTagPickerTagLike = AssetTagPickerTagLike> {
  categoryKey: string
  categoryLabel: string
  options: AssetTagPickerOption<T>[]
}

export interface AssetTagPickerProjection<T extends AssetTagPickerTagLike = AssetTagPickerTagLike> {
  options: AssetTagPickerOption<T>[]
  groups: AssetTagPickerGroup<T>[]
  emptyLabel: string
}

export interface AssetTagInputProjection<T extends AssetTagPickerTagLike = AssetTagPickerTagLike> {
  suggestions: AssetTagPickerOption<T>[]
  hasExactMatch: boolean
  canCreate: boolean
  createLabel: string
  duplicateLabel: string
}

const ASSET_TAG_MANAGER_TYPE_LABELS: Record<string, string> = {
  style: '风格 (Style)',
  color: '色彩 (Color)',
  usage: '用途 (Usage)',
  layout: '版式 (Layout)',
  scene: '场景 (Scene)',
  source: '来源 (Source)',
  ai: 'AI 智能打标',
  custom: '用户自定义 (Custom)'
}

const ASSET_TAG_PICKER_CATEGORY_ORDER = ['style', 'color', 'usage', 'layout', 'scene', 'source', 'ai', 'custom']

export function projectAssetTagPicker<T extends AssetTagPickerTagLike>(
  tags: readonly T[],
  input?: {
    search?: string | null
    excludeTagIds?: readonly string[] | null
    excludeTagNames?: readonly string[] | null
    limit?: number | null
  }
): AssetTagPickerProjection<T> {
  const search = (input?.search || '').trim().toLowerCase()
  const excludeIds = new Set(input?.excludeTagIds || [])
  const excludeNames = new Set(input?.excludeTagNames || [])
  const limit = typeof input?.limit === 'number' && input.limit >= 0 ? input.limit : undefined

  const options = tags
    .filter((tag) => {
      if (excludeIds.has(tag.id) || excludeNames.has(tag.name)) return false
      if (!search) return true

      const aliases = Array.isArray(tag.aliases) ? tag.aliases : []
      return tag.name.toLowerCase().includes(search) ||
        aliases.some((alias) => alias.toLowerCase().includes(search))
    })
    .map((tag) => projectAssetTagPickerOption(tag))

  const limitedOptions = typeof limit === 'number' ? options.slice(0, limit) : options
  const groupsByKey = new Map<string, AssetTagPickerGroup<T>>()

  for (const option of limitedOptions) {
    if (!groupsByKey.has(option.categoryKey)) {
      groupsByKey.set(option.categoryKey, {
        categoryKey: option.categoryKey,
        categoryLabel: option.categoryLabel,
        options: []
      })
    }
    groupsByKey.get(option.categoryKey)?.options.push(option)
  }

  const knownGroups = ASSET_TAG_PICKER_CATEGORY_ORDER
    .map((categoryKey) => groupsByKey.get(categoryKey))
    .filter((group): group is AssetTagPickerGroup<T> => Boolean(group))
  const extraGroups = Array.from(groupsByKey.values())
    .filter((group) => !ASSET_TAG_PICKER_CATEGORY_ORDER.includes(group.categoryKey))

  return {
    options: limitedOptions,
    groups: [...knownGroups, ...extraGroups],
    emptyLabel: '没有匹配的标签，您可以尝试在详情面板中直接创建。'
  }
}

export function projectAssetTagInput<T extends AssetTagPickerTagLike>(
  tags: readonly T[],
  input?: {
    inputValue?: string | null
    excludeTagNames?: readonly string[] | null
    limit?: number | null
  }
): AssetTagInputProjection<T> {
  const inputValue = input?.inputValue || ''
  const trimmed = inputValue.trim()
  const suggestions = projectAssetTagPicker(tags, {
    search: inputValue,
    excludeTagNames: input?.excludeTagNames || [],
    limit: input?.limit ?? 8
  }).options
  const hasExactMatch = tags.some((tag) => tag.name.toLowerCase() === trimmed.toLowerCase())

  return {
    suggestions,
    hasExactMatch,
    canCreate: trimmed !== '' && !hasExactMatch,
    createLabel: `快速创建新标签 "${trimmed}"`,
    duplicateLabel: '该标签已添加'
  }
}

function projectAssetTagPickerOption<T extends AssetTagPickerTagLike>(tag: T): AssetTagPickerOption<T> {
  const categoryKey = tag.type || 'custom'
  const usageCount = normalizeUsageCount(tag.usageCount)

  return {
    tag,
    categoryKey,
    categoryLabel: ASSET_TAG_MANAGER_TYPE_LABELS[categoryKey] || categoryKey,
    usageCount,
    usageLabel: `${usageCount}`,
    showUsageCount: usageCount > 0,
    typeBadgeLabel: categoryKey,
    colorDotClass: (tag.color || '').split(' ')[0] || 'bg-slate-400',
    mergeOptionLabel: `${tag.name} (${categoryKey}) - 使用 ${usageCount} 次`
  }
}

export function projectAssetTagManager<T extends AssetTagManagerTagLike>(
  tags: readonly T[],
  input?: {
    search?: string | null
    filterType?: string | null
    sortOrder?: AssetTagManagerSortOrder | null
  }
): AssetTagManagerProjection<T> {
  const search = (input?.search || '').trim().toLowerCase()
  const filterType = input?.filterType || ''
  const sortOrder = input?.sortOrder === 'name' ? 'name' : 'usage'
  const tagsById = new Map(tags.map((tag) => [tag.id, tag]))

  const rows = tags
    .filter((tag) => {
      const aliases = Array.isArray(tag.aliases) ? tag.aliases : []
      const matchSearch = !search ||
        tag.name.toLowerCase().includes(search) ||
        aliases.some((alias) => alias.toLowerCase().includes(search)) ||
        (tag.shorthand || '').toLowerCase().includes(search)
      const matchType = filterType ? tag.type === filterType : true
      return matchSearch && matchType
    })
    .sort((a, b) => {
      if (sortOrder === 'usage') {
        return normalizeUsageCount(b.usageCount) - normalizeUsageCount(a.usageCount) ||
          a.name.localeCompare(b.name)
      }
      return a.name.localeCompare(b.name)
    })
    .map((tag) => {
      const aliases = Array.isArray(tag.aliases) ? tag.aliases.filter(Boolean) : []
      const usageCount = normalizeUsageCount(tag.usageCount)
      const parent = tag.parentId ? tagsById.get(tag.parentId) : undefined

      return {
        tag,
        categoryLabel: projectAssetTagManagerCategoryLabel(tag.type),
        shorthandLabel: tag.shorthand || '-',
        aliasLabels: aliases,
        emptyAliasesLabel: '无',
        parentLabel: tag.isCategory ? '大类(目录)' : parent?.name || '-',
        isCategoryParent: Boolean(tag.isCategory),
        usageLabel: `${usageCount} 次`,
        usageToneClass: usageCount > 0
          ? 'bg-brand-50 text-brand-700 border border-brand-100'
          : 'bg-slate-100 text-slate-400'
      }
    })

  return {
    typeOptions: Object.entries(ASSET_TAG_MANAGER_TYPE_LABELS).map(([value, label]) => ({ value, label })),
    rows,
    emptyLabel: '素材库中暂未匹配到对应的标签词汇'
  }
}

function projectAssetTagManagerCategoryLabel(type?: string | null): string {
  const label = type ? ASSET_TAG_MANAGER_TYPE_LABELS[type] : undefined
  return label?.split(' ')[0] || type || 'custom'
}

function normalizeUsageCount(value?: number | null): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function projectAssetTaggingConfirmedTags(
  relations: readonly AssetTaggingPendingSuggestionLike[]
): AssetTaggingConfirmedTagProjection {
  const seen = new Set<string>()
  const items: AssetTaggingConfirmedTagItem[] = []

  for (const relation of relations) {
    if (relation.status !== 'confirmed') continue
    if (!relation.tag_id || !relation.tag_name) continue
    if (seen.has(relation.tag_id)) continue

    seen.add(relation.tag_id)
    const tagName = relation.tag_name.trim()
    if (!tagName) continue

    items.push({
      relationId: relation.id,
      tagId: relation.tag_id,
      tagName,
      tagType: relation.tag_type || 'custom',
      tagColor: relation.tag_color || undefined,
      source: relation.source || 'manual',
      confidence: typeof relation.confidence === 'number' && Number.isFinite(relation.confidence)
        ? relation.confidence
        : 1,
      status: 'confirmed',
      modelName: relation.model_name || undefined,
      searchQuery: `tag:${tagName}`
    })
  }

  return {
    items,
    activeTagNames: items.map((item) => item.tagName),
    emptyLabel: '暂无已确认标签，请在下方添加或开启 AI 特征反推。'
  }
}

export function projectAssetTagChipDisplay(input: AssetTagChipDisplayInput): AssetTagChipDisplay {
  const status = (input.status || 'confirmed').trim().toLowerCase()
  const source = input.source || 'manual'
  const confidence = typeof input.confidence === 'number' && Number.isFinite(input.confidence)
    ? input.confidence
    : 1
  const confidencePercent = Math.max(0, Math.min(100, Math.round(confidence * 100)))
  const isPending = status === 'pending'
  const isAi = source.startsWith('ai_') || source === 'ai'

  return {
    hidden: status === 'rejected',
    isAi,
    isPending,
    sourceLabel: projectAssetTagSourceLabel(source),
    confidencePercent,
    confidenceLabel: `${confidencePercent}%`,
    statusLabel: isPending ? '待确认' : '已确认',
    statusToneClass: isPending ? 'text-amber-400 animate-pulse' : 'text-emerald-400',
    iconToneClass: isPending ? 'text-purple-400' : 'text-purple-600 animate-pulse',
    opacityClass: confidence < 0.6 && isPending ? 'opacity-60' : 'opacity-100',
    modelName: input.modelName || undefined
  }
}

function projectAssetTagSourceLabel(source: string): string {
  if (source === 'manual') return '用户手动'
  if (source === 'ai_wd_tagger') return 'WD Tagger AI'
  if (source === 'ai_florence') return 'Florence-2 AI'
  if (source === 'ai_joycaption') return 'JoyCaption AI'
  if (source === 'ai_qwen_vl') return 'Qwen3-VL AI'
  if (source === 'filename') return '文件名解析'
  if (source === 'website') return '网页抓取'
  return source
}

export interface AssetTagPresetColor {
  label: string
  value: string
}

export interface AssetTagTypeOption {
  label: string
  value: string
  colorClass: string
}

export const ASSET_TAG_PRESET_COLORS: readonly AssetTagPresetColor[] = [
  { label: '靛蓝 (Style)', value: 'bg-indigo-50 text-indigo-700 border border-indigo-200' },
  { label: '薄荷 (Color)', value: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
  { label: '海蓝 (Usage)', value: 'bg-blue-50 text-blue-700 border border-blue-200' },
  { label: '琥珀 (Layout)', value: 'bg-amber-50 text-amber-700 border border-amber-200' },
  { label: '玫瑰 (Scene)', value: 'bg-rose-50 text-rose-700 border border-rose-200' },
  { label: '石板 (Source)', value: 'bg-slate-100 text-slate-700 border border-slate-200' },
  { label: '丁香 (AI)', value: 'bg-purple-50 text-purple-700 border border-purple-200' },
  { label: '粉红 (Custom)', value: 'bg-pink-50 text-pink-700 border border-pink-200' }
]

export const CUSTOM_ASSET_TAG_COLOR_CLASS = ASSET_TAG_PRESET_COLORS[7].value

export const ASSET_TAG_TYPES: readonly AssetTagTypeOption[] = [
  { label: '风格 (Style)', value: 'style', colorClass: ASSET_TAG_PRESET_COLORS[0].value },
  { label: '色彩 (Color)', value: 'color', colorClass: ASSET_TAG_PRESET_COLORS[1].value },
  { label: '用途 (Usage)', value: 'usage', colorClass: ASSET_TAG_PRESET_COLORS[2].value },
  { label: '版式 (Layout)', value: 'layout', colorClass: ASSET_TAG_PRESET_COLORS[3].value },
  { label: '场景 (Scene)', value: 'scene', colorClass: ASSET_TAG_PRESET_COLORS[4].value },
  { label: '来源 (Source)', value: 'source', colorClass: ASSET_TAG_PRESET_COLORS[5].value },
  { label: 'AI (AI Generated)', value: 'ai', colorClass: ASSET_TAG_PRESET_COLORS[6].value },
  { label: '自定义 (Custom)', value: 'custom', colorClass: CUSTOM_ASSET_TAG_COLOR_CLASS }
]

export function getAssetTagColorClass(type: string): string {
  return ASSET_TAG_TYPES.find((item) => item.value === type)?.colorClass || CUSTOM_ASSET_TAG_COLOR_CLASS
}
