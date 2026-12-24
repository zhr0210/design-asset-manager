import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import { plainLabel, type ProposalDecision, type ProposedChanges, type ToolGrant, type ToolProposal } from '../../shared/contracts/external-tools.contract'
import { CUSTOM_ASSET_TAG_COLOR_CLASS } from '../../shared/workflows/asset-tagging.workflow'
import type { LibraryAsset, LibraryTools } from '../library-tools/library-tools'

const PENDING_LIMIT = 200
const TAG_LIMIT = 12
export type ProposalState = 'pending' | 'applied' | 'declined'
type Row = { id: string; grant_id: string; tool: string; library: string; asset_id: string; changes: string; reason: string; state: ProposalState; created_at: string }
type Host = Pick<ActiveLibraryHost, 'readAssetContext' | 'readOrganization' | 'writeOrganization' | 'listTags' | 'createTag' | 'addTagToAsset' | 'updateAssetCaption'>

/** Suggestions wait here, outside the library, until the user keeps or declines them. */
export function createProposals(deps: { database: Database.Database; host: Host; library: LibraryTools }) {
  const { database, host, library } = deps
  database.exec(`CREATE TABLE IF NOT EXISTS external_tool_proposals(
    id TEXT PRIMARY KEY, grant_id TEXT NOT NULL, tool TEXT NOT NULL, library TEXT NOT NULL, asset_id TEXT NOT NULL,
    changes TEXT NOT NULL, reason TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL)`)
  const pending = (id: string) => database.prepare("SELECT * FROM external_tool_proposals WHERE id=? AND state='pending'").get(id) as Row | undefined
  const settle = (id: string, state: ProposalState) => database.prepare('UPDATE external_tool_proposals SET state=? WHERE id=?').run(state, id)
  /** Proposals for assets now in the trash come back with them; meanwhile they are neither shown nor counted. */
  async function withAssets(rows: Row[], most: number) {
    const found: Array<{ row: Row; asset: LibraryAsset }> = []
    for (let start = 0; start < rows.length && found.length < most; start += 100) {
      const part = rows.slice(start, start + 100)
      const assets = new Map((await library.read([...new Set(part.map(row => row.asset_id))])).map(asset => [asset.id, asset]))
      for (const row of part) if (assets.has(row.asset_id)) found.push({ row, asset: assets.get(row.asset_id)! })
    }
    return found.slice(0, most)
  }
  const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()

  return {
    async propose(grant: ToolGrant, input: { asset: string; addTags: string[]; description?: string; folder?: string; reason: string }) {
      const at = library.scope(), [asset] = await library.read([input.asset])
      if (!asset) throw Error('No asset has this id.')
      const addTags = [...new Map(input.addTags.map(tag => [tag.toLocaleLowerCase(), tag])).values()].filter(tag => !asset.tags.some(held => same(held, tag)))
      if (addTags.length > TAG_LIMIT) throw Error(`Propose at most ${TAG_LIMIT} tags.`)
      let folder: ProposedChanges['folder'] = null
      if (input.folder) {
        const { folders } = await host.readOrganization(at)
        const found = folders.find(entry => entry.kind === 'assets' && same(entry.name, input.folder!))
        if (!found) throw Error('No folder has this name. Use library_overview to see folder names.')
        if (!found.assetIds.includes(asset.id)) folder = { id: found.id, name: found.name }
      }
      const description = input.description && input.description !== asset.description ? input.description : null
      if (!addTags.length && !folder && !description) throw Error('The asset already has all of this.')
      const changes = JSON.stringify({ addTags, description, folder } satisfies ProposedChanges)
      const repeated = database.prepare("SELECT id FROM external_tool_proposals WHERE grant_id=? AND library=? AND asset_id=? AND changes=? AND state='pending'")
        .get(grant.id, at.libraryIdentity, asset.id, changes) as { id: string } | undefined
      if (repeated) return { id: repeated.id, state: 'pending' as const }
      const waiting = database.prepare("SELECT * FROM external_tool_proposals WHERE grant_id=? AND state='pending'").all(grant.id) as Row[]
      if (waiting.length >= PENDING_LIMIT) {
        const here = waiting.filter(row => row.library === at.libraryIdentity)
        if (waiting.length - here.length + (await withAssets(here, PENDING_LIMIT)).length >= PENDING_LIMIT) throw Error('Too many proposals are waiting for the user. Try again after they are reviewed.')
      }
      const id = randomUUID()
      const saved = database.prepare('INSERT INTO external_tool_proposals SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM external_tool_grants WHERE id=?)')
        .run(id, grant.id, grant.name, at.libraryIdentity, asset.id, changes, input.reason, 'pending', new Date().toISOString(), grant.id)
      if (!saved.changes) throw Error('This tool no longer has access.')
      return { id, state: 'pending' as const }
    },
    /** A program sees only what became of its own proposals. */
    state(grant: ToolGrant, id: string): ProposalState | null {
      return (database.prepare('SELECT state FROM external_tool_proposals WHERE id=? AND grant_id=?').get(id, grant.id) as Pick<Row, 'state'> | undefined)?.state ?? null
    },
    async list(): Promise<ToolProposal[]> {
      let at: ReturnType<LibraryTools['scope']>
      try { at = library.scope() } catch { return [] }
      const rows = database.prepare("SELECT * FROM external_tool_proposals WHERE state='pending' AND library=? ORDER BY created_at").all(at.libraryIdentity) as Row[]
      return (await withAssets(rows, 100)).map(({ row, asset }) => ({
        id: row.id, tool: row.tool, createdAt: row.created_at, reason: row.reason,
        asset: { id: asset.id, title: asset.title, preview: `dam-preview://preview/${[at.libraryIdentity, at.generation, asset.id].map(encodeURIComponent).join('/')}` },
        current: { tags: asset.tags, description: asset.description }, changes: JSON.parse(row.changes) as ProposedChanges
      }))
    },
    async decide(decision: ProposalDecision) {
      const at = library.scope(), row = pending(decision.id)
      if (!row || row.library !== at.libraryIdentity) throw Error('这条建议已经处理过，或属于另一个资料库。')
      if (!decision.accept) { settle(row.id, 'declined'); return }
      const changes = JSON.parse(row.changes) as ProposedChanges
      const tags = changes.addTags.filter(tag => decision.addTags.includes(tag))
      const useDescription = decision.description && changes.description !== null, useFolder = decision.folder && changes.folder !== null
      if (!tags.length && !useDescription && !useFolder) throw Error('请至少保留一项，或选择不采用。')
      const asset = (await host.readAssetContext([row.asset_id])).assets[0]
      if (!asset) throw Error('这份素材已不在资料库中。')
      const findFolder = async () => {
        const organization = await host.readOrganization(at)
        if (organization.requiresUpgrade) throw Error('请先在文件夹页面确认资料库升级，再加入文件夹。')
        const folder = organization.folders.find(entry => entry.id === changes.folder!.id)
        if (!folder) throw Error('建议里的文件夹已不存在，请取消这一项。')
        return { ...organization, folder }
      }
      // Whatever can refuse is asked before the first write. Every step can be repeated safely, so a failure midway leaves the proposal open.
      if (useFolder) await findFolder()
      if (useDescription) {
        const [shown] = await library.read([row.asset_id])
        if (shown.description !== changes.description) {
          if (shown.description !== decision.seenDescription) throw Error('描述刚刚在别处改过，请核对新的内容后再决定。')
          await host.updateAssetCaption(row.asset_id, changes.description!, asset.aiCaption)
        }
      }
      if (tags.length) {
        const known = await host.listTags()
        for (const name of tags) {
          const tag = known.find(entry => same(entry.name, name) || entry.aliases?.some(alias => same(alias, name)))
            ?? await host.createTag({ name, type: 'custom', color: CUSTOM_ASSET_TAG_COLOR_CLASS })
          await host.addTagToAsset(row.asset_id, tag.id)
        }
      }
      if (useFolder) {
        const { folder, revision, sessionToken } = await findFolder()
        if (!folder.assetIds.includes(row.asset_id))
          await host.writeOrganization({ ...at, sessionToken, expectedRevision: revision, allowUpgrade: false, command: { kind: 'add-assets', folderId: folder.id, assetIds: [row.asset_id] } })
      }
      settle(row.id, 'applied')
    },
    withdraw: (grantId: string) => { database.prepare("DELETE FROM external_tool_proposals WHERE grant_id=? AND state='pending'").run(grantId) }
  }
}
export type Proposals = ReturnType<typeof createProposals>

export const proposedTag = (value: unknown) => plainLabel(value, 40)
