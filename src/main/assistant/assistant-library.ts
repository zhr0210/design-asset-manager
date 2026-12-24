import type { LibraryAsset, LibraryTools } from '../library-tools/library-tools'

const clip = (value: string, limit: number) => {
  const line = value.replace(/\s+/g, ' ').trim()
  return line.length > limit ? line.slice(0, limit) + '…' : line
}
const strings = (value: unknown) => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim()).slice(0, 8) : []
const string = (value: unknown, limit = 200) => typeof value === 'string' ? value.slice(0, limit).trim() : ''

/** Numbers every asset the assistant has seen in one conversation, so that it and the user can name them briefly. */
export function createAssistantLibrary(tools: LibraryTools, owner: string) {
  const refs: string[] = []
  const refOf = (id: string) => {
    if (!refs.includes(id)) refs.push(id)
    return 'A' + (refs.indexOf(id) + 1)
  }
  const summary = (asset: LibraryAsset, long: boolean) => JSON.stringify({
    编号: refOf(asset.id), 标题: clip(asset.title, 80), 类型: asset.type,
    ...(asset.width && asset.height ? { 尺寸: asset.width + '×' + asset.height } : {}),
    标签: [...asset.tags, ...asset.suggestedTags].slice(0, long ? 40 : 10),
    描述: clip(asset.description, long ? 1200 : 120),
    ...(asset.textInImage ? { 图中文字: clip(asset.textInImage, long ? 1500 : 60) } : {}),
    ...(long ? { 收录时间: asset.addedAt.slice(0, 10), 来源: asset.source } : {}),
  })
  return {
    /** The asset behind a number such as A3. */
    resolve: (ref: string) => /^A\d+$/.test(ref) ? refs[Number(ref.slice(1)) - 1] : undefined,
    refOf,
    reset: () => { refs.length = 0 },
    /** `attached` are the assets behind 图 1, 图 2…; `step` reports what was done and `seen` which assets came back. */
    async call(name: string, args: Record<string, unknown>, attached: readonly string[], step: (line: string, seen: string[]) => void): Promise<string> {
      if (name === 'library_overview') {
        step('查看素材库概况', [])
        return JSON.stringify(await tools.overview())
      }
      if (name === 'get_asset') {
        const asked = string(args.asset, 20).replace(/\s/g, '')
        const picture = /^图(\d+)$/.exec(asked)
        const id = picture ? attached[Number(picture[1]) - 1] : this.resolve(asked.toUpperCase())
        const [asset] = id ? await tools.read([id]) : []
        if (!asset) return '没有这个编号，请先查找。'
        step('查看' + (picture ? '图 ' + picture[1] : '') + '《' + clip(asset.title, 30) + '》', [asset.id])
        return summary(asset, true)
      }
      const color = string(args.color, 7), tags = strings(args.tags), folder = string(args.folder)
      const query = string(args.query)
      const limit = Math.min(12, Math.max(1, Number.isInteger(args.limit) ? args.limit as number : 8))
      if (color && !/^#[0-9a-f]{6}$/i.test(color)) return '颜色格式应为 #RRGGBB。'
      const result = await tools.search({ query, limit, ...(tags.length ? { tags } : {}), ...(folder ? { folder } : {}), ...(color ? { color } : {}) }, owner)
      const about = [query && `“${clip(query, 40)}”`, ...tags.map(tag => '标签 ' + tag), folder && '文件夹 ' + folder, color && '颜色 ' + color].filter(Boolean).join('、') || '全部素材'
      step(`查找${about}，${result.total ? `找到 ${result.total} 项` : result.near.length ? '没有明确匹配，列出最接近的' : '没有找到'}`,
        (result.assets.length ? result.assets : result.near).map(asset => asset.id))
      return [`共 ${result.total} 项，列出 ${result.assets.length} 项。${result.note}`, ...result.assets.map(asset => summary(asset, false)),
        ...(result.near.length ? ['以下未达到匹配标准，只是画面接近。根据描述判断，符合的可以采用，不符合的不要提：', ...result.near.map(asset => summary(asset, false))] : [])].join('\n')
    },
  }
}
export type AssistantLibraryAccess = ReturnType<typeof createAssistantLibrary>
