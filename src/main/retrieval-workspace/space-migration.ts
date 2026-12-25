import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { RetrievalQualification, RetrievalSpaceReview } from '../../shared/contracts/retrieval-workspace.contract'
import type { ActiveLibraryAssetProjection } from '../../shared/contracts/active-library.contract'
import { sameEncoder, supportedEncoder } from './vector-storage'
import type { RetrievalRuntimePort } from './asset-retrieval-store'

type Source = Pick<ActiveLibraryAssetProjection, 'id' | 'revision' | 'thumbnailRef'>
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// The existing SigLIP2 view is part of the persisted key, including property order.
export const retrievalView = (asset: Source) => digest({
  id: asset.id, revision: asset.revision, preview: asset.thumbnailRef, recipe: 'siglip2-rgb-224-v1'
})

function changeKey(db: Database.Database) {
  return [db.prepare('SELECT total_changes()').pluck().get(), db.pragma('data_version', { simple: true })]
}

export function createSpaceMigration(d: {
  database: Database.Database
  canonical: Database.Database
  index(): Database.Database
  indexGeneration(): string
  activeSpace(): string
  runtime(): RetrievalRuntimePort | undefined
}) {
  const { canonical, database } = d
  let servingGeneration = 0
  function recorded(spaceId: string) {
    const json = canonical.prepare('SELECT qualification FROM spaces WHERE id=?').pluck().get(spaceId)
    if (typeof json !== 'string') return null
    const claim = JSON.parse(json) as RetrievalQualification
    if (claim.spaceId !== spaceId) throw Error('RETRIEVAL_SPACE_CHANGED')
    return claim
  }
  function eligible(id: string) {
    const runtime = d.runtime(), selected = runtime?.currentSpace()
    if (!id || !runtime) return null
    const binding = selected?.spaceId === id ? selected : runtime.qualificationForSpace?.(id)
    if (!binding || binding.spaceId !== id || !supportedEncoder(binding)) return null
    const claim = recorded(id)
    return claim && !sameEncoder(claim, binding) ? null : binding
  }
  const servingSpace = () => eligible(d.activeSpace())
  function requireSpace(spaceId: string) {
    const expected = eligible(spaceId)
    if (!expected) throw Error('RETRIEVAL_NOT_QUALIFIED')
    return expected
  }
  function assertResponse(id: string, actual: RetrievalQualification) {
    if (!sameEncoder(requireSpace(id), actual)) throw Error('RETRIEVAL_SPACE_CHANGED')
  }

  let roster: { key:string; views: Map<string,string>; hash:string } | undefined
  function currentRoster() {
    const key = JSON.stringify(changeKey(database))
    if (roster?.key === key) return roster
    const views = new Map<string,string>(), hash = createHash('sha256')
    const rows = database.prepare<[], Source>(`SELECT a.id,l.revision,c.grid_thumbnail_ref AS thumbnailRef FROM assets a
      JOIN asset_lifecycle l ON l.design_asset_identity=a.id AND l.lifecycle_state='active'
      JOIN promotion_links p ON p.design_asset_identity=a.id JOIN asset_candidates c ON c.candidate_identity=p.candidate_identity
      WHERE LOWER(COALESCE(a.file_type,''))<>'mp4' ORDER BY a.id`)
    for (const row of rows.iterate()) {
      const view = retrievalView(row)
      views.set(row.id, view)
      hash.update(view)
    }
    roster = { key, views, hash: hash.digest('hex') }
    return roster
  }

  // Polling keeps only identities and counts.
  let counts: { key:string; indexed:Map<string,number> } | undefined
  function indexedCounts() {
    const sources = currentRoster(), index = d.index()
    const key = JSON.stringify([sources.hash, d.indexGeneration(), changeKey(index)])
    if (counts?.key === key) return counts.indexed
    const indexed = new Map<string,number>()
    for (const row of index.prepare<[],{ space:string; id:string; view:string }>('SELECT space,id,view FROM vectors').iterate()) {
      if (sources.views.get(row.id) === row.view) indexed.set(row.space, (indexed.get(row.space) ?? 0) + 1)
    }
    counts = { key, indexed }
    return indexed
  }

  function reviews(): RetrievalSpaceReview[] {
    const selected = d.runtime()?.currentSpace()
    const ids = canonical.prepare<[],string>('SELECT id FROM spaces ORDER BY id').pluck().all()
    if (selected && !ids.includes(selected.spaceId)) ids.push(selected.spaceId)
    if (!ids.length) return []
    const indexed = indexedCounts()
    return ids.map(spaceId => ({ spaceId, indexed: indexed.get(spaceId) ?? 0, runnerAvailable: !!eligible(spaceId) }))
  }
  return { reviews, servingGeneration:()=>servingGeneration, servingSpace, requireSpace, assertResponse, served: () => { servingGeneration++ } }
}
