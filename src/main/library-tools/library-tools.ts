import type { ActiveLibraryAssetProjection, ActiveLibraryHost } from '../../shared/contracts/active-library.contract'

/** What an agent may learn about one asset. File names, paths and file contents stay out. */
export interface LibraryAsset {
  id: string
  revision: string
  title: string
  type: string | null
  width: number | null
  height: number | null
  addedAt: string
  source: string
  tags: string[]
  suggestedTags: string[]
  description: string
  textInImage: string
}
export interface LibraryQuery { query: string; tags?: string[]; folder?: string; color?: string; limit?: number }
export interface LibrarySearchResult { total: number; assets: LibraryAsset[]; note: string }
export interface LibraryOverview {
  assets: number
  tags: { name: string; count: number }[]
  folders: { name: string; count: number }[]
}

type Host = Pick<ActiveLibraryHost, 'inspect' | 'searchSemanticPage' | 'searchAssetPage' | 'readAssetContext' | 'listTags' | 'readOrganization'>

export const librarySearchLimit = 20

function describe(row: ActiveLibraryAssetProjection): LibraryAsset {
  const suggested = row.tagAnalysis?.pendingTags ?? row.visualAi?.pendingTags ?? []
  return {
    id: row.id, revision: row.revision, title: row.title, type: row.fileType, width: row.width, height: row.height,
    addedAt: row.createdAt, source: row.sourceSiteName,
    tags: [...row.tags], suggestedTags: suggested.filter(tag => !row.tags.includes(tag)),
    description: row.aiCaption || row.visualAi?.caption || '',
    textInImage: row.ocr?.text || row.aiOcrText || '',
  }
}

/** Read access to the open library, shared by the assistant and by external tools. */
export function createLibraryTools(host: Host) {
  function scope() {
    const { state, identity, generation } = host.inspect()
    if (state !== 'ready' || !identity || !generation) throw Error('LIBRARY_NOT_OPEN')
    return { libraryIdentity: identity, generation }
  }
  return {
    scope,
    async search(input: LibraryQuery, owner: string): Promise<LibrarySearchResult> {
      const at = scope()
      const query = input.query.trim()
      const folder = input.folder?.trim()
      let folderId: string | undefined
      if (folder) {
        const { folders } = await host.readOrganization(at)
        folderId = folders.find(entry => entry.kind === 'assets' && entry.name.toLocaleLowerCase() === folder.toLocaleLowerCase())?.id
        if (!folderId) return { total: 0, assets: [], note: `没有名为“${folder}”的文件夹。` }
      }
      const request = {
        ...at, query, tagScope: 'includes-pending' as const, limit: Math.min(librarySearchLimit, Math.max(1, input.limit ?? 8)),
        ...(input.tags?.length ? { tagQueries: input.tags.map(tag => 'tag:' + tag) } : {}),
        ...(folderId ? { folderId } : {}),
        ...(input.color ? { color: { hex: input.color, tolerance: 30, minimumPercentage: 8 } } : {}),
      }
      const found = query ? await host.searchSemanticPage({ ...request, mode: 'hybrid', patient: true }, owner)
        : await host.searchAssetPage({ ...request, retainSnapshot: false })
      if (query && !found.total) {
        const near = await host.searchSemanticPage({ ...request, mode: 'semantic', nearest: true }, owner)
        if (near.mode === 'semantic' && near.matches.length)
          return { total: near.matches.length, assets: near.matches.map(match => describe(match.asset)), note: '没有明确匹配。以下只是最接近的素材，需自行判断是否相关。' }
      }
      const page = found
      return { total: page.total, assets: page.matches.map(match => describe(match.asset)), note: ('notice' in page && typeof page.notice === 'string' && page.notice) || '' }
    },
    async read(ids: readonly string[]): Promise<LibraryAsset[]> {
      scope()
      const { assets } = await host.readAssetContext(ids)
      return ids.flatMap(id => assets.filter(asset => asset.id === id).map(describe))
    },
    async overview(): Promise<LibraryOverview> {
      const at = scope()
      const [tags, organization, page] = await Promise.all([
        host.listTags(), host.readOrganization(at),
        host.searchAssetPage({ ...at, query: '', tagScope: 'confirmed-only', limit: 1, retainSnapshot: false }),
      ])
      return {
        assets: page.total,
        tags: tags.filter(tag => tag.usageCount > 0).sort((a, b) => b.usageCount - a.usageCount).slice(0, 60)
          .map(({ name, usageCount }) => ({ name, count: usageCount })),
        folders: organization.folders.filter(folder => folder.kind === 'assets').slice(0, 60)
          .map(({ name, assetIds }) => ({ name, count: assetIds.length })),
      }
    },
  }
}
export type LibraryTools = ReturnType<typeof createLibraryTools>
