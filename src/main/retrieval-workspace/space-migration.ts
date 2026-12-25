import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { RetrievalQualification, RetrievalSpaceReview } from '../../shared/contracts/retrieval-workspace.contract'
import type { ActiveLibraryAssetProjection } from '../../shared/contracts/active-library.contract'
import { decodeVector, sameEncoder, supportedEncoder } from './vector-storage'
import { checkRetrievalSubjects } from './subject-checks'
import type { RetrievalRuntimePort } from './asset-retrieval-store'

type Source = Pick<ActiveLibraryAssetProjection, 'id' | 'revision' | 'thumbnailRef'>
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// The existing SigLIP2 view is part of the persisted key, including property order.
export const retrievalView = (asset: Source) => digest({
  id: asset.id, revision: asset.revision, preview: asset.thumbnailRef, recipe: 'siglip2-rgb-224-v1'
})

function contract(q: RetrievalQualification) {
  return [q.spaceId, q.fingerprint, q.imageRecipe, q.textRecipe, q.dimension, q.encoding, q.normalization, q.distance]
}

function qualified(q: RetrievalQualification) {
  return supportedEncoder(q) && Array.isArray(q.languages) && ['public-subjects-and-colour-report-v1', 'public-subjects-v1'].includes(q.validationRecipe ?? '') &&
    q.imageChecks?.total === 2 && q.imageChecks.correct === 2 &&
    ['zh', 'en', 'mixed'].every(language => q.languages.some(result =>
      result.language === language && result.total === 2 && result.correct === result.total))
}

function changeKey(db: Database.Database) {
  return [db.prepare('SELECT total_changes()').pluck().get(), db.pragma('data_version', { simple: true })]
}

function allocated(db: Database.Database) {
  return Number(db.pragma('page_size', { simple: true })) * Number(db.pragma('page_count', { simple: true }))
}

export function createSpaceMigration(d: {
  database: Database.Database
  canonical: Database.Database
  index(): Database.Database
  indexGeneration(): string
  retainedIndexBytes(): number
  generation: string
  activeSpace(): string
  runtime(): RetrievalRuntimePort | undefined
  assertAuthority(): void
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

  // Polling keeps only identities and counts. The switch itself verifies each pair of blobs.
  let counts: { key:string; indexed:Map<string,number>; stored:Map<string,number> } | undefined
  function inventory() {
    const sources = currentRoster(), index = d.index()
    const key = JSON.stringify([sources.hash, d.indexGeneration(), changeKey(index), canonical.pragma('data_version',{simple:true})])
    if (counts?.key === key) return { sources, ...counts }
    const indexed = new Map<string,number>(), stored = new Map<string,number>()
    type Entry = { space:string; id:string; view:string }
    for (const [db, target] of [[index,indexed],[canonical,stored]] as const) {
      for (const row of db.prepare<[],Entry>('SELECT space,id,view FROM vectors').iterate()) {
        if (sources.views.get(row.id) === row.view) target.set(row.space, (target.get(row.space) ?? 0) + 1)
      }
    }
    counts = { key, indexed, stored }
    return { sources, ...counts }
  }

  function reviews(total:number, busy:boolean): RetrievalSpaceReview[] {
    const active = d.activeSpace(), selected = d.runtime()?.currentSpace()
    const claims = new Map<string,RetrievalQualification>()
    for (const {id} of canonical.prepare<[],{id:string}>('SELECT id FROM spaces ORDER BY id').iterate()) {
      claims.set(id, recorded(id)!)
    }
    if (selected && !claims.has(selected.spaceId)) claims.set(selected.spaceId, selected)
    if (!claims.size) return []
    const { sources, stored, indexed } = inventory()
    const indexBytes = allocated(d.index())
    const currentBytes = allocated(canonical) + indexBytes + d.retainedIndexBytes()
    const complete = (id:string) => total > 0 && sources.views.size === total && stored.get(id) === total && indexed.get(id) === total
    const serving = servingSpace()
    const canReturn = d.runtime()?.subjectImages && serving && qualified(serving) && complete(active)
    return [...claims.values()].map(q => {
      const spaceId = q.spaceId, runner = eligible(spaceId)
      const done = indexed.get(spaceId) ?? 0, saved = stored.get(spaceId) ?? 0
      const missing = total - Math.min(done, saved)
      const page = Number(d.index().pragma('page_size',{simple:true}))
      const perRow = Math.ceil((q.dimension * 4 + 512) / page) * page
      const activeMissing = active && active !== spaceId ? 2 * total - (stored.get(active) ?? 0) - (indexed.get(active) ?? 0) : 0
      const projected = (activeMissing + total * 2 - done - saved) * perRow
      const missingInIndex = total - done + (active && active !== spaceId ? total - (indexed.get(active) ?? 0) : 0)
      const rebuilding = indexBytes + missingInIndex * perRow
      return {
        spaceId, fingerprint:q.fingerprint, imageRecipe:q.imageRecipe, textRecipe:q.textRecipe, dimension:q.dimension,
        indexed:done, stored:saved, missing, runnerAvailable:!!runner, qualityReady:!!runner && qualified(runner),
        estimatedPeakBytes:currentBytes + projected + rebuilding,
        readyToSwitch: !!canReturn && !busy && spaceId !== active && !!runner && qualified(runner) && complete(spaceId),
        reviewId: digest([d.generation, servingGeneration, d.indexGeneration(), active, serving && contract(serving), contract(q), sources.hash, total, done, saved])
      }
    })
  }

  async function verify(target: string, reviewId: string, total: number, signal: AbortSignal) {
    const active = d.activeSpace(), runtime = d.runtime()
    if (!active || target === active || !recorded(target)) throw Error('RETRIEVAL_SPACE_INCOMPLETE')
    const check = () => {
      signal.throwIfAborted()
      d.assertAuthority()
      if (active !== d.activeSpace() || !runtime || runtime !== d.runtime()) throw Error('RETRIEVAL_SPACE_CHANGED')
      for (const id of [active,target]) if (!qualified(requireSpace(id))) throw Error('RETRIEVAL_NOT_QUALIFIED')
    }
    check()
    if(!runtime?.subjectImages)throw Error('RETRIEVAL_NOT_QUALIFIED')
    const plan = reviews(total,false).find(row => row.spaceId === target)
    if (!plan?.readyToSwitch) throw Error('RETRIEVAL_SPACE_INCOMPLETE')
    if (reviewId !== plan.reviewId) throw Error('RETRIEVAL_SPACE_CHANGED')
    const guard = () => JSON.stringify([currentRoster().hash, changeKey(d.index()), canonical.pragma('data_version',{simple:true}), d.indexGeneration()])
    const initial = guard()
    const images = await runtime.subjectImages()
    check()
    const sources = currentRoster()
    const read = canonical.prepare<[string,string,string],{input_sha:string;vector:Buffer}>(
      'SELECT input_sha,vector FROM vectors WHERE space=? AND id=? AND view=?')
    const lookup = d.index().prepare<[string,string],{view:string;input_sha:string;vector:Buffer}>(
      'SELECT view,input_sha,vector FROM vectors WHERE space=? AND id=?')
    for (const space of [active,target]) {
      let count = 0
      for (const [id,view] of sources.views) {
        const source = read.get(space,id,view), row = lookup.get(space,id)
        if (!source || !row || row.view !== view) throw Error('RETRIEVAL_SPACE_INCOMPLETE')
        if (!/^[0-9a-f]{64}$/.test(source.input_sha) || row.input_sha !== source.input_sha ||
          !Buffer.isBuffer(row.vector) || !row.vector.equals(source.vector)) throw Error('RETRIEVAL_INDEX_INVALID')
        decodeVector(source.vector)
        if (++count % 100 === 0) {
          await new Promise<void>(resolve => setImmediate(resolve))
          check()
        }
      }
      const imageProbe = await runtime.embedImages(images,signal,'foreground',space)
      check()
      assertResponse(space,imageProbe.space)
      const {languages,imageChecks} = await checkRetrievalSubjects(imageProbe.vectors, async texts => {
        const probe = await runtime.embedTexts(texts,signal,'foreground',space)
        check()
        assertResponse(space,probe.space)
        return probe.vectors
      })
      if (imageChecks.correct !== 2 || languages.some(result=>result.correct!==2))
        throw Error('RETRIEVAL_CAPABILITY_FAILED')
    }
    if (initial !== guard()) throw Error('RETRIEVAL_SPACE_CHANGED')
    if (canonical.prepare("UPDATE meta SET value=? WHERE key='active' AND value=?").run(target,active).changes !== 1)
      throw Error('RETRIEVAL_SPACE_CHANGED')
    servingGeneration++
  }
  return { reviews, verify, servingGeneration:()=>servingGeneration, servingSpace, requireSpace, assertResponse, served: () => { servingGeneration++ }, invalidate: () => { counts = undefined } }
}
